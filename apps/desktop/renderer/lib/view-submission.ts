import type { ViewSubmission } from "@coco/plugin-sdk/renderer";
import { orpc } from "./orpc";

// Live turn ids and Pi's history ids can differ. Hash only the immutable answer
// entry, never the user's edits or a preview token. Runtime supplies actor scope.
export function viewSubmission(
  pluginName: string,
  sessionId: string,
  viewId: string,
  source: string,
): ViewSubmission {
  const entry = async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
    const sourceHash = Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    return { sessionId, viewId, sourceHash };
  };
  return {
    async status(operationId) {
      return orpc.plugin.submissionStatus({ pluginName, operationId, entry: await entry() });
    },
    async submit(operationId, input) {
      return orpc.plugin.invokeOperation({ pluginName, operationId, input, entry: await entry() });
    },
  };
}
