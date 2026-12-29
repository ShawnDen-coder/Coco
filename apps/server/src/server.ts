import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile, stat, unlink } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { RPCHandler } from "@orpc/server/fetch";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { AUTH_COOKIE_NAME } from "./auth.js";
import type { CocoBridge } from "./bridge.js";
import {
  DEFAULT_COOKIE_MAX_AGE_SECONDS,
  DEFAULT_STATIC_CACHE_MAX_AGE_SECONDS,
  DEFAULT_UPLOAD_MAX_BYTES,
  DEFAULT_UPLOAD_OVERHEAD_BYTES,
} from "./constants.js";
import type { PersistentApprovalStore, StandingGrantStore } from "./domain/approvals.js";
import type { AuditLogger } from "./domain/audit.js";
import { type AuthPort, createLocalAuthPort } from "./domain/auth.js";
import type { ChangeSetEngine } from "./domain/changesets.js";
import type { ConnectorRegistry } from "./domain/connector-registry.js";
import type { DataSnapshotStore } from "./domain/data-snapshots.js";
import type { DatasetStore } from "./domain/datasets.js";
import type { ExtensionRegistry } from "./domain/extensions.js";
import type { FindingStore } from "./domain/findings.js";
import type { OperationRegistry } from "./domain/operations.js";
import type { PluginDiscoveryIssue } from "./domain/plugin-discovery.js";
import type { PluginHost } from "./domain/plugin-loader.js";
import type { PluginManager } from "./domain/plugin-manager.js";
import type { Scheduler } from "./domain/scheduler.js";
import type { UiActionRegistry } from "./domain/ui-actions.js";
import { sanitizeAttachmentName } from "./messages.js";
import type { ProviderController } from "./providers.js";
import { appRouter, type RpcContext } from "./rpc/router.js";

const DRAIN_ALLOWED_RPC_PATHS = new Set([
  "/api/rpc/auth/status",
  "/api/rpc/auth/logout",
  "/api/rpc/chat/getSnapshot",
  "/api/rpc/session/list",
  "/api/rpc/model/list",
  "/api/rpc/provider/list",
  "/api/rpc/connector/listHealth",
  "/api/rpc/dataset/list",
  "/api/rpc/dataset/getRows",
  "/api/rpc/scheduler/listJobs",
  "/api/rpc/scheduler/listRuns",
  "/api/rpc/approval/list",
  "/api/rpc/grant/list",
  "/api/rpc/changeset/list",
  "/api/rpc/finding/list",
  "/api/rpc/extension/listRevisions",
  "/api/rpc/plugin/list",
  "/api/rpc/plugin/webList",
  "/api/rpc/dataRef/getPage",
  "/api/rpc/action/listUiStates",
]);

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const STATIC_ASSET_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".map",
  ".json",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
]);

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
};

const MAX_MULTIPART_BYTES = DEFAULT_UPLOAD_MAX_BYTES + DEFAULT_UPLOAD_OVERHEAD_BYTES;

function createLimitedRequest(req: Request, maxBytes: number): Request {
  if (!req.body) return req;
  let totalBytes = 0;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        controller.error(new Error("UPLOAD_TOO_LARGE"));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  const limitedBody = req.body.pipeThrough(limiter);
  return new Request(req.url, {
    method: req.method,
    headers: req.headers,
    body: limitedBody,
    duplex: "half",
  });
}

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

