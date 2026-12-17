/**
 * Catches a crash while drawing the screen, reports it to the platform error log and shows a
 * way back instead of a blank page.
 *
 * `inPage`: used around each page inside the app frame — a crash in one module shows a card in
 * the page area while the sidebar and top bar keep working (moving to another page clears it).
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reportError } from '../../services/errorReporter'
import { isStaleChunkError, reloadForNewVersion } from '../../services/staleBuild'

type State = { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode; inPage?: boolean }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State { return { error } }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // A screen from an older build that is no longer on the server: reload to the new version
    if (isStaleChunkError(error) && reloadForNewVersion()) return
    reportError({ kind: 'render', message: error.message, name: error.name, stack: error.stack, component: info.componentStack ?? '' })
  }

  render() {
    if (!this.state.error) return this.props.children
    if (isStaleChunkError(this.state.error)) return (
      <div className={`err-boundary${this.props.inPage ? ' err-boundary--page' : ''}`} role="status">
        <div className="err-boundary-card">
          <h1>A new version is available</h1>
          <p>BOSS was updated while this page was open. Reload to continue — your saved work is safe.</p>
          <div className="err-boundary-actions">
            <button type="button" className="err-btn-primary" onClick={() => window.location.reload()}>Reload now</button>
          </div>
        </div>
      </div>
    )
    if (this.props.inPage) return (
      <div className="err-boundary err-boundary--page" role="alert">
        <div className="err-boundary-card">
          <h1>This page couldn't be shown</h1>
          <p>Something went wrong while drawing this screen. It has been reported to the support team — the rest of the app still works and your saved work is safe.</p>
          <div className="err-boundary-actions">
            <button type="button" className="err-btn-primary" onClick={() => this.setState({ error: null })}>Try again</button>
            <button type="button" className="err-btn" onClick={() => window.location.reload()}>Reload page</button>
          </div>
          <details><summary>Technical details</summary><pre>{this.state.error.message}</pre></details>
        </div>
      </div>
    )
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
