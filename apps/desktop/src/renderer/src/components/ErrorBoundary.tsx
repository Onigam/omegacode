import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** Rendered instead of the children after an error. `reset` clears it and tries again. */
  fallback: (error: Error, reset: () => void) => ReactNode;
  /** Changing this value clears the error (e.g. the thread id for the thread boundary). */
  resetKey?: string | null;
  children: ReactNode;
}

interface State {
  error: Error | null;
  resetKey: string | null | undefined;
}

/** A class because React has no hook for catching render errors. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey === state.resetKey) return null;
    return { error: null, resetKey: props.resetKey };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Local console only; there is no crash reporter and there never will be.
    console.error(error, info.componentStack);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    return error ? this.props.fallback(error, this.reset) : this.props.children;
  }
}
