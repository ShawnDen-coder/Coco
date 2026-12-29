import { z } from "zod";
import { SelectModelInputSchema, SetApiKeyInputSchema } from "../types.js";
import { admin, authed, operator } from "./shared.js";

export const modelRouter = {
  list: authed.handler(({ context }) => context.bridge.listModels()),
  select: operator.input(SelectModelInputSchema).handler(async ({ input, context }) => {
    const res = await context.bridge.selectModel(input, context.principal);
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "model.select",
      targetUri: input.sessionId ? `coco:session:${input.sessionId}` : undefined,
      outcome: "ok",
      detail: { provider: res.provider, modelId: res.modelId },
    });
    return res;
  }),
};

export const providerRouter = {
  list: authed.handler(({ context }) => context.providers.list()),
  setApiKey: admin.input(SetApiKeyInputSchema).handler(async ({ input, context }) => {
    const res = await context.providers.setApiKey(input.providerId, input.apiKey);
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "provider.setApiKey",
      targetUri: `coco:provider:${input.providerId}`,
      outcome: "ok",
    });
    return res;
  }),
  logout: admin
    .input(z.object({ providerId: z.literal("deepseek") }))
    .handler(async ({ input, context }) => {
      const res = await context.providers.logout(input.providerId);
      context.audit?.record({
        actorId: context.principal.actorId,
        action: "provider.logout",
        targetUri: `coco:provider:${input.providerId}`,
        outcome: "ok",
      });
      return res;
    }),
};
