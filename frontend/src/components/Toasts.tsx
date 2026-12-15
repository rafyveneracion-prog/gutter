import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

export interface Toast {
  id: number
  text: string
  error?: boolean
  progress?: number // 0..1 shows a meter
}

interface Ctx {
  /** Show or update a toast; returns its id. Toasts without progress auto-hide. */
  show: (t: Omit<Toast, 'id'> & { id?: number }, ms?: number) => number
  hide: (id: number) => void
}

const ToastContext = createContext<Ctx>({ show: () => 0, hide: () => {} })

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const hide = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), [])

  const show = useCallback<Ctx['show']>(
    (t, ms = 4000) => {
      const id = t.id ?? nextId.current++
      setToasts((ts) => {
        const rest = ts.filter((x) => x.id !== id)
        return [...rest, { ...t, id }]
      })
      if (t.progress === undefined) window.setTimeout(() => hide(id), t.error ? ms * 2 : ms)
      return id
    },
    [hide],
  )

  const value = useMemo(() => ({ show, hide }), [show, hide])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.error ? ' error' : ''}`} onClick={() => hide(t.id)}>
            {t.text}
            {t.progress !== undefined && (
              <div className="meter">
                <span style={{ width: `${Math.round(t.progress * 100)}%` }} />
              </div>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)
