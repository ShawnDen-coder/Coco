import { useCallback, useEffect, useState } from "react";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";

export function InsetDivider() {
  return <div className="mx-4 h-px bg-border/60" aria-hidden="true" />;
}

export function useTabData<T>(initial: T, query: () => Promise<T>, failure: string) {
  const [data, setData] = useState(initial);
  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();
  const load = useCallback(
    () =>
      runLoad(async () => {
        setData(await query());
      }, failure),
    [runLoad, query, failure],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return { data, loading, error, busyId, load, runMutation };
}
export type TabData<T> = ReturnType<typeof useTabData<T>>;
