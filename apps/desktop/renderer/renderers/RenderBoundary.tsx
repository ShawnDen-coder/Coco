import { Component, type ReactNode } from "react";
// Keep a failed plugin renderer local to its card, not the transcript.
export class RenderBoundary extends Component<
  { children: ReactNode; fallback: (message: string) => ReactNode },
  { message: string | null }
> {
  state: { message: string | null } = { message: null };
  static getDerivedStateFromError(reason: unknown) {
    return { message: reason instanceof Error ? reason.message : "组件无法显示" };
  }
  render() {
    return this.state.message === null
      ? this.props.children
      : this.props.fallback(this.state.message);
  }
}
