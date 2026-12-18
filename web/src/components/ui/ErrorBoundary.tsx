import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "@/lib/errorLog";

interface Props {
  children: ReactNode;
  label?: string;
  compact?: boolean;
  resetKey?: string;
}
interface S {
  err?: Error;
}

export default class ErrorBoundary extends Component<Props, S> {
  state: S = {};
  static getDerivedStateFromError(err: Error): S {
    return { err };
  }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error(`[${this.props.label ?? "ErrorBoundary"}]`, err);
    reportError(
      `Render error${this.props.label ? ` in ${this.props.label}` : ""}: ${err.message}`,
      `${err.stack ?? ""}\n\nComponents:${info.componentStack ?? ""}`,
    );
  }
  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: undefined });
  }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    if (this.props.compact)
      return (
        <div
          className="rounded border border-err/60 bg-err/20 px-2 py-1 font-mono text-xs text-err"
          title={err.stack}
        >
          Could not render this event: {err.message}
        </div>
      );
    return (
      <div className="p-6 text-sm">
        <div className="mb-2 text-err">Something went wrong rendering this tab.</div>
        <pre
          className={
            "mb-3 whitespace-pre-wrap rounded border border-err/60 bg-err/20 p-3 font-mono " +
            "text-xs text-err"
          }
        >
          {err.stack ?? err.message}
        </pre>
        <button className="btn" onClick={() => this.setState({ err: undefined })}>
          Retry
        </button>
      </div>
    );
  }
}
