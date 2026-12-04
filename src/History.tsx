import { useMemo, useState } from 'react'
import { NEEDS_ATTENTION, SET_ASIDE, type Row } from './data'

type View = 'attention' | 'posted' | 'aside'
const SHOW = 200

export function History({ rows, busy, onRequeue }: { rows: Row[]; busy: boolean; onRequeue: (id: string) => Promise<void> }) {
  const groups = useMemo(() => ({
    attention: rows.filter(r => NEEDS_ATTENTION.includes(r.Status)),
    posted: rows.filter(r => r.Status === 'Posted'),
    aside: rows.filter(r => SET_ASIDE.includes(r.Status)),
  }), [rows])
  const [view, setView] = useState<View>('attention')
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    const g = [...groups[view]].reverse() // newest first
    return s ? g.filter(r => [r.Name, r.NetID, r.IssueID, r.SourcePDF].some(v => v.toLowerCase().includes(s))) : g
  }, [groups, view, q])

  if (!rows.length) return null
  const tabs: [View, string][] = [['attention', 'Needs attention'], ['posted', 'Posted'], ['aside', 'Set aside']]
  return (
    <section className="card panel">
      <h2 className="h2">3. Results</h2>
      <div className="seg" role="tablist">
        {tabs.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'seg__on' : ''} onClick={() => setView(v)}>
            {label} <span className="seg__n">{groups[v].length}</span>
          </button>
        ))}
      </div>
      {view === 'attention' && groups.attention.length > 0 && (
        <p className="muted">These weren't posted. Fix the cause (for example, add the person or their fund in Llumin, then refresh the roster), and send the form back to waiting.</p>
      )}
      <input className="input" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, NetID or issue number" aria-label="Search results" />
      {list.length === 0 ? <p className="muted">{q ? 'No matches.' : 'Nothing here.'}</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Scanned</th><th>Name</th><th>NetID</th><th>Items</th><th>{view === 'posted' ? 'Issue' : 'Why'}</th>{view !== 'posted' && <th />}</tr></thead>
            <tbody>
              {list.slice(0, SHOW).map(r => (
                <tr key={r.RowID}>
                  <td className="nowrap">{r.ScanDate}</td>
                  <td>{r.Name}</td>
                  <td className="mono">{r.NetID}</td>
                  <td className="nowrap">{[r.DryIceQty && `Dry ice ${r.DryIceQty} lb`, r.LN2Qty && `LN2 ${r.LN2Qty} L`].filter(Boolean).join(', ')}</td>
                  <td>{view === 'posted'
                    ? <><span className="mono">{r.IssueID}</span> <span className="muted small">by {r.IssuedBy}, {r.RoutedAt.slice(0, 10)}</span></>
                    : <><strong className="small">{r.Status}</strong><br /><span className="muted small">{r.Notes}</span></>}</td>
                  {view !== 'posted' && (
                    <td className="row-actions">
                      <button className="link-btn" disabled={busy} onClick={() => onRequeue(r.RowID)}>Back to waiting</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > SHOW && <p className="muted">Showing the newest {SHOW}. Search to find older ones.</p>}
    </section>
  )
}
