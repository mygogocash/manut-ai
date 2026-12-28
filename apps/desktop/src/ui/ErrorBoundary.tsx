// What a part of the page shows when drawing it threw, in place of the whole window going blank. React leaves the page empty
// when a render throws and nothing catches it; one bad event field (an agent's, a phone's, a runtime's) could otherwise take
// Needs you and every chat with it. The error is kept, masked, for Settings › Report a problem (src/report/errors.ts), and the
// part can be drawn again once whatever it read has changed. When no custom fallback is given, ErrorBoundary renders the U10
// shared StateCrash recovery surface with masked details and Reopen/report controls.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { maskSecrets } from "@manut/mask-secrets";
import { recordError, type KeptError } from "../report/errors";
import { StateCrash, type StateCrashSurface } from "./states/StateCrash";

interface Props {
  readonly children: ReactNode;
  /** What stands in for the part: the error, and a way to draw the part again. Defaults to StateCrash when omitted. */
  readonly fallback?: (error: Error, retry: () => void) => ReactNode;
  readonly source?: KeptError["source"];
  /** Optional callback run when Retry/Reopen resets the caught error. */
  readonly onReset?: () => void;
  /** Optional callback passed to the default StateCrash fallback to open the team report flow. */
  readonly onReport?: () => void;
  /** When this key changes after a crash, the boundary automatically clears the error and renders children again. */
  readonly resetKey?: string | number;
  /** Surface mode for the default StateCrash fallback ("section" inside panes, "full" for a root crash). */
  readonly surface?: StateCrashSurface;
  readonly testId?: string;
}

interface State {
  readonly error: Error | null;
  readonly seenResetKey?: string | number | undefined;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, seenResetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): State | null {
    if (props.resetKey === state.seenResetKey) return null;
    return { error: null, seenResetKey: props.resetKey };
  }

  override componentDidCatch(error: unknown, _info: ErrorInfo): void {
    recordError(this.props.source ?? "page", error instanceof Error ? error.message || error.name : String(error));
  }

  private readonly retry = (): void => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.retry);
    return (
      <StateCrash
        details={maskSecrets(error.message || error.name)}
        onRetry={this.retry}
        onReport={this.props.onReport}
        surface={this.props.surface ?? "section"}
        testId={this.props.testId ?? "error-boundary-crash"}
      />
    );
  }
}
