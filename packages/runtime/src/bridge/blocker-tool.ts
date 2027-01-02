import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

export const REPORT_BLOCKER = "report_blocker";

const ReportBlockerInputSchema = z.object({
  summary: z.string().trim().min(1).max(300),
});

export function reportBlockerTool(onReport: (summary: string) => void): ToolDefinition {
  return {
    name: REPORT_BLOCKER,
    label: "Report blocker",
    description:
      "Flag the current session as blocked / needing user action (e.g. missing credentials/tokens, API rate limits, permission errors, or unavailable external data), even if shell commands exited 0. Call before replying with the explanation and next steps.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          minLength: 1,
          maxLength: 300,
          description:
            "Short one-line summary in the user's language stating what blocked the task and what the user needs to do.",
        },
      },
      required: ["summary"],
      additionalProperties: false,
    } as ToolDefinition["parameters"],
    async execute(_toolCallId, params) {
      const parsed = ReportBlockerInputSchema.safeParse(params);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text" as const,
              text: "Invalid report_blocker input: provide a non-empty summary (max 300 chars).",
            },
          ],
          details: { outcome: "rejected" as const },
        };
      }
      onReport(parsed.data.summary);
      return {
        content: [{ type: "text" as const, text: `Flagged blocker: ${parsed.data.summary}` }],
        details: { outcome: "confirmed" as const },
      };
    },
  };
}
