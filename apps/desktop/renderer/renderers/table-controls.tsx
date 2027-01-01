import { Columns3, Search } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type TableRow = Record<string, unknown>;
export type TableColumn = { key: string; label: string };
export interface TableExplorer {
  label: string;
  toolbar?: ReactNode;
  columns?: ReactNode;
  detail?: { row: TableRow; values: TableRow };
  onInspect?: (row: TableRow | null) => void;
  busy?: boolean;
  cellText?: (row: TableRow, key: string) => string;
}

export function TableControls({
  explore,
  columns,
  hidden,
  setHidden,
  search,
  onSearch,
  matched,
  total,
}: {
  explore: TableExplorer;
  columns: TableColumn[];
  hidden: string[];
  setHidden: (keys: string[]) => void;
  matched: number;
  total: number;
  search: string;
  onSearch: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const count = columns.filter((c) => !hidden.includes(c.key)).length;
  return (
    <>
      <div data-table-toolbar="" className="flex flex-wrap items-center gap-2">
        {explore.toolbar}
        <div className="relative ml-auto min-w-0 flex-[1_1_8rem] max-w-52">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground"
          />
          <Input
            ref={input}
            type="search"
            readOnly={explore.busy}
            aria-label="筛选本页"
            placeholder="筛选本页"
            className="h-8 pl-8 text-footnote"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
          />
        </div>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Columns3 className="size-4" aria-hidden />
          显示列
        </Button>
      </div>
      {search.trim() && (
        <div className="flex flex-wrap items-center gap-2 text-footnote tabular-nums text-muted-foreground">
          <span role="status">
            本页 {total} 条，匹配 {matched} 条
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onSearch("");
              input.current?.focus();
            }}
          >
            清除筛选
          </Button>
        </div>
      )}
      {open &&
        (explore.columns ?? (
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-muted/40 px-3 py-2 text-footnote">
            <legend className="sr-only">显示列</legend>
            {columns.map(({ key, label }) => (
              <label key={key} className="inline-flex min-h-7 items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!hidden.includes(key)}
                  disabled={count === 1 && !hidden.includes(key)}
                  onChange={(e) =>
                    setHidden(e.target.checked ? hidden.filter((k) => k !== key) : [...hidden, key])
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
        ))}
    </>
  );
}
