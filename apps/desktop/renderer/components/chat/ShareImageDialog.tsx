import { Check, Copy, Download } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import type { ChatMessage } from "@/lib/orpc";
import { cn } from "@/lib/utils";

type BackdropPreset = "none" | "aurora" | "ocean" | "sunset";
type ShareTheme = "light" | "dark";
type ShareLayout = "chat" | "post";

const BACKDROPS: Record<BackdropPreset, { label: string; colors: [string, string] | null }> = {
  none: { label: "无", colors: null },
  aurora: { label: "极光", colors: ["#1e3a5f", "#2f6b5a"] },
  ocean: { label: "海洋", colors: ["#0f2c59", "#1d6fa3"] },
  sunset: { label: "日落", colors: ["#5e2a4f", "#c96f4b"] },
};

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const rawLine of text.split("\n")) {
    if (!rawLine) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const ch of rawLine) {
      const next = current + ch;
      if (current && ctx.measureText(next).width > maxWidth) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function renderShareCanvas({
  canvas,
  title,
  messages,
  theme,
  layout,
  backdrop,
  width,
  padding,
}: {
  canvas: HTMLCanvasElement;
  title: string;
  messages: readonly ChatMessage[];
  theme: ShareTheme;
  layout: ShareLayout;
  backdrop: BackdropPreset;
  width: number;
  padding: number;
}) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const isDark = theme === "dark";
  const fontFamily =
    '"Inter Variable", "Inter", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  const bodySize = 14;
  const lineHeight = 22;
  const cardPad = 24;
  const innerWidth = Math.max(240, width - padding * 2);
  const contentWidth = innerWidth - cardPad * 2;
  const maxBubbleWidth = layout === "chat" ? Math.floor(contentWidth * 0.82) : contentWidth;

  // First pass: measure total height accurately.
  ctx.font = `400 ${bodySize}px ${fontFamily}`;
  const blocks = messages.map((msg) => {
    const isUser = msg.role === "user";
    const textMaxW = isUser && layout === "chat" ? maxBubbleWidth - 28 : contentWidth;
    const lines = wrapCanvasText(ctx, msg.text || "(空消息)", textMaxW);
    const height =
      lines.length * lineHeight +
      (isUser && layout === "chat" ? 20 : 26) +
      (layout === "post" ? 8 : 0);
    return { msg, lines, height, textMaxW };
  });

  const headerHeight = 46;
  const footerHeight = 32;
  const gap = 16;
  const bodyHeight = blocks.reduce((acc, b, idx) => acc + b.height + (idx > 0 ? gap : 0), 0);
  const cardHeight = headerHeight + Math.max(60, bodyHeight) + footerHeight + cardPad * 2;
  const totalHeight = cardHeight + padding * 2;
  const scale = 2;

  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(totalHeight * scale);
  ctx.scale(scale, scale);

  // Backdrop
  const preset = BACKDROPS[backdrop].colors;
  if (preset) {
    const grad = ctx.createLinearGradient(0, 0, width, totalHeight);
    grad.addColorStop(0, preset[0]);
    grad.addColorStop(1, preset[1]);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = isDark ? "#0d0e11" : "#f4f5f7";
  }
  ctx.fillRect(0, 0, width, totalHeight);

  // Card surface
  const cardX = padding;
  const cardY = padding;
  ctx.fillStyle = isDark ? "#17191d" : "#ffffff";
  drawRoundedRect(ctx, cardX, cardY, innerWidth, cardHeight, 16);
  ctx.fill();
  ctx.strokeStyle = isDark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.08)";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Header
  ctx.fillStyle = isDark ? "#f3f4f6" : "#111827";
  ctx.font = `600 15px ${fontFamily}`;
  ctx.fillText(title || "Coco 对话", cardX + cardPad, cardY + cardPad + 16, contentWidth);
  ctx.strokeStyle = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)";
  ctx.beginPath();
  ctx.moveTo(cardX + cardPad, cardY + cardPad + 34);
  ctx.lineTo(cardX + innerWidth - cardPad, cardY + cardPad + 34);
  ctx.stroke();

  // Messages
  let y = cardY + cardPad + headerHeight;
  for (const block of blocks) {
    const isUser = block.msg.role === "user";
    if (isUser && layout === "chat") {
      ctx.font = `400 ${bodySize}px ${fontFamily}`;
      const maxLineW = block.lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
      const bubbleW = Math.min(maxBubbleWidth, Math.max(80, Math.ceil(maxLineW) + 28));
      const bubbleX = cardX + innerWidth - cardPad - bubbleW;
      ctx.fillStyle = isDark ? "#2b303a" : "#eceef2";
      drawRoundedRect(ctx, bubbleX, y, bubbleW, block.height, 12);
      ctx.fill();
      ctx.fillStyle = isDark ? "#f3f4f6" : "#111827";
      block.lines.forEach((line, idx) => {
        ctx.fillText(line, bubbleX + 14, y + 22 + idx * lineHeight);
      });
    } else {
      ctx.fillStyle = isDark ? "#9ca3af" : "#6b7280";
      ctx.font = `600 12px ${fontFamily}`;
      ctx.fillText(isUser ? "用户" : "Coco", cardX + cardPad, y + 14);
      ctx.fillStyle = isDark ? "#e5e7eb" : "#1f2937";
      ctx.font = `400 ${bodySize}px ${fontFamily}`;
      block.lines.forEach((line, idx) => {
        ctx.fillText(line, cardX + cardPad, y + 36 + idx * lineHeight);
      });
    }
    y += block.height + gap;
  }

  // Footer
  ctx.fillStyle = isDark ? "#6b7280" : "#9ca3af";
  ctx.font = `500 11px ${fontFamily}`;
  ctx.fillText("由 Coco 导出", cardX + cardPad, cardY + cardHeight - cardPad + 4);
}

