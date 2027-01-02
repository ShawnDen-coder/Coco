import type { RuntimePluginFacet } from "@coco/plugin-sdk/runtime";
import { CREATE_ENTRY, PLUGIN_NAME, PLUGIN_VERSION } from "./contract.js";
import type { Principal } from "./server/auth.js";
import { createShotGridClient } from "./server/auth.js";
import type { RunCli } from "./server/cli.js";
import { defaultRunCli } from "./server/cli.js";
import { createWriteOperations } from "./server/create.js";
import { declareMutations } from "./server/mutations.js";
import { declareQueries } from "./server/queries.js";
import { declareResources } from "./server/resources.js";

export { defaultRunCli };
export function createShotGridServerFacet(
  options: { runCli?: RunCli; env?: NodeJS.ProcessEnv } = {},
): RuntimePluginFacet<Principal> {
  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      builder.openuiComponent?.(CREATE_ENTRY);
      const runCli: RunCli =
        options.runCli ??
        ((args, opts) => defaultRunCli(args, { ...opts, stateDir: builder.stateDir }));
      const client = createShotGridClient(runCli, options.env ?? process.env, builder.connection);
      const declareWrites = createWriteOperations(client);
      client.declareAuth(builder);
      declareQueries(builder, client);
      if (builder.resourceProvider) declareResources(builder, client);
      declareWrites(builder);
      declareMutations(builder, client);
    },
  };
}

export const serverFacet = createShotGridServerFacet();
export default serverFacet;
