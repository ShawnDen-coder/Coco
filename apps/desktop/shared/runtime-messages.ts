// Private control plane. Never forwarded to the page or exposed through preload.
export type RuntimeCommand =
  | {
      type: "start";
      dataDir: string;
      catalogDir: string;
      watchPlugins: boolean;
      importFrom?: string;
      apiKey?: string;
      credentials: { providerId: string; key: string; connectionId: string }[];
    }
  | { type: "connect" }
  | { type: "allow-plugin"; dir: string }
  | { type: "allow-export"; dir: string }
  | { type: "asset"; id: number; name: string; checksum: string; path: string }
  | { type: "plugin-credential-result"; id: number; value?: string }
  | { type: "saved"; id: number; ok: boolean }
  | { type: "stop" };
export type RuntimeEvent =
  | { type: "diagnostic"; record: unknown }
  | { type: "ready" }
  | { type: "authorize"; url: string }
  | { type: "plugins-changed"; error?: string }
  | { type: "initializing"; stage: "import" | "configure" | "create" }
  | { type: "failed"; message: string; errorCode?: string }
  | { type: "asset"; id: number; file: string | null }
  | { type: "plugin-credential"; id: number; action: "seal" | "open"; value: string }
  | { type: "save"; id: number; providerId: string; connectionId: string; key: string | null };