export function ShareImageDialog({
  open,
  onOpenChange,
  title,
  messages,
  initialMessageId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  messages: readonly ChatMessage[];
  initialMessageId?: string | null;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [theme, setTheme] = useState<ShareTheme>("light");
  const [layout, setLayout] = useState<ShareLayout>("chat");
  const [backdrop, setBackdrop] = useState<BackdropPreset>("aurora");
  const [width, setWidth] = useState(640);
  const [padding, setPadding] = useState(32);
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatus("idle");
    if (initialMessageId) {
      const idx = messages.findIndex((m) => m.id === initialMessageId);
      if (idx !== -1) {
        const msg = messages[idx];
        const prev = idx > 0 ? messages[idx - 1] : undefined;
        // Pre-select the question + answer pair when possible for convenience.
        if (msg?.role === "assistant" && prev?.role === "user") {
          setSelectedIds([prev.id, msg.id]);
          return;
        }
        if (msg) {
          setSelectedIds([msg.id]);
          return;
        }
      }
    }
    setSelectedIds(messages.map((m) => m.id));
  }, [open, initialMessageId, messages]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const selectedMessages = useMemo(
    () => messages.filter((m) => selectedIds.includes(m.id)),
    [messages, selectedIds],
  );

  useEffect(() => {
    if (!open || !canvasRef.current || selectedMessages.length === 0) return;
    renderShareCanvas({
      canvas: canvasRef.current,
      title,
      messages: selectedMessages,
      theme,
      layout,
      backdrop,
      width,
      padding,
    });
  }, [open, selectedMessages, title, theme, layout, backdrop, width, padding]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCopy = async () => {
    const canvas = canvasRef.current;
    if (!canvas || selectedMessages.length === 0) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob || typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        setStatus("error");
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setStatus("copied");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setStatus("idle"), COPY_FEEDBACK_MS);
    } catch {
      setStatus("error");
    }
  };

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas || selectedMessages.length === 0) return;
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.download = `${(title || "coco-chat").replace(/[^\w\u4e00-\u9fa5-]+/g, "-")}.png`;
    link.href = url;
    link.click();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl p-5">
        <DialogHeader>
          <DialogTitle>分享为图片</DialogTitle>
        </DialogHeader>

        <div className="mt-2 grid gap-4 md:grid-cols-[240px_1fr]">
          <div className="space-y-4 text-footnote">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-caption text-muted-foreground">
                <span>选择消息（已选 {selectedIds.length} 条）</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.length === messages.length ? [] : messages.map((m) => m.id),
                    )
                  }
                  className="text-foreground/80 hover:text-foreground cursor-pointer"
                >
                  {selectedIds.length === messages.length ? "取消全选" : "全选"}
                </button>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border/70 p-1.5">
                {messages.map((m) => {
                  const checked = selectedIds.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className="flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-muted/60 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(m.id)}
                        className="mt-0.5 shrink-0"
                      />
                      <span className="min-w-0 truncate text-caption text-foreground/90">
                        {m.role === "user" ? "用户：" : "Coco："}
                        {m.text.slice(0, 48)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-caption text-muted-foreground">排版</div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    ["chat", "对话"],
                    ["post", "帖子"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setLayout(v)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-caption transition-colors cursor-pointer",
                      layout === v
                        ? "border-foreground bg-muted font-medium text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-caption text-muted-foreground">主题</div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    ["light", "浅色"],
                    ["dark", "深色"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setTheme(v)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-caption transition-colors cursor-pointer",
                      theme === v
                        ? "border-foreground bg-muted font-medium text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-caption text-muted-foreground">背景</div>
              <div className="grid grid-cols-4 gap-1">
                {(Object.keys(BACKDROPS) as BackdropPreset[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBackdrop(key)}
                    className={cn(
                      "rounded-lg border px-1.5 py-1 text-caption transition-colors cursor-pointer",
                      backdrop === key
                        ? "border-foreground bg-muted font-medium text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {BACKDROPS[key].label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-caption text-muted-foreground tabular-nums">
                <span>画布宽度</span>
                <span>{width} px</span>
              </div>
              <input
                type="range"
                min={420}
                max={960}
                step={20}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="w-full"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-caption text-muted-foreground tabular-nums">
                <span>留白</span>
                <span>{padding} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={64}
                step={8}
                value={padding}
                onChange={(e) => setPadding(Number(e.target.value))}
                className="w-full"
              />
            </label>
          </div>

          <div className="flex min-h-[280px] flex-col gap-3">
            <div className="flex max-h-[60vh] flex-1 items-start justify-center overflow-auto rounded-xl border border-border/70 bg-muted/30 p-3">
              {selectedMessages.length === 0 ? (
                <div className="py-16 text-footnote text-muted-foreground">请至少选择一条消息</div>
              ) : (
                <canvas
                  ref={canvasRef}
                  className="h-auto max-w-full rounded-lg shadow-sm"
                  aria-label="分享图片预览"
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-muted-foreground">
                {status === "copied"
                  ? "图片已复制到剪贴板"
                  : status === "error"
                    ? "当前环境不支持复制图片，请改为导出 PNG"
                    : "PNG 图片（2× 分辨率）"}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={selectedMessages.length === 0}
                  onClick={() => void handleCopy()}
                >
                  {status === "copied" ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  复制图片
                </Button>
                <Button
                  type="button"
                  disabled={selectedMessages.length === 0}
                  onClick={handleDownload}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  导出 PNG
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
