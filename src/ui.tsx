import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PreviewRow } from './data'

type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'gray'

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge badge--${tone}`}><span className={`dot dot--${tone}`} />{children}</span>
}

const STATUS_TONE: Record<string, Tone> = {
  'Posted': 'ok', 'No Account': 'bad', 'No Fund': 'warn', 'Needs Review': 'warn', 'Skipped': 'gray', 'Duplicate': 'gray',
}
export function StatusBadge({ status }: { status: string }) {
  if (!status) return <Badge tone="gray">Pending</Badge>
  return <Badge tone={STATUS_TONE[status] ?? 'gray'}>{status}</Badge>
}

const CHECK: Record<PreviewRow['bucket'], [Tone, string]> = {
  post: ['info', 'Will post'], no_account: ['bad', 'No account'], no_fund: ['warn', 'No fund'], review: ['warn', 'Needs review'],
}
export function CheckBadge({ c }: { c: PreviewRow | null }) {
  if (!c) return <span className="faint">Not checked</span>
  const [tone, label] = CHECK[c.bucket]
  return (
    <>
      <Badge tone={tone}>{label}</Badge>
      <span className="sub">{c.bucket === 'post' ? <>Fund <span className="mono">{c.fund}</span></> : c.reason}</span>
    </>
  )
}

export interface Confirm { title: string; body: ReactNode; confirm: string; danger?: boolean }

/** An in-page confirmation dialog. `ask` resolves true if confirmed. */
export function useConfirm(): [ReactNode, (c: Confirm) => Promise<boolean>] {
  const [open, setOpen] = useState<(Confirm & { resolve: (v: boolean) => void }) | null>(null)
  const ask = useCallback((c: Confirm) => new Promise<boolean>(resolve => setOpen({ ...c, resolve })), [])
  const close = (v: boolean) => { open?.resolve(v); setOpen(null) }
  const ok = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    ok.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false) }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  const node = open && (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close(false) }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">{open.title}</h2>
        <div>{open.body}</div>
        <div className="dialog__actions">
          <button className="btn" onClick={() => close(false)}>Cancel</button>
          <button ref={ok} className={`btn ${open.danger ? 'btn--danger' : 'btn--primary'}`} onClick={() => close(true)}>{open.confirm}</button>
        </div>
      </div>
    </div>
  )
  return [node, ask]
}

export function Switch({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="switch__track" />
      {children}
    </label>
  )
}

export const UploadIcon = () => (
  <svg className="drop__icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </svg>
)
export const InboxIcon = () => (
  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </svg>
)
export const CheckIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
)
