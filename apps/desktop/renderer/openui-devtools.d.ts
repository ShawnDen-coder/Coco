declare module "@openuidev/devtools-browser" {
  import type { OpenUIDevtoolsProps } from "@openuidev/devtools";

  export function mountOpenUIDevtools(options: {
    React: typeof import("react");
    ReactDOM: typeof import("react-dom");
    ReactDOMClient: typeof import("react-dom/client");
    loadReactLang: () => Promise<typeof import("@openuidev/react-lang")>;
    props?: Omit<OpenUIDevtoolsProps, "version">;
  }): () => void;
}
