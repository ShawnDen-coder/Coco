import type { RiskLevel } from "../types/primitives.js";

// The registry already escalates write-capable and composite operations.
// Each channel can require additional confirmation (e.g. unattended jobs).
export function operationPolicy(risk: RiskLevel) {
  return {
    isReadOnly: risk === "read",
    needsApproval: risk === "prod_write" || risk === "destructive",
  };
}
