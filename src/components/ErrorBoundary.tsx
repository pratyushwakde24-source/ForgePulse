import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('[ForgePulse ErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full min-h-[180px] flex-col items-center justify-center rounded-xl border border-rose-500/30 bg-[#140D12] p-6 text-center">
          <AlertTriangle className="h-6 w-6 text-rose-400 mb-2" />
          <div className="text-[13px] font-semibold text-rose-100">
            {this.props.label ? `${this.props.label} encountered an error` : 'Panel render error'}
          </div>
          <p className="mt-1 text-[11.5px] text-slate-400 max-w-md">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="mt-3 flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] px-3 py-1.5 text-[11.5px] font-medium text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retry panel</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
