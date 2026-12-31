export const identity = { name: "example.typed-hello", version: "0.1.0" } as const;
export const greet = `${identity.name}.greet` as const;
export interface GreetingInput {
  name: string;
}
export interface Greeting {
  message: string;
}
