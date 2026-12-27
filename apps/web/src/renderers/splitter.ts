export type MessageSegment =
  | { id: string; type: "markdown"; text: string }
  | { id: string; type: "block"; lang: string; code: string; closed: boolean };

const FENCE_OPEN_RE = /^(`{3,}|~{3,})([^\n]*)$/;

/**
 * Splits a streaming assistant message into ordered Markdown and fenced-block
 * segments. Unclosed fences are emitted with `closed: false` so generative UI
 * renderers (e.g. OpenUI) can progressively render while streaming.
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
        inFence = true;
        fenceMarker = match[1] ?? "```";
        const info = (match[2] ?? "").trim();
        fenceLang = (info.split(/\s+/)[0] ?? "").toLowerCase();
        codeLines = [];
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
