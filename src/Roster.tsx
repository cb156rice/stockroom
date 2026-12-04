import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { config } from './config'
import { parseRoster, rosterChanges, type Person } from './csv'
import { isActive, type GitHub } from './github'
import { fmtWhen } from './time'
import { JobStatus, useJob } from './useJob'

export function Roster({ gh }: { gh: GitHub }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [lastRefresh, setLastRefresh] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  const [open, setOpen] = useState(false)
  const peopleRef = useRef<Person[]>([])
  const { job, setJob, run, working } = useJob(gh, config.workflows.roster)

  const load = useCallback(async () => {
    const [text, runs] = await Promise.all([gh.fileText('data/roster.csv'), gh.runs(config.workflows.roster, 20)])
    const list = text ? parseRoster(text) : []
    peopleRef.current = list
    setPeople(list)
    setLastRefresh(runs.find(r => r.conclusion === 'success')?.updated_at ?? null)
    return runs
  }, [gh])

  const refresh = useCallback(async (attachOnly = false) => {
    const before = peopleRef.current
    if (!(await run({ attachOnly }))) return
    await load()
    const c = rosterChanges(before, peopleRef.current)
    const parts = [
      c.added && `${c.added} added`, c.removed && `${c.removed} removed`,
      c.fundChanged && `${c.fundChanged} fund ${c.fundChanged === 1 ? 'change' : 'changes'}`,
    ].filter(Boolean)
    setJob({ state: 'done', message: parts.length ? `Roster refreshed: ${parts.join(', ')}.` : 'Roster refreshed. Nothing changed.' })
  }, [run, load, setJob])

  useEffect(() => {
    let live = true
    load()
      .then(runs => { if (live && runs.some(isActive)) refresh(true) })
      .catch(e => { if (live) setLoadError((e as Error).message) })
    return () => { live = false }
  }, [load, refresh])

  const withFund = people?.filter(p => p.fund).length ?? 0
  return (
    <section className="card panel">
      <div className="panel__head">
        <div>
          <h2 className="h2">Roster</h2>
          <p className="muted">
            {people === null ? 'Loading…'
              : people.length === 0 ? 'No roster yet. Refresh it to pull everyone from Llumin.'
              : `${people.length} people, ${withFund} with a fund.`}
            {lastRefresh && ` Last refreshed ${fmtWhen(lastRefresh)}.`}
            {' '}Refresh it before posting if people or funds have changed.
          </p>
        </div>
        <button className="btn" onClick={() => refresh()} disabled={working || people === null}>
          {working ? 'Refreshing…' : 'Refresh roster'}
        </button>
      </div>
      <JobStatus job={job} working="Pulling everyone and their funds from Llumin. This takes about 2 minutes." />
      {loadError && <p className="status status--error">Couldn't load the roster: {loadError}</p>}
      {people && people.length > 0 && (open
        ? <RosterTable people={people} />
        : <button className="link-btn" onClick={() => setOpen(true)}>Look someone up</button>)}
    </section>
  )
}

const SHOW = 100

function RosterTable({ people }: { people: Person[] }) {
  const [q, setQ] = useState('')
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return people
    return people.filter(p => [p.id, p.name, p.email, p.fund].some(v => v.toLowerCase().includes(s)))
  }, [people, q])

  return (
    <>
      <label className="field">
        Find someone
        <input className="input" value={q} onChange={e => setQ(e.target.value)} autoFocus
          placeholder="Name, NetID, email or fund" autoComplete="off" />
      </label>
      <p className="muted">
        {matches.length === people.length ? `Showing ${Math.min(SHOW, people.length)} of ${people.length}. Search to find someone.`
          : matches.length === 0 ? 'No one matches.'
          : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}${matches.length > SHOW ? `, showing the first ${SHOW}` : ''}.`}
      </p>
      {matches.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>NetID</th><th>Name</th><th>Email</th><th>Building</th><th>Fund</th></tr></thead>
            <tbody>
              {matches.slice(0, SHOW).map(p => (
                <tr key={p.id}>
                  <td className="mono">{p.id}</td>
                  <td>{p.name}</td>
                  <td className="nowrap">{p.email}</td>
                  <td className="nowrap">{p.building}</td>
                  <td className={p.fund ? 'mono' : 'muted'}>{p.fund || 'No fund'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
