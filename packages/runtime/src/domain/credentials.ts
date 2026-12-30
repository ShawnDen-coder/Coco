import type { CredentialMode } from "../types/primitives.js";

export interface CredentialRequest {
  system: string;
  scope: string;
  mode: CredentialMode;
}

export interface ResolvedCredential {
  mode: CredentialMode;
  system: string;
  scope: string;
  /** Secret material is kept strictly inside connector executors and never logged or sent to the renderer. */
  value: string;
  metadata?: Record<string, string>;
}

/**
 * Startup-immutable credential port.
 * Generic shell tools (`bash`) never receive values from this port.
 */
export interface CredentialPort {
  isAvailable(mode: CredentialMode): boolean;
  resolve(request: CredentialRequest): Promise<ResolvedCredential | null>;
}

export function createServerSecretCredentialPort(
  secretsBySystem: ReadonlyMap<string, string>,
): CredentialPort {
  return {
    isAvailable: (mode) => mode === "server_secret",
    resolve: async ({ system, scope, mode }) => {
      if (mode !== "server_secret") return null;
      const scoped = secretsBySystem.get(`${system}:${scope}`) ?? secretsBySystem.get(system);
      if (!scoped) return null;
      return { mode, system, scope, value: scoped };
    },
  };
}
