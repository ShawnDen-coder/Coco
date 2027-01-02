import {
  BENTO_LAYOUT_META,
  BENTO_LAYOUTS,
  type DashboardBoard,
  type DashboardCard,
  formatBoardFileName,
} from "../contract.js";

function esc(value: string | undefined): string {
  return (value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderCardHtml(card: DashboardCard, index: number): string {
  const title = esc(card.title);
  const sizeAttr = esc(card.size);
  const kindLabel =
    card.kind === "metric"
      ? "KPI"
      : card.kind === "prompt"
        ? "指令"
        : card.kind === "openui"
          ? "OpenUI"
          : "笔记";

  let body = "";
  if (card.kind === "metric") {
    const val = esc(card.config.value?.trim() || "—");
    const unit = card.config.unit?.trim()
      ? `<span class="metric-unit">${esc(card.config.unit.trim())}</span>`
      : "";
    const delta = card.config.delta?.trim()
      ? `<span class="delta tone-${esc(card.config.tone ?? "neutral")}">${esc(card.config.delta.trim())}</span>`
      : "";
    const caption = card.config.caption?.trim()
      ? `<span class="caption">${esc(card.config.caption.trim())}</span>`
      : "";
    body = `
      <div class="metric-row">
        <span class="metric-val">${val}</span>${unit}
      </div>
      ${delta || caption ? `<div class="metric-meta">${delta}${caption}</div>` : ""}`;
  } else if (card.kind === "prompt") {
    const prompt = esc(card.config.prompt?.trim() || "");
    const hint = card.config.hint?.trim()
      ? `<p class="hint">${esc(card.config.hint.trim())}</p>`
      : "";
    body = `<p class="prose">${prompt || "—"}</p>${hint}`;
  } else if (card.kind === "openui") {
    body = `<pre class="code">${esc(card.config.code?.trim() || "")}</pre>`;
  } else {
    body = `<div class="prose pre-wrap">${esc(card.config.body?.trim() || "")}</div>`;
  }

  return `<article class="tile" data-index="${index}" data-size="${sizeAttr}" data-kind="${esc(card.kind)}">
  <header class="tile-head">
    <h2 class="tile-title">${title}</h2>
    <span class="tile-kind">${kindLabel}</span>
  </header>
  <div class="tile-body">${body}</div>
</article>`;
}

/**
 * Generates a self-contained, zero-dependency static HTML webpage following
 * Apple HIG light & dark materials with live layout & theme switching.
 * Safe to deploy directly to Nginx / OSS / internal static hosting.
 */
export function buildBoardHtml(board: DashboardBoard): string {
  const fileName = formatBoardFileName(board.title);
  const pageTitle = esc(board.title);
  const desc = board.description?.trim()
    ? `<p class="lead">${esc(board.description.trim())}</p>`
    : "";
  const cardsHtml = board.cards.map((card, i) => renderCardHtml(card, i)).join("\n");
  const initialTheme = board.theme === "light" || board.theme === "dark" ? board.theme : "system";
  const layoutButtons = BENTO_LAYOUTS.map(
    (id) =>
      `<button type="button" class="seg-btn" data-layout-btn="${id}" aria-pressed="${id === board.layout}">${esc(BENTO_LAYOUT_META[id].label)}</button>`,
  ).join("");
  const updated = esc(board.updatedAt.slice(0, 10));

  return `<!doctype html>
<html lang="zh-CN" data-theme="${initialTheme}" data-layout="${esc(board.layout)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<title>${pageTitle} · ${esc(fileName)}</title>
<style>
  :root, [data-theme="light"] {
    --bg: #f5f5f7;
    --surface: #ffffff;
    --surface-2: rgba(118, 118, 128, 0.08);
    --hairline: rgba(0, 0, 0, 0.06);
    --label: #1d1d1f;
    --label-2: #6e6e73;
    --label-3: #86868b;
    --accent: #0071e3;
    --success-bg: rgba(52, 199, 89, 0.14);
    --success-fg: #1f7a38;
    --warn-bg: rgba(255, 159, 10, 0.16);
    --warn-fg: #9a5b00;
    --danger-bg: rgba(255, 59, 48, 0.14);
    --danger-fg: #b42318;
    --info-bg: rgba(0, 113, 227, 0.12);
    --info-fg: #0058b0;
    --shadow: 0 1px 2px rgba(0,0,0,0.03), 0 8px 24px -12px rgba(0,0,0,0.08);
    color-scheme: light;
  }
  [data-theme="dark"] {
    --bg: #000000;
    --surface: #1c1c1e;
    --surface-2: rgba(118, 118, 128, 0.24);
    --hairline: rgba(255, 255, 255, 0.09);
    --label: #f5f5f7;
    --label-2: #a1a1a6;
    --label-3: #8e8e93;
    --accent: #0a84ff;
    --success-bg: rgba(48, 209, 88, 0.18);
    --success-fg: #4ade80;
    --warn-bg: rgba(255, 214, 10, 0.18);
    --warn-fg: #facc15;
    --danger-bg: rgba(255, 69, 58, 0.18);
    --danger-fg: #ff6b63;
    --info-bg: rgba(10, 132, 255, 0.2);
    --info-fg: #66b2ff;
    --shadow: 0 1px 0 rgba(255,255,255,0.04) inset;
    color-scheme: dark;
  }
  @media (prefers-color-scheme: dark) {
    [data-theme="system"] {
      --bg: #000000;
      --surface: #1c1c1e;
      --surface-2: rgba(118, 118, 128, 0.24);
      --hairline: rgba(255, 255, 255, 0.09);
      --label: #f5f5f7;
      --label-2: #a1a1a6;
      --label-3: #8e8e93;
      --accent: #0a84ff;
      --success-bg: rgba(48, 209, 88, 0.18);
      --success-fg: #4ade80;
      --warn-bg: rgba(255, 214, 10, 0.18);
      --warn-fg: #facc15;
      --danger-bg: rgba(255, 69, 58, 0.18);
      --danger-fg: #ff6b63;
      --info-bg: rgba(10, 132, 255, 0.2);
      --info-fg: #66b2ff;
      --shadow: 0 1px 0 rgba(255,255,255,0.04) inset;
      color-scheme: dark;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--label);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .page { max-width: 1240px; margin: 0 auto; padding: 36px 24px 64px; }
  .topbar {
    display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between;
    gap: 16px; margin-bottom: 28px;
  }
  .title {
    margin: 0; font-size: clamp(28px, 4vw, 40px); font-weight: 700;
    letter-spacing: -0.03em; line-height: 1.08; text-wrap: balance;
  }
  .lead { margin: 8px 0 0; font-size: 15px; color: var(--label-2); line-height: 1.5; max-width: 60ch; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .seg {
    display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 3px;
    border-radius: 12px; background: var(--surface-2);
  }
  .seg-btn {
    border: 0; background: transparent; color: var(--label-2);
    font-family: inherit; font-size: 12px; font-weight: 500; line-height: 1;
    padding: 8px 11px; border-radius: 9px;
    min-height: 32px; cursor: pointer; transition: background 140ms ease, color 140ms ease;
  }
  .seg-btn[aria-pressed="true"] { background: var(--surface); color: var(--label); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .seg-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .grid {
    display: grid; grid-auto-flow: dense; gap: 16px;
    grid-auto-rows: minmax(144px, auto);
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  [data-layout="hero"] .grid, [data-layout="sidebar_split"] .grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .tile {
    display: flex; flex-direction: column; min-width: 0;
    background: var(--surface); border: 1px solid var(--hairline);
    border-radius: 22px; padding: 22px; box-shadow: var(--shadow);
  }
  .tile-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
  .tile-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--label-2); letter-spacing: -0.01em; }
  .tile-kind {
    font-size: 11px; font-weight: 600; color: var(--label-3);
    background: var(--surface-2); padding: 3px 8px; border-radius: 999px; white-space: nowrap;
  }
  .tile-body { display: flex; flex-direction: column; flex: 1; min-height: 0; gap: 10px; justify-content: space-between; }
  .metric-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
  .metric-val {
    font-size: clamp(32px, 4vw, 48px); font-weight: 700; line-height: 1.02;
    letter-spacing: -0.04em; font-variant-numeric: tabular-nums;
  }
  .metric-unit { font-size: 16px; font-weight: 500; color: var(--label-2); }
  .metric-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .delta {
    display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px;
    font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums;
  }
  .tone-neutral { background: var(--surface-2); color: var(--label-2); }
  .tone-success { background: var(--success-bg); color: var(--success-fg); }
  .tone-warning { background: var(--warn-bg); color: var(--warn-fg); }
  .tone-danger { background: var(--danger-bg); color: var(--danger-fg); }
  .tone-info { background: var(--info-bg); color: var(--info-fg); }
  .caption, .hint { font-size: 13px; color: var(--label-2); margin: 0; }
  .prose { margin: 0; font-size: 14px; line-height: 1.65; color: var(--label); overflow-wrap: anywhere; }
  .pre-wrap { white-space: pre-wrap; }
  .code {
    margin: 0; padding: 12px; border-radius: 12px; background: var(--surface-2);
    font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--label-2); overflow: auto;
  }
  .foot { margin-top: 28px; font-size: 12px; color: var(--label-3); display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }

  /* Layout presets */
  [data-layout="balanced"] .tile[data-size="wide"] { grid-column: span 2; }
  [data-layout="balanced"] .tile[data-size="tall"] { grid-row: span 2; }
  [data-layout="balanced"] .tile[data-size="lg"] { grid-column: span 2; grid-row: span 2; }
  [data-layout="hero"] .tile[data-index="0"] { grid-column: span 3; grid-row: span 2; }
  [data-layout="hero"] .tile[data-size="wide"]:not([data-index="0"]),
  [data-layout="hero"] .tile[data-size="lg"]:not([data-index="0"]) { grid-column: span 2; }
  [data-layout="sidebar_split"] .tile[data-index="0"] { grid-column: span 2; grid-row: span 2; }
  [data-layout="sidebar_split"] .tile:nth-child(3n+1):not([data-index="0"]) { grid-column: span 2; }
  [data-layout="magazine"] .tile:nth-child(5n+1) { grid-column: span 4; }
  [data-layout="magazine"] .tile:nth-child(5n+2) { grid-column: span 2; grid-row: span 2; }
  [data-layout="magazine"] .tile:nth-child(5n+3) { grid-column: span 2; }
  [data-layout="compact"] .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: minmax(128px, auto); }

  @media (max-width: 960px) {
    .grid, [data-layout="hero"] .grid, [data-layout="sidebar_split"] .grid, [data-layout="compact"] .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    [data-layout="hero"] .tile[data-index="0"],
    [data-layout="magazine"] .tile:nth-child(5n+1) { grid-column: span 2; }
  }
  @media (max-width: 600px) {
    .page { padding: 24px 16px 48px; }
    .grid, [data-layout="hero"] .grid, [data-layout="sidebar_split"] .grid, [data-layout="compact"] .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .tile { grid-column: span 1 !important; grid-row: span 1 !important; }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; }
  }
</style>
</head>
<body>
<main class="page">
  <header class="topbar">
    <div>
      <h1 class="title">${pageTitle}</h1>
      ${desc}
    </div>
    <div class="controls">
      <div class="seg" role="group" aria-label="Bento 布局">${layoutButtons}</div>
      <div class="seg" role="group" aria-label="主题">
        <button type="button" class="seg-btn" data-theme-btn="system" aria-pressed="${initialTheme === "system"}">系统</button>
        <button type="button" class="seg-btn" data-theme-btn="light" aria-pressed="${initialTheme === "light"}">浅色</button>
        <button type="button" class="seg-btn" data-theme-btn="dark" aria-pressed="${initialTheme === "dark"}">深色</button>
      </div>
    </div>
  </header>
  <section class="grid">${cardsHtml}</section>
  <footer class="foot">
    <span>${esc(fileName)} · ${board.cardCount} 张卡片</span>
    <span>更新于 ${updated}</span>
  </footer>
</main>
<script>
  const root = document.documentElement;
  document.querySelectorAll("[data-layout-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-layout-btn");
      root.setAttribute("data-layout", next);
      document.querySelectorAll("[data-layout-btn]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    });
  });
  document.querySelectorAll("[data-theme-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-theme-btn");
      root.setAttribute("data-theme", next);
      document.querySelectorAll("[data-theme-btn]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    });
  });
</script>
</body>
</html>`;
}

function toDownloadFileName(title: string): string {
  const base = formatBoardFileName(title).replace(/\.board$/i, "");
  const safe = base.replace(/[<>:"/\\|?*]+/g, "-").trim() || "dashboard";
  return `${safe}.html`;
}

/**
 * Triggers a client-side download of a self-contained static `.html` webpage
 * for the given board, ready to host on internal static infrastructure.
 */
export function downloadBoardHtml(board: DashboardBoard): void {
  if (typeof document === "undefined" || typeof Blob === "undefined") return;
  const html = buildBoardHtml(board);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = toDownloadFileName(board.title);
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
