import { useCallback, useState } from "react";
import { getErrorMessage } from "@/lib/errors";

/**
 * Shared loading, busy-row, and error state wrapper for RPC-backed management panels.
 */
export function useAsyncPanel() {
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runLoad = useCallback(async (fn: () => Promise<void>, fallbackMessage: string) => {
    setLoading(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(getErrorMessage(err, fallbackMessage));
    } finally {
      setLoading(false);
    }
  }, []);

  const runMutation = useCallback(
    async (id: string, fn: () => Promise<void>, fallbackMessage: string) => {
      setBusyId(id);
      setError(null);
      try {
        await fn();
      } catch (err) {
        setError(getErrorMessage(err, fallbackMessage));
      } finally {
        setBusyId(null);
      }
    },
    [],
  );

  return { loading, busyId, error, setError, runLoad, runMutation };
}