export function createHttpApp(options: {
  bridge: CocoBridge;
  providers: ProviderController;
  accessToken: string | null;
  authPort?: AuthPort;
  audit?: AuditLogger;
  connectors?: ConnectorRegistry;
  datasets?: DatasetStore;
  scheduler?: Scheduler;
  approvals?: PersistentApprovalStore;
  grants?: StandingGrantStore;
  changesets?: ChangeSetEngine;
  findings?: FindingStore;
  extensions?: ExtensionRegistry;
  pluginHost?: PluginHost;
  pluginManager?: PluginManager;
  pluginIssues?: PluginDiscoveryIssue[];
  operations?: OperationRegistry;
  dataSnapshots?: DataSnapshotStore;
  uiActions?: UiActionRegistry;
  isDraining?: () => boolean;
  inboxDir: string;
  webDistDir: string;
}): Hono {
  const app = new Hono();
  const rpcHandler = new RPCHandler(appRouter);
  const resolvedDist = resolve(options.webDistDir);
  const authPort = options.authPort ?? createLocalAuthPort(options.accessToken);
  const isDraining = options.isDraining ?? (() => false);

  app.use("*", async (c, next) => {
    await next();
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      if (!c.res.headers.has(key)) {
        c.res.headers.set(key, value);
      }
    }
  });

  app.get("/healthz", (c) => {
    const status = options.bridge.getStatus();
    if (isDraining()) {
      return c.json({ ok: false, draining: true, status }, 503);
    }
    return c.json({ ok: true, status });
  });

  app.all("/api/rpc/*", async (c) => {
    if (isDraining() && !DRAIN_ALLOWED_RPC_PATHS.has(c.req.path)) {
      return c.json({ error: "Server is draining" }, 503);
    }

    const principal = authPort.authenticate({
      headers: c.req.raw.headers,
      cookieToken: getCookie(c, AUTH_COOKIE_NAME),
    });

    const clientIp =
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
      c.req.header("x-real-ip")?.trim() ||
      "local";

    const context: RpcContext = {
      principal,
      authPort,
      accessToken: options.accessToken,
      clientKey: clientIp,
      audit: options.audit,
      connectors: options.connectors,
      datasets: options.datasets,
      scheduler: options.scheduler,
      approvals: options.approvals,
      grants: options.grants,
      changesets: options.changesets,
      findings: options.findings,
      extensions: options.extensions,
      pluginHost: options.pluginHost,
      pluginManager: options.pluginManager,
      pluginIssues: options.pluginIssues,
      operations: options.operations,
      dataSnapshots: options.dataSnapshots,
      uiActions: options.uiActions,
      bridge: options.bridge,
      providers: options.providers,
      setAuthCookie: (token) => {
        const isHttps =
          c.req.header("x-forwarded-proto") === "https" || c.req.url.startsWith("https://");
        setCookie(c, AUTH_COOKIE_NAME, token, {
          httpOnly: true,
          sameSite: "Lax",
          secure: isHttps,
          path: "/",
          maxAge: DEFAULT_COOKIE_MAX_AGE_SECONDS,
        });
      },
      clearAuthCookie: () => {
        deleteCookie(c, AUTH_COOKIE_NAME, { path: "/" });
      },
    };

    const { matched, response } = await rpcHandler.handle(c.req.raw, {
      prefix: "/api/rpc",
      context,
    });

    if (matched) {
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        if (!headers.has(key)) headers.set(key, value);
      }
      const setCookies = c.res.headers.getSetCookie?.() ?? [];
      for (const cookie of setCookies) {
        headers.append("set-cookie", cookie);
      }
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return c.json({ error: "RPC endpoint not found" }, 404);
  });

  app.post("/api/upload", async (c) => {
    if (isDraining()) {
      return c.json({ error: "Server is draining" }, 503);
    }
    const principal = authPort.authenticate({
      headers: c.req.raw.headers,
      cookieToken: getCookie(c, AUTH_COOKIE_NAME),
    });
    if (!principal) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const contentLength = Number(c.req.header("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
      return c.json({ error: `Request exceeds ${DEFAULT_UPLOAD_MAX_BYTES} bytes` }, 413);
    }

    let formData: FormData;
    try {
      formData = await createLimitedRequest(c.req.raw, MAX_MULTIPART_BYTES).formData();
    } catch (err) {
      if (
        (err instanceof Error && err.message === "UPLOAD_TOO_LARGE") ||
        (err instanceof TypeError &&
          err.cause instanceof Error &&
          err.cause.message === "UPLOAD_TOO_LARGE")
      ) {
        return c.json({ error: `File exceeds ${DEFAULT_UPLOAD_MAX_BYTES} bytes` }, 413);
      }
      return c.json({ error: "Invalid multipart upload" }, 400);
    }

    const file = formData.get("file");
    if (!(file instanceof File)) {
      return c.json({ error: "Missing file field" }, 400);
    }
    if (file.size > DEFAULT_UPLOAD_MAX_BYTES) {
      return c.json({ error: `File exceeds ${DEFAULT_UPLOAD_MAX_BYTES} bytes` }, 413);
    }

    const rawExt = extname(file.name)
      .toLowerCase()
      .replace(/[^a-z0-9.]/g, "");
    const safeExt = rawExt.length <= 12 ? rawExt : "";
    const attachmentId = randomUUID();
    const targetPath = join(options.inboxDir, `${attachmentId}${safeExt}`);
    let writtenBytes = 0;
    const byteGuard = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        writtenBytes += chunk.length;
        if (writtenBytes > DEFAULT_UPLOAD_MAX_BYTES) {
          callback(new Error("UPLOAD_TOO_LARGE"));
          return;
        }
        callback(null, chunk);
      },
    });
    try {
      const source = Readable.fromWeb(
        file.stream() as unknown as import("node:stream/web").ReadableStream<Uint8Array>,
      );
      await pipeline(source, byteGuard, createWriteStream(targetPath));
    } catch (err) {
      await unlink(targetPath).catch(() => {});
      if (err instanceof Error && err.message === "UPLOAD_TOO_LARGE") {
        return c.json({ error: `File exceeds ${DEFAULT_UPLOAD_MAX_BYTES} bytes` }, 413);
      }
      throw err;
    }
    const safeName = sanitizeAttachmentName(file.name);

    return c.json({
      attachmentId,
      name: safeName || attachmentId,
      path: targetPath,
      mimeType: file.type || "application/octet-stream",
      size: writtenBytes,
    });
  });

  // Serve verified web-only assets strictly for enabled plugins in plugins.lock.json.
  app.get("/api/plugins/:name/*", async (c) => {
    const principal = authPort.authenticate({
      headers: c.req.raw.headers,
      cookieToken: getCookie(c, AUTH_COOKIE_NAME),
    });
    if (!principal) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    let name: string;
    let relPath: string;
    try {
      name = decodeURIComponent(c.req.param("name"));
      const prefix = `/api/plugins/${encodeURIComponent(name)}/`;
      const rawPath = c.req.path.startsWith(prefix)
        ? c.req.path.slice(prefix.length)
        : c.req.path.replace(/^\/api\/plugins\/[^/]+\//, "");
      relPath = rawPath
        .split("/")
        .map((seg) => decodeURIComponent(seg))
        .join("/");
    } catch {
      return c.json({ error: "Invalid plugin asset path encoding" }, 400);
    }

    if (!options.pluginManager) {
      return c.json({ error: "Plugin manager unavailable" }, 404);
    }

    const resolved = options.pluginManager.resolvePluginAsset(name, relPath);
    if (!resolved) {
      return c.json({ error: "Plugin asset not found" }, 404);
    }
    const content = await readFile(resolved.absPath);
    const contentType =
      MIME_BY_EXT[extname(resolved.absPath).toLowerCase()] ?? "application/octet-stream";
    return new Response(content, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "no-store",
        ...SECURITY_HEADERS,
      },
    });
  });

  // Static hosting for apps/web/dist with SPA fallback (excluding /api/* and missing static assets)
  app.get("*", async (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith("/api/")) {
      return c.json({ error: "Not found" }, 404);
    }

    if (!(await isExistingFile(join(resolvedDist, "index.html")))) {
      return c.text("Coco server is running. Build apps/web to serve the Web UI.", 200);
    }

    const safeRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const candidate = resolve(resolvedDist, safeRel);
    const insideDist = isInsideRoot(resolvedDist, candidate);
    const ext = extname(candidate).toLowerCase();
    const isRegularFile = insideDist && Boolean(ext) && (await isExistingFile(candidate));

    if (!isRegularFile && STATIC_ASSET_EXTENSIONS.has(ext)) {
      return c.text("Not found", 404);
    }

    const filePath = isRegularFile ? candidate : join(resolvedDist, "index.html");
    const content = await readFile(filePath);
    const contentType = MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    return new Response(content, {
      status: 200,
      headers: {
        "content-type": contentType,
        ...SECURITY_HEADERS,
        ...(filePath.endsWith("index.html")
          ? { "cache-control": "no-cache" }
          : {
              "cache-control": `public, max-age=${DEFAULT_STATIC_CACHE_MAX_AGE_SECONDS}, immutable`,
            }),
      },
    });
  });

  return app;
}
