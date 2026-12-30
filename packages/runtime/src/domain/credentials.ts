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

export function createLocalKeyringCredentialPort(
  reader: (system: string, scope: string) => Promise<string | null>,
): CredentialPort {
  return {
    isAvailable: (mode) => mode === "local_keyring",
    resolve: async ({ system, scope, mode }) => {
      if (mode !== "local_keyring") return null;
      const value = await reader(system, scope);
      if (!value) return null;
      return { mode, system, scope, value };
    },
  };
}

export function createCompositeCredentialPort(ports: readonly CredentialPort[]): CredentialPort {
  return {
    isAvailable: (mode) => ports.some((port) => port.isAvailable(mode)),
    resolve: async (request) => {
      for (const port of ports) {
        if (!port.isAvailable(request.mode)) continue;
        const resolved = await port.resolve(request);
        if (resolved) return resolved;
      }
      return null;
    },
  };
}
