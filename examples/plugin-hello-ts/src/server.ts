import type { RuntimePluginFacet } from "@coco/plugin-sdk/runtime";
import { type Greeting, type GreetingInput, greet, identity } from "./contract.js";

export const serverFacet: RuntimePluginFacet = {
  ...identity,
  declare(builder) {
    builder.operation<GreetingInput, Greeting>({
      operationId: greet,
      system: identity.name,
      description: "Greet someone by name",
      declaredRiskLevel: "read",
      hasWrites: false,
      parameterSchema: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
        additionalProperties: false,
      },
      inputSchema: {
        safeParse(value) {
          if (
            !value ||
            typeof value !== "object" ||
            !("name" in value) ||
            typeof value.name !== "string" ||
            !value.name.trim()
          ) {
            return { success: false, error: { message: "Enter a name" } };
          }
          return { success: true, data: { name: value.name.trim() } };
        },
      },
      preview: async () => ({
        targetUris: ["coco:plugin:example.typed-hello/greet"],
        preimageHash: "read",
        affectedRows: 0,
        diffs: [],
      }),
      execute: async ({ name }) => ({ outcome: "confirmed", data: { message: `Hello, ${name}!` } }),
    });
  },
};
export default serverFacet;
