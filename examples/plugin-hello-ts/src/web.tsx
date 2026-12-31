import type {
  RendererPluginBuilder,
  RendererPluginFacet,
  TypedRendererPluginHost,
} from "@coco/plugin-sdk/renderer";
import { type Greeting, type GreetingInput, greet, identity } from "./contract.js";

export const webFacet: RendererPluginFacet<
  RendererPluginBuilder,
  TypedRendererPluginHost<
    typeof import("react"),
    { [greet]: { input: GreetingInput; output: Greeting } }
  >
> = {
  ...identity,
  declare(builder, { React, invokeOperation }) {
    builder.appView({ id: "hello", title: "Typed Hello" }, function GreetingView() {
      const [message, setMessage] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      async function sayHello() {
        setBusy(true);
        try {
          const result = await invokeOperation(greet, { name: "Coco" });
          setMessage(result.data?.message ?? result.errorMessage ?? "No greeting returned");
        } catch {
          setMessage("Greeting unavailable. Try again.");
        } finally {
          setBusy(false);
        }
      }
      return (
        <div className="p-4">
          <button type="button" disabled={busy} onClick={() => void sayHello()}>
            Say hello
          </button>
          <p role="status">{message}</p>
        </div>
      );
    });
  },
};
export default webFacet;
