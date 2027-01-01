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
  return resources.get(access, input.workspaceRef);
}

// Host UI commands only. No raw connector invocation, model tool or callback crosses this boundary.
export const resourceRouter = {
  list: base
    .input(session)
    .handler(({ context, input }) => scope(context, input).resources.catalog.list()),
  query: base
    .input(session.extend({ operationId: ref, params: values }))
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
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
    .handler(({ context, input }) => {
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
    .input(session.extend({ dataRef: ref, pageRef: ref }))
    .handler(({ context, input }) => {
      const { access, resources } = scope(context, input);
      return resources.open(access, input.dataRef, input.pageRef);
    }),
  read: operator.input(workspace).handler(({ context, input }) => resolve(context, input).read()),
  detail: operator.input(workspace.extend({ rowRef: ref })).handler(async ({ context, input }) => {
    const work = resolve(context, input);
    const row = work.row(input.rowRef);
    const remote = await work.catalog.detail(work.page, row);
    work.check();
    return { remote, values: work.values(row), revision: work.version(row) };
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
    .handler(({ context, input }) =>
      resolve(context, input).edit(
        input.rowRef,
        input.actionKey,
        input.input,
        input.expectedRevision,
      ),
    ),
  undo: operator
    .input(workspace.extend({ expectedRevision: version }))
    .handler(({ context, input }) =>
      resolve(context, input).history("undo", input.expectedRevision),
    ),
  redo: operator
    .input(workspace.extend({ expectedRevision: version }))
    .handler(({ context, input }) =>
      resolve(context, input).history("redo", input.expectedRevision),
    ),
  requestProposal: operator
    .input(
      workspace.extend({
        rowRefs: selection,
        fields: z.array(resourceKey).min(1).max(64),
        instruction: z.string().trim().min(1).max(4096),
      }),
    )
    .handler(({ context, input }) =>
      resolve(context, input).requestProposal(input.rowRefs, input.fields, input.instruction),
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
    .handler(({ context, input }) =>
      resolve(context, input).receive(input.proposalId, input.proposalRevision, input.items),
    ),
  review: operator
    .input(proposal)
    .handler(({ context, input }) =>
      resolve(context, input).review(input.proposalId, input.proposalRevision),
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
    .handler(({ context, input }) =>
      resolve(context, input).accept(input.proposalId, input.proposalRevision, input.items),
    ),
  dismiss: operator
    .input(proposal)
    .handler(({ context, input }) =>
      resolve(context, input).dismiss(input.proposalId, input.proposalRevision),
    ),
  handoff: operator
    .input(workspace.extend({ viewId: resourceKey, rowRefs: selection }))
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
