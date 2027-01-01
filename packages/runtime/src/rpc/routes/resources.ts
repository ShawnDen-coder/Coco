import { isPluginViewId } from "@coco/app-protocol";
import { z } from "zod";
import { resourceKey } from "../../domain/resource-contract.js";
import { base, operator, type RpcContext, requireDep } from "./shared.js";

const ref = z.string().min(1).max(200);
const session = z.strictObject({ sessionId: ref });
const workspace = session.extend({ workspaceRef: ref });
const version = z.int().nonnegative();
const selection = z.array(ref).min(1).max(20);
const proposal = workspace.extend({ proposalId: ref, proposalRevision: version });
const values = z.record(resourceKey, z.unknown());
const action = session.extend({ actionId: ref });

function scope(context: RpcContext, input: { sessionId: string }) {
  const { sessionId } = input;
  context.bridge.assertSessionAccess(sessionId, context.principal);
  return {
    access: { sessionId, actor: context.principal },
    resources: requireDep(context.resources, "Resource runtime"),
  };
}
function resolve(context: RpcContext, input: { sessionId: string; workspaceRef: string }) {
  const { resources, access } = scope(context, input);
  return resources.authorized(access, input.workspaceRef);
}

// Host UI commands only. No raw connector invocation, model tool or callback crosses this boundary.
export const resourceRouter = {
  list: base
    .input(session)
    .handler(({ context, input }) => scope(context, input).resources.registry.list()),
  providers: base
    .input(session.extend({ query: z.string().max(120).default(""), offset: version.default(0) }))
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.catalog.schemas.providers(access, input.query, input.offset);
    }),
  discover: base
    .input(
      session.extend({
        owner: ref.optional(),
        provider: resourceKey.optional(),
        query: z.string().max(120).default(""),
        offset: version.default(0),
        refresh: z.boolean().default(false),
      }),
    )
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.catalog.schemas.discover(
        access,
        input.query,
        input.offset,
        input.refresh,
        input.owner,
        input.provider,
      );
    }),
  describe: base
    .input(
      session.extend({
        typeRef: ref,
        query: z.string().max(120).default(""),
        offset: version.default(0),
        refresh: z.boolean().default(false),
      }),
    )
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.catalog.schemas.describe(
        access,
        input.typeRef,
        input.query,
        input.offset,
        input.refresh,
      );
    }),
  query: base
    .input(
      z.union([
        // Optional never keys keep the generated client exclusive, including non-literal inputs.
        session.extend({
          operationId: ref,
          params: values,
          schemaRef: z.never().optional(),
          fields: z.never().optional(),
          offset: z.never().optional(),
          limit: z.never().optional(),
        }),
        session.extend({
          operationId: z.never().optional(),
          params: z.never().optional(),
          schemaRef: ref,
          fields: z.array(resourceKey).min(1).max(64),
          offset: version.default(0),
          limit: z.int().min(1).max(100).default(20),
        }),
      ]),
    )
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
      if (input.schemaRef !== undefined)
        return resources.catalog.querySchema(
          access,
          input.schemaRef,
          input.fields,
          input.offset,
          input.limit,
        );
      return resources.catalog.query(access, input.operationId, input.params);
    }),
  readPage: base
    .input(
      session.extend({
        dataRef: ref,
        offset: z.int().nonnegative().default(0),
        limit: z.int().min(1).max(20).default(20),
        viewId: ref.default("default"),
      }),
    )
    .handler(async ({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.catalog.readPage(
        access,
        input.dataRef,
        input.offset,
        input.limit,
        input.viewId,
      );
    }),
  open: operator
    .input(session.extend({ dataRef: ref, pageRef: ref, exclusive: z.boolean().optional() }))
    .handler(async ({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.open(access, input.dataRef, input.pageRef, input.exclusive);
    }),
  read: operator.input(workspace).handler(({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.read(access, input.workspaceRef);
  }),
  detail: operator.input(workspace.extend({ rowRef: ref })).handler(async ({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.detail(access, input.workspaceRef, input.rowRef);
  }),
  edit: operator
    .input(
      workspace.extend({
        rowRef: ref,
        actionKey: resourceKey,
        expectedRevision: version,
        input: values,
      }),
    )
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).edit(
        input.rowRef,
        input.actionKey,
        input.input,
        input.expectedRevision,
      ),
    ),
  undo: operator
    .input(workspace.extend({ expectedRevision: version }))
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).history("undo", input.expectedRevision),
    ),
  redo: operator
    .input(workspace.extend({ expectedRevision: version }))
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).history("redo", input.expectedRevision),
    ),
  requestProposal: operator
    .input(
      workspace.extend({
        rowRefs: selection,
        fields: z.array(resourceKey).min(1).max(64),
        instruction: z.string().trim().min(1).max(4096),
      }),
    )
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).requestProposal(
        input.rowRefs,
        input.fields,
        input.instruction,
      ),
    ),
  receiveProposal: operator
    .input(
      proposal.extend({
        items: z
          .array(z.strictObject({ target: ref, actionKey: resourceKey, input: values }))
          .min(1)
          .max(20),
      }),
    )
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).receive(
        input.proposalId,
        input.proposalRevision,
        input.items,
      ),
    ),
  review: operator
    .input(proposal)
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).review(input.proposalId, input.proposalRevision),
    ),
  accept: operator
    .input(
      proposal.extend({
        items: z
          .array(z.strictObject({ itemId: ref, expectedRevision: version }))
          .min(1)
          .max(20),
      }),
    )
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).accept(input.proposalId, input.proposalRevision, input.items),
    ),
  dismiss: operator
    .input(proposal)
    .handler(async ({ context, input }) =>
      (await resolve(context, input)).dismiss(input.proposalId, input.proposalRevision),
    ),
  takeContext: operator
    .input(
      session.extend({ contextRef: ref, owner: ref, viewId: z.custom<string>(isPluginViewId) }),
    )
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.takeContext(access, input.contextRef, input.owner, input.viewId);
    }),
  handoff: operator
    .input(workspace.extend({ viewId: z.custom<string>(isPluginViewId), rowRefs: selection }))
    .handler(({ context, input }) => {
      const { resources, access } = scope(context, input);
      return resources.handoff(access, input.workspaceRef, input.rowRefs, input.viewId);
    }),
  discard: operator.input(workspace).handler(({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.discard(access, input.workspaceRef);
  }),
  preview: operator
    .input(workspace.extend({ rowRef: ref, expectedRevision: version }))
    .handler(({ context, input }) => {
      const { resources, access } = scope(context, input);
      return resources.execution.preview(
        resources.get(access, input.workspaceRef),
        input.rowRef,
        input.expectedRevision,
      );
    }),
  submit: operator.input(session.extend({ previewRef: ref })).handler(({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.execution.submit(access, input.previewRef);
  }),
  resume: operator.input(action.extend({ approvalId: ref })).handler(({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.execution.submit(access, input.actionId, input.approvalId);
  }),
  status: operator.input(action).handler(({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.execution.status(access, input.actionId);
  }),
  refresh: operator.input(action).handler(({ context, input }) => {
    const { resources, access } = scope(context, input);
    return resources.execution.reread(access, input.actionId);
  }),
};
