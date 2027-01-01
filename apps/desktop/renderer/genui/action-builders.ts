import type { CocoUIAction } from "@/renderers/block-types";
import { deriveCardActionId, type OpenUICardContextValue } from "./card-context";

type Card = Pick<
  OpenUICardContextValue,
  | "cardId"
  | "entityUris"
  | "expectedPreimageHash"
  | "closed"
  | "stale"
  | "expired"
  | "isTargetStale"
>;
interface ActionFields {
  actionType: string;
  actionId?: string;
  operationId?: string;
  label: string;
  targetScope?: string;
  isWrite?: boolean;
  entityUri?: string;
  entityUris?: string[];
  expectedPreimageHash?: string;
  params?: Record<string, unknown>;
}
export function cardActionId(cardId: string, fields: ActionFields) {
  return deriveCardActionId({
    cardId,
    explicitId: fields.actionId,
    operationId: fields.operationId,
    actionType: fields.actionType,
    label: fields.label,
  });
}
export function isActionStale(card: Card, fields: ActionFields) {
  return (
    card.stale ||
    Boolean(
      card.isTargetStale?.(
        [...(fields.entityUri ? [fields.entityUri] : []), ...(fields.entityUris ?? [])],
        fields.expectedPreimageHash ?? card.expectedPreimageHash,
      ),
    )
  );
}
export function buildRpcAction(card: Card, fields: ActionFields, dirty: Record<string, unknown>) {
  return {
    layer: "rpc",
    type: "action.runUi",
    actionId: cardActionId(card.cardId, fields),
    cardId: card.cardId,
    operationId: fields.operationId ?? fields.actionType,
    targetScope: fields.targetScope,
    // The form's explicit target is first for read-only verification.
    entityUris: [
      ...new Set([
        ...(fields.entityUri ? [fields.entityUri] : []),
        ...card.entityUris,
        ...(fields.entityUris ?? []),
      ]),
    ],
    expectedPreimageHash: fields.expectedPreimageHash ?? card.expectedPreimageHash,
    label: fields.label,
    isWrite: fields.isWrite !== false,
    cardClosed: card.closed,
    cardStale: isActionStale(card, fields),
    cardExpired: card.expired,
    params: { ...fields.params, ...dirty },
  } satisfies CocoUIAction;
}
export function buildAgentAction(
  cardId: string,
  fields: ActionFields,
  dirty: Record<string, unknown>,
) {
  return {
    layer: "agent",
    id: cardActionId(cardId, fields),
    actionType: fields.actionType,
    label: fields.label,
    params: fields.params,
    formState: Object.keys(dirty).length ? dirty : undefined,
  } satisfies CocoUIAction;
}
