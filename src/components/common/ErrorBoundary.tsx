import { Component, type ErrorInfo, type ReactNode } from 'react';
import { MessageScreen } from './MessageScreen';

interface State {
  error: Error | null;
}

/** Last resort for rendering errors, so a bug never leaves a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('Rendering failed', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <MessageScreen
        title="Something went wrong"
        action={{ label: 'Reload Kanso', onClick: () => window.location.reload() }}
        detail={this.state.error.message}
      >
        Reloading usually fixes this. Everything already saved is kept.
      </MessageScreen>
    );
  }
}
