import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { net, protocol } from "electron";
import type { DesktopRuntime } from "./runtime-manager.js";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "coco",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const policy =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https:; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'";
export function registerDesktopProtocol(root: string, runtime: DesktopRuntime, devOrigin?: string) {
  protocol.handle("coco", async (request) => {
    const url = new URL(request.url);
    const missing = () => new Response(null, { status: 404 });
    if (request.method !== "GET" || url.host !== "app" || url.username || url.password)
      return missing();
    try {
      const parts = url.pathname.slice(1).split("/").map(decodeURIComponent);
      if (parts.some((p) => !p || p.startsWith(".") || p.includes("\0") || /[\\/:]/.test(p)))
        return missing();
      let file: string | null;
      const plugin = parts[0] === "plugins";
      if (plugin) {
        const [, name, checksum, ...path] = parts;
        if (
          !name ||
          !checksum ||
          !path.length ||
          !/^\w[\w.-]*$/.test(name) ||
          !/^[a-f0-9]{64}$/.test(checksum)
        )
          return missing();
        file = await runtime.asset(name, checksum, path.join("/"));
        if (
          !file ||
          ![
            ".js",
            ".mjs",
            ".css",
            ".png",
            ".jpg",
            ".jpeg",
            ".svg",
            ".webp",
            ".woff2",
            ".json",
          ].includes(extname(file).toLowerCase())
        )
          return missing();
      } else {
        file = resolve(root, ...parts);
        if (!file.startsWith(root + sep)) return missing();
      }
      const response = await net.fetch(pathToFileURL(file).href);
      if (!response.ok) return missing();
      const headers = new Headers(response.headers);
      const lowerFile = file.toLowerCase();
      if (lowerFile.endsWith(".js") || lowerFile.endsWith(".mjs"))
        headers.set("Content-Type", "text/javascript; charset=utf-8");
      headers.set("Content-Security-Policy", policy);
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Cache-Control", "no-store");
      if (devOrigin && plugin) headers.set("Access-Control-Allow-Origin", devOrigin);
      return new Response(response.body, { headers });
    } catch {
      return missing();
    }
  });
}
