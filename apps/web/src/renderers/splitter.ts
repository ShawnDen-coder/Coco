export type MessageSegment =
  | { id: string; type: "markdown"; text: string }
  | { id: string; type: "block"; lang: string; code: string; closed: boolean };

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;

function stripInlineClosingFence(text: string, marker: string): { code: string; closed: boolean } {
  const ch = marker[0] ?? "`";
  const escaped = ch === "`" ? "`" : "~";
  const closeRe = new RegExp(`\\s*${escaped}{${marker.length},}\\s*$`);
  if (closeRe.test(text)) {
    return { code: text.replace(closeRe, "").trimEnd(), closed: true };
  }
  return { code: text, closed: false };
}

/**
 * Splits a streaming assistant message into ordered Markdown and fenced-block
 * segments. Unclosed fences are emitted with `closed: false` so generative UI
 * renderers (e.g. OpenUI) can progressively render while streaming.
 * Tolerates 0–3 leading spaces (CommonMark) and inline ` ```openui ... ` payloads
 * emitted by LLMs that forget the newline right after the language tag.
 */
export function splitMessageSegments(input: string): MessageSegment[] {
  if (!input) return [];

  const lines = input.split("\n");
  const segments: MessageSegment[] = [];
  let mdLines: string[] = [];
  let inFence = false;
  let fenceMarker = "";
  let fenceLang = "";
  let codeLines: string[] = [];

  const flushMarkdown = () => {
    const text = mdLines.join("\n");
    if (text.length > 0) {
      segments.push({ id: `md-${segments.length}`, type: "markdown", text });
    }
    mdLines = [];
  };

  for (const line of lines) {
    if (!inFence) {
      const match = line.match(FENCE_OPEN_RE);
      if (match) {
        flushMarkdown();
        fenceMarker = match[1] ?? "```";
        const info = (match[2] ?? "").trim();
        const firstSpace = info.search(/\s/);
        fenceLang = (firstSpace === -1 ? info : info.slice(0, firstSpace)).toLowerCase();
        const rest = firstSpace === -1 ? "" : info.slice(firstSpace).trim();
        codeLines = [];
        if (fenceLang === "openui" && rest.length > 0) {
          const inline = stripInlineClosingFence(rest, fenceMarker);
          if (inline.closed) {
            segments.push({
              id: `blk-${segments.length}-openui`,
              type: "block",
              lang: "openui",
              code: inline.code,
              closed: true,
            });
            fenceMarker = "";
            fenceLang = "";
            continue;
          }
          codeLines.push(rest);
        }
        inFence = true;
        continue;
      }
      mdLines.push(line);
    } else {
      const trimmed = line.trim();
      const ch = fenceMarker[0] ?? "`";
      if (trimmed.length >= fenceMarker.length && trimmed === ch.repeat(trimmed.length)) {
        segments.push({
          id: `blk-${segments.length}-${fenceLang || "text"}`,
          type: "block",
          lang: fenceLang,
          code: codeLines.join("\n"),
          closed: true,
        });
        inFence = false;
        fenceMarker = "";
        fenceLang = "";
        codeLines = [];
      } else {
        codeLines.push(line);
      }
    }
  }

  if (inFence) {
    segments.push({
      id: `blk-${segments.length}-${fenceLang || "text"}`,
      type: "block",
      lang: fenceLang,
      code: codeLines.join("\n"),
      closed: false,
    });
  } else {
    flushMarkdown();
  }

  return segments;
}
