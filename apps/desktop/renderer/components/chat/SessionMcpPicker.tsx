import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { McpLogo } from "@/components/McpLogo";
import { orpc } from "@/lib/orpc";
import { cn } from "@/lib/utils";

interface ConnectedMcpServerOption {
  key: string;
  label: string;
  toolCount: number;
}

const STORAGE_PREFIX = "coco.session.mcp.";

export function readSessionMcpSelection(sessionId: string): string[] | undefined {
  if (!sessionId) return undefined;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${sessionId}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return undefined;
  }
}

export function writeSessionMcpSelection(sessionId: string, selected: string[] | undefined) {
  if (!sessionId) return;
  try {
    if (selected === undefined) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${sessionId}`);
    } else {
      window.localStorage.setItem(`${STORAGE_PREFIX}${sessionId}`, JSON.stringify(selected));
    }
  } catch {
    // Ignore storage quota / access errors.
  }
}

/**
 * Compact per-session MCP server picker rendered in the chat Composer toolbar.
 * `value === undefined` means all connected MCP servers are active for the session.
 */
export function SessionMcpPicker({
  value,
  onChange,
  disabled,
}: {
  value: string[] | undefined;
  onChange: (next: string[] | undefined) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [servers, setServers] = useState<ConnectedMcpServerOption[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadServers = useCallback(async () => {
    try {
      const res = await orpc.mcp.status();
      setServers(
        res.servers
          .filter((s) => s.status === "connected")
          .map((s) => ({
            key: `${s.pluginName}/${s.serverName}`,
            label: s.source === "user" ? s.serverName : `${s.pluginName}/${s.serverName}`,
            toolCount: s.toolCount,
          })),
      );
    } catch {
      setServers([]);
    }
  }, []);

  useEffect(() => {
    void loadServers();
  }, [loadServers]);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  if (servers.length === 0) return null;

  const allKeys = servers.map((s) => s.key);
  const activeSet = new Set(
    value === undefined ? allKeys : value.filter((k) => allKeys.includes(k)),
  );
  const activeCount = activeSet.size;
  const isFiltered = activeCount < servers.length;

  const toggleServer = (key: string) => {
    const next = new Set(activeSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    if (next.size === servers.length) onChange(undefined);
    else onChange([...next]);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-label="选择当前会话启用的 MCP 服务"
        title="当前会话 MCP 服务"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadServers();
        }}
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-caption transition-colors md:h-7 cursor-pointer disabled:opacity-45",
          open || isFiltered
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <McpLogo className="h-3.5 w-3.5 shrink-0" />
        <span className="tabular-nums">
          {isFiltered ? `${activeCount}/${servers.length}` : "MCP"}
        </span>
      </button>

      {open && (
        <div className="coco-glass-popover absolute bottom-10 left-0 z-40 w-56 overflow-hidden rounded-xl p-1.5 text-footnote">
          <div className="flex items-center justify-between px-2 py-1 text-caption text-muted-foreground">
            <span>当前会话 MCP</span>
            <button
              type="button"
              onClick={() => onChange(isFiltered ? undefined : [])}
              className="hover:text-foreground cursor-pointer"
            >
              {isFiltered ? "全选" : "清空"}
            </button>
          </div>
          <div className="mt-0.5 space-y-0.5">
            {servers.map((server) => {
              const checked = activeSet.has(server.key);
              return (
                <button
                  key={server.key}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => toggleServer(server.key)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
                        checked
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-transparent",
                      )}
                      aria-hidden="true"
                    >
                      {checked && <Check className="h-2.5 w-2.5" />}
                    </span>
                    <span className="truncate font-mono text-caption text-foreground/90">
                      {server.label}
                    </span>
                  </div>
                  <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                    {server.toolCount}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
