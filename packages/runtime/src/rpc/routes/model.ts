import { z } from "zod";
import {
  ActiveModelSchema,
  ProbeGatewayInputSchema,
  SaveGatewayInputSchema,
  SelectModelInputSchema,
  SetApiKeyInputSchema,
} from "../types.js";
import { admin, base, operator } from "./shared.js";

export const modelRouter = {
  list: base.handler(({ context }) => context.bridge.listModels()),
  usage: base
    .input(z.object({ sessionId: z.string().min(1) }))
    .handler(({ input, context }) =>
      context.bridge.getModelUsage(input.sessionId, context.principal),
    ),
  getTitleModel: base.handler(({ context }) => context.bridge.getTitleModel()),
  setTitleModel: operator
    .input(
      z.union([
        z.object({ model: ActiveModelSchema, confirmSendingFirstMessage: z.literal(true) }),
        z.null(),
      ]),
    )
    .handler(({ context, input }) => context.bridge.setTitleModel(input?.model ?? null)),
  getDefault: base.handler(({ context }) => context.bridge.getDefaultModel()),
  setDefault: operator
    .input(ActiveModelSchema.nullable())
    .handler(({ input, context }) => context.bridge.setDefaultModel(input)),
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
  catalog: base.handler(({ context }) => context.providers.catalog()),
  presets: base.handler(({ context }) => context.providers.presets()),
  probeGateway: admin
    .input(ProbeGatewayInputSchema)
    .handler(({ input, context }) => context.providers.probeGateway(input)),
  saveGateway: admin.input(SaveGatewayInputSchema).handler(async ({ input, context }) => {
    const res = await context.providers.saveGateway(input);
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "provider.saveGateway",
      targetUri: `coco:provider:gateway:${input.presetId}`,
      outcome: "ok",
      detail: { protocol: input.protocol },
    });
    return res;
  }),
  loginChatGPT: admin
    .input(z.object({ attemptId: z.uuid(), accountId: z.uuid().optional() }))
    .handler(({ context, input }) =>
      context.providers.loginChatGPT(input.attemptId, input.accountId),
    ),
  loginOpenRouter: admin
    .input(z.object({ attemptId: z.uuid() }))
    .handler(({ context, input }) => context.providers.loginOpenRouter(input.attemptId)),
  cancelLogin: admin
    .input(z.object({ attemptId: z.uuid() }))
    .handler(({ context, input }) => context.providers.cancelLogin(input.attemptId)),
  list: base.handler(({ context }) => context.providers.list()),
  refresh: admin
    .input(z.object({ providerId: z.string().min(1) }))
    .handler(({ input, context }) => context.providers.refresh(input.providerId)),
  setApiKey: admin.input(SetApiKeyInputSchema).handler(async ({ input, context }) => {
    const res = await context.providers.setApiKey(input.providerId, input.apiKey, input.verify);
    context.audit?.record({
      actorId: context.principal.actorId,
      action: "provider.setApiKey",
      targetUri: `coco:provider:${input.providerId}`,
      outcome: "ok",
    });
    return res;
  }),
  logout: admin
    .input(z.object({ providerId: z.string().min(1) }))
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
