import { APP_LINK_PREFIX } from "@coco/app-protocol";
import { createParser, type ElementNode } from "@openuidev/react-lang";
import { composePinnedTools, type PinnedToolDecision } from "@/components/chat/MessageTranscript";
import { getActiveOpenUILibrary, getOpenUIComponentOwner } from "@/genui/library";
import { normalizeOpenUIStatements } from "@/genui/OpenUIBlock";
import type { ToolCallView } from "@/lib/orpc";
import { getBlockRendererOwner } from "@/renderers/BlockRegistry";
import { splitMessageSegments } from "@/renderers/splitter";

export interface OpenUINodeTrace {
  id: string;
  name: string;
  owner: string;
  dataSource?: string;
  uri?: string;
  children: OpenUINodeTrace[];
}

export interface SegmentComposition {
  id: string;
  kind: "markdown" | "openui" | "block" | "code";
  lang?: string;
  owner: string;
  closed: boolean;
  preview: string;
  rawCode?: string;
  openuiNodes?: OpenUINodeTrace[];
  parseErrors?: Array<{ code: string; message: string }>;
}

export interface TurnComposition {
  messageId: string;
  role: "assistant";
  streaming: boolean;
  segments: SegmentComposition[];
  toolDecisions: PinnedToolDecision[];
  keptPinnedCount: number;
  appLinks: string[];
  layoutHint: string;
  errorCount: number;
}

const APP_LINK_RE = new RegExp(
  `${APP_LINK_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\s)"'>]+`,
  "g",
);

function isElementNode(value: unknown): value is ElementNode {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.typeName === "string" &&
    candidate.props !== null &&
    typeof candidate.props === "object"
  );
}

function summarizeDataSource(props: Record<string, unknown>): string | undefined {
  if (typeof props.dataRef === "string" && props.dataRef) return `dataRef:${props.dataRef}`;
  if (typeof props.sourceDataRef === "string" && props.sourceDataRef) {
    return `card:${props.sourceDataRef}`;
  }
  if (Array.isArray(props.items) && props.items.length > 0) return "inline";
  if (Array.isArray(props.rows) && props.rows.length > 0) return "inline";
  if (Array.isArray(props.changes) && props.changes.length > 0) return "inline";
  return undefined;
}

function walkElementNode(
  node: ElementNode,
  path: string,
  ownerOf: (name: string) => string | undefined,
  links: Set<string>,
  depth = 0,
): OpenUINodeTrace {
  const props = (node.props ?? {}) as Record<string, unknown>;
  const uri = typeof props.uri === "string" ? props.uri : undefined;
  if (uri?.startsWith(APP_LINK_PREFIX)) links.add(uri);
  const children: OpenUINodeTrace[] = [];
  if (depth < 8) {
    for (const [key, value] of Object.entries(props)) {
      if (isElementNode(value)) {
        children.push(walkElementNode(value, `${path}.${key}`, ownerOf, links, depth + 1));
      } else if (Array.isArray(value)) {
        value.forEach((item, idx) => {
          if (isElementNode(item)) {
            children.push(
              walkElementNode(item, `${path}.${key}[${idx}]`, ownerOf, links, depth + 1),
            );
          }
        });
      }
    }
  }
  return {
    id: path,
    name: node.typeName,
    owner: ownerOf(node.typeName) ?? "unknown",
    dataSource: summarizeDataSource(props),
    uri,
    children,
  };
}

function detectLayoutHint(segments: SegmentComposition[], keptPinnedCount: number): string {
  const totalParts = segments.length + keptPinnedCount;
  if (totalParts === 0) return "空回答";
  if (totalParts === 2 && segments.some((s) => s.kind === "markdown")) {
    return "若非 markdown 部分为 summary 且无 table/pre，≥42rem 时 CSS :has() 会切换为双列 Grid";
  }
  return `纵向流式堆叠（${segments.length} 个文本/块段 + ${keptPinnedCount} 个 Pinned 卡片）`;
}

export interface BuildTurnCompositionOptions {
  messageId: string;
  text: string;
  toolCalls?: ToolCallView[];
  streaming?: boolean;
  parseOpenUI?: (code: string) => {
    root: ElementNode | null;
    errors: Array<{ code: string; message: string }>;
  };
  getBlockOwner?: (lang: string) => string | undefined;
  getComponentOwner?: (name: string) => string | undefined;
}

/**
 * Compiles one assistant turn into a single inspectable composition plan reusing
 * the exact same splitter and pinned-tool rules that drive live rendering.
 */
export function buildTurnComposition(options: BuildTurnCompositionOptions): TurnComposition {
  const {
    messageId,
    text,
    toolCalls,
    streaming = false,
    getBlockOwner = getBlockRendererOwner,
    getComponentOwner = getOpenUIComponentOwner,
  } = options;
  const rawSegments = text ? splitMessageSegments(text) : [];
  const { kept, decisions } = composePinnedTools(toolCalls, rawSegments, undefined, undefined, {
    deferPluginFallback: streaming,
  });

  let parse: (code: string) => {
    root: ElementNode | null;
    errors: Array<{ code: string; message: string }>;
  };
  if (options.parseOpenUI) {
    parse = options.parseOpenUI;
  } else {
    const lib = getActiveOpenUILibrary();
    const parser = createParser(lib.toJSONSchema(), lib.root);
    parse = (code: string) => {
      const result = parser.parse(normalizeOpenUIStatements(code));
      return {
        root: (result.root as ElementNode | null) ?? null,
        errors: result.meta?.errors ?? [],
      };
    };
  }

  const links = new Set<string>();
  let errorCount = 0;

  const segments: SegmentComposition[] = rawSegments.map((seg) => {
    if (seg.type === "markdown") {
      for (const match of seg.text.matchAll(APP_LINK_RE)) {
        links.add(match[0]);
      }
      return {
        id: seg.id,
        kind: "markdown",
        owner: "builtin",
        closed: true,
        preview: seg.text.replace(/\s+/g, " ").trim().slice(0, 72),
      };
    }

    const lang = seg.lang.toLowerCase();
    const blockOwner = getBlockOwner(seg.lang);
    const kind: SegmentComposition["kind"] =
      lang === "openui" && blockOwner ? "openui" : blockOwner ? "block" : "code";

    const entry: SegmentComposition = {
      id: seg.id,
      kind,
      lang: seg.lang || "text",
      owner: blockOwner ?? "builtin",
      closed: seg.closed,
      preview: seg.code.replace(/\s+/g, " ").trim().slice(0, 72),
      rawCode: kind === "openui" ? seg.code : undefined,
    };

    if (kind === "openui") {
      try {
        const parsed = parse(seg.code);
        if (parsed.root) {
          entry.openuiNodes = [walkElementNode(parsed.root, seg.id, getComponentOwner, links)];
        }
        if (parsed.errors.length > 0) {
          entry.parseErrors = parsed.errors.map((err) => ({
            code: err.code,
            message: err.message,
          }));
          if (seg.closed) errorCount += parsed.errors.length;
        }
      } catch (err) {
        entry.parseErrors = [
          {
            code: "PARSE_EXCEPTION",
            message: err instanceof Error ? err.message : String(err),
          },
        ];
        if (seg.closed) errorCount += 1;
      }
    }

    return entry;
  });

  return {
    messageId,
    role: "assistant",
    streaming,
    segments,
    toolDecisions: decisions,
    keptPinnedCount: kept.length,
    appLinks: [...links],
    layoutHint: detectLayoutHint(segments, kept.length),
    errorCount,
  };
}
