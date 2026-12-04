import { useState } from 'react'
import { checkFor, isNetId, LOCATIONS, withEdit, type Preview, type PreviewRow, type Row } from './data'
import { fmtWhen } from './time'
import { JobStatus, type Job } from './useJob'

const RESULT: Record<PreviewRow['bucket'], string> = {
  post: 'Will post', no_account: 'No account', no_fund: 'No fund', review: 'Needs review',
}

export function Waiting(p: {
  rows: Row[]; preview: Preview | null; busy: boolean; job: Job; mode: 'check' | 'post'
  issuedBy: string; setIssuedBy: (v: string) => void; canEditIssuedBy: boolean
  onCheck: () => void; onPost: () => void
  onEdit: (id: string, change: (r: Row) => Row) => Promise<void>; onSkip: (id: string) => Promise<void>
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const checks = p.rows.map(r => checkFor(p.preview, r))
  const allChecked = p.rows.length > 0 && checks.every(Boolean)
  const willPost = checks.filter(c => c?.bucket === 'post').length
  const other = p.rows.length - willPost
  const validIssuer = isNetId(p.issuedBy)

  function post() {
    const msg = willPost === 0
      ? `None of these can be posted. Move all ${other} to "Needs attention"?`
      : `Post ${willPost} ${willPost === 1 ? 'issue' : 'issues'} to Llumin, recorded as issued by ${p.issuedBy.toUpperCase()}?`
        + (other ? `\n\nThe other ${other} will move to "Needs attention".` : '')
        + '\n\nPosted issues can only be undone in Llumin.'
    if (confirm(msg)) p.onPost()
  }

  return (
    <section className="card panel">
      <div className="panel__head">
        <div>
          <h2 className="h2">2. Check and post</h2>
          <p className="muted">
            {p.rows.length === 0 ? 'Nothing waiting. Scanned forms show up here.'
              : `${p.rows.length} ${p.rows.length === 1 ? 'form' : 'forms'} waiting. Fix anything misread, then Check.`
                + (allChecked ? ` Checked ${fmtWhen(p.preview!.checkedAt)}: ${willPost} will post${other ? `, ${other} won't` : ''}.` : '')}
          </p>
        </div>
        {p.rows.length > 0 && (
          <div className="actions">
            <button className="btn" onClick={p.onCheck} disabled={p.busy || editing !== null}>
              {p.busy && p.mode === 'check' ? 'Checking…' : 'Check'}
            </button>
            <button className="btn btn--primary" onClick={post}
              disabled={p.busy || editing !== null || !allChecked || !validIssuer || p.rows.length === 0}
              title={!allChecked ? 'Check first' : !validIssuer ? 'Enter your NetID' : ''}>
              {p.busy && p.mode === 'post' ? 'Posting…' : allChecked && willPost === 0 ? 'Move to Needs attention' : `Post ${willPost || ''}`.trim()}
            </button>
          </div>
        )}
      </div>
      {p.rows.length > 0 && (
        <p className="muted issuer">
          Posting as{' '}
          {p.canEditIssuedBy
            ? <input className="input input--sm mono" value={p.issuedBy} placeholder="Your NetID" aria-label="Your NetID"
                onChange={e => p.setIssuedBy(e.target.value.trim().toUpperCase())} />
            : <strong className="mono">{p.issuedBy}</strong>}
          {p.issuedBy && !validIssuer && <span className="field__error"> Not a NetID.</span>}
        </p>
      )}
      <JobStatus job={p.job} working={p.mode === 'post'
        ? 'Posting to Llumin. Each issue is saved as soon as Llumin accepts it.'
        : 'Checking each form against the roster…'} />
      {p.rows.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>NetID</th><th>Location</th><th>Dry ice (lb)</th><th>LN2 (L)</th><th>Check</th><th /></tr></thead>
            <tbody>
              {p.rows.map((r, i) => editing === r.RowID
                ? <EditRow key={r.RowID} row={r} onCancel={() => setEditing(null)}
                    onSave={async edit => { await p.onEdit(r.RowID, row => withEdit(row, edit)); setEditing(null) }} />
                : (
                  <tr key={r.RowID}>
                    <td>{r.Name || <span className="muted">(no name)</span>}</td>
                    <td className="mono">{r.NetID}</td>
                    <td className="nowrap">{r.Location}</td>
                    <td>{r.DryIceQty}</td>
                    <td>{r.LN2Qty}</td>
                    <td><CheckResult c={checks[i]} /></td>
                    <td className="row-actions">
                      <button className="link-btn" disabled={p.busy} onClick={() => setEditing(r.RowID)}>Edit</button>
                      <button className="link-btn link-btn--muted" disabled={p.busy}
                        onClick={() => confirm(`Skip ${r.Name || 'this form'}? It won't be posted. You can send it back from "Set aside" below.`) && p.onSkip(r.RowID)}>Skip</button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function CheckResult({ c }: { c: PreviewRow | null }) {
  if (!c) return <span className="muted">Not checked</span>
  if (c.bucket === 'post') return <span>Will post <span className="muted mono small">{c.fund}</span></span>
  return <span><strong className="small">{RESULT[c.bucket]}</strong><br /><span className="muted small">{c.reason}</span></span>
}

function EditRow({ row, onSave, onCancel }: { row: Row; onSave: (e: Partial<Row>) => Promise<void>; onCancel: () => void }) {
  const [e, setE] = useState({ Name: row.Name, NetID: row.NetID, Location: row.Location, DryIceQty: row.DryIceQty, LN2Qty: row.LN2Qty })
  const [saving, setSaving] = useState(false)
  const set = (k: keyof typeof e) => (ev: { target: { value: string } }) => setE({ ...e, [k]: ev.target.value })
  const qtyOk = (v: string) => v === '' || /^\d+(\.\d+)?$/.test(v.trim())
  const ok = qtyOk(e.DryIceQty) && qtyOk(e.LN2Qty)
  return (
    <tr className="editing">
      <td><input className="input input--sm" value={e.Name} onChange={set('Name')} aria-label="Name" /></td>
      <td><input className="input input--sm mono" value={e.NetID} onChange={set('NetID')} aria-label="NetID" /></td>
      <td>
        <select className="input input--sm" value={e.Location} onChange={set('Location')} aria-label="Location">
          {!LOCATIONS.includes(e.Location) && <option value={e.Location}>{e.Location || '(none)'}</option>}
          {LOCATIONS.map(l => <option key={l}>{l}</option>)}
        </select>
      </td>
      <td><input className="input input--sm" value={e.DryIceQty} onChange={set('DryIceQty')} inputMode="decimal" aria-label="Dry ice pounds" /></td>
      <td><input className="input input--sm" value={e.LN2Qty} onChange={set('LN2Qty')} inputMode="decimal" aria-label="LN2 liters" /></td>
      <td colSpan={2} className="row-actions">
        <button className="btn btn--sm btn--primary" disabled={saving || !ok} onClick={async () => {
          setSaving(true)
          const up = (v: string) => (v.trim() ? String(Math.ceil(Number(v))) : '')
          await onSave({ ...e, Name: e.Name.trim(), NetID: e.NetID.trim().toUpperCase(), DryIceQty: up(e.DryIceQty), LN2Qty: up(e.LN2Qty) })
          setSaving(false)
        }}>{saving ? 'Saving…' : 'Save'}</button>
        <button className="link-btn link-btn--muted" disabled={saving} onClick={onCancel}>Cancel</button>
      </td>
    </tr>
  )
}
