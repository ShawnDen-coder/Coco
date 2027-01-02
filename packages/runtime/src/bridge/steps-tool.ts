import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { type PlanStep, PlanStepSchema } from "../types/primitives.js";

export const UPDATE_STEPS = "update_steps";

const UpdateStepsInputSchema = z.object({
  steps: z.array(PlanStepSchema).min(1).max(24),
});

function summarizeSteps(steps: readonly PlanStep[]): string {
  const done = steps.filter((s) => s.status === "done").length;
  const inProgress = steps.filter((s) => s.status === "in_progress").length;
  const failed = steps.filter((s) => s.status === "failed").length;
  const parts = [`${done}/${steps.length} done`];
  if (inProgress > 0) parts.push(`${inProgress} in progress`);
  if (failed > 0) parts.push(`${failed} failed`);
  return `Updated plan (${parts.join(", ")}).`;
}

export function updateStepsTool(): ToolDefinition {
  return {
    name: UPDATE_STEPS,
    label: "Update plan steps",
    description:
      "Show and update a concise checklist of steps for multi-step tasks (3+ distinct steps). Always send the full ordered list whenever starting or changing status.",
    parameters: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 24,
          items: {
            type: "object",
            properties: {
              title: {
                type: "string",
                minLength: 1,
                maxLength: 200,
                description: "Short imperative step title (2-8 words).",
              },
              status: {
                type: "string",
                enum: ["pending", "in_progress", "done", "skipped", "failed"],
              },
            },
            required: ["title", "status"],
            additionalProperties: false,
          },
        },
      },
      required: ["steps"],
      additionalProperties: false,
    } as ToolDefinition["parameters"],
    async execute(_toolCallId, params) {
      const parsed = UpdateStepsInputSchema.safeParse(params);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text" as const,
              text: "Invalid update_steps input: provide a non-empty steps array (max 24) with title and status.",
            },
          ],
          details: { outcome: "rejected" as const },
        };
      }
      const { steps } = parsed.data;
      return {
        content: [{ type: "text" as const, text: summarizeSteps(steps) }],
        details: { outcome: "confirmed" as const, steps },
      };
    },
  };
}
