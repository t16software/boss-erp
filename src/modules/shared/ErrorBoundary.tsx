/**
 * Catches a crash while drawing the screen, reports it to the platform error log and shows a
 * way back instead of a blank page.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reportError } from '../../services/errorReporter'

type State = { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State { return { error } }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError({ kind: 'render', message: error.message, name: error.name, stack: error.stack, component: info.componentStack ?? '' })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="err-boundary" role="alert">
        <div className="err-boundary-card">
          <h1>Something went wrong on this screen</h1>
          <p>The problem has been reported to the support team. Reload the page to continue — your saved work is safe.</p>
          <div className="err-boundary-actions">
            <button type="button" className="err-btn-primary" onClick={() => window.location.reload()}>Reload page</button>
            <button type="button" className="err-btn" onClick={() => { this.setState({ error: null }); window.history.back() }}>Go back</button>
          </div>
          <details><summary>Technical details</summary><pre>{this.state.error.message}</pre></details>
        </div>
      </div>
    )
  }
}
