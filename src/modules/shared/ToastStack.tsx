import { CheckCircle2, AlertCircle, X } from 'lucide-react'

/** `title` replaces the type as the heading; `ms` is how long it stays */
export type Toast = { id: number; type: 'error' | 'success' | 'info'; message: string; title?: string; ms: number }

type Props = {
  toasts: Toast[]
  onDismiss: (id: number) => void
}

export function ToastStack({ toasts, onDismiss }: Props) {
  if (toasts.length === 0) return null
  return (
    <div className="toast-stack">
      {toasts.map(t => (
        <div key={t.id} className={`toast-item ${t.type}`}>
          <div className="toast-icon-wrap">
            {t.type === 'success' ? <CheckCircle2 size={14}/> : <AlertCircle size={14}/>}
          </div>
          <div className="toast-body">
            <div className="toast-title">{t.title ?? t.type}</div>
            <span className="toast-message">{t.message}</span>
          </div>
          <button className="toast-close" onClick={() => onDismiss(t.id)} aria-label="Dismiss"><X size={13}/></button>
          <div className="toast-progress" style={{ animationDuration: `${t.ms}ms` }} />
        </div>
      ))}
    </div>
  )
}
