import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { config } from './config'
import { parseRoster, rosterChanges, type Person } from './csv'
import { isActive, runWorkflow, type GitHub, type WorkflowRun } from './github'
import { disconnect, signedInEmail } from './session'
import { fmtWhen } from './time'

export function Home({ gh }: { gh: GitHub }) {
  const email = signedInEmail()
  const logOut = () => {
    if (confirm('Log out on this computer? You can sign in again any time.')) { disconnect(); location.reload() }
  }
  return (
    <>
      <header className="topbar">
        <span className="topbar__title">Rice Chemistry Stockroom · Issues</span>
        <span className="topbar__user">
          {email ?? 'Signed in with a GitHub key'}
          <button className="topbar__btn" onClick={logOut}>Log out</button>
        </span>
      </header>
      <main className="page">
        <p className="page__note">
          Scanning forms and posting issues still happen in the desktop app for now. They'll move here next.
        </p>
        <Roster gh={gh} />
      </main>
    </>
  )
}

type Job =
  | { state: 'idle' }
  | { state: 'working'; run?: WorkflowRun }
  | { state: 'done'; message: string }
  | { state: 'error'; message: string; url?: string }

function Roster({ gh }: { gh: GitHub }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [lastRefresh, setLastRefresh] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  const [job, setJob] = useState<Job>({ state: 'idle' })
  const peopleRef = useRef<Person[]>([])
  const wf = config.workflows.roster

  const load = useCallback(async () => {
    const [text, runs] = await Promise.all([gh.fileText('data/roster.csv'), gh.runs(wf, 20)])
    const list = text ? parseRoster(text) : []
    peopleRef.current = list
    setPeople(list)
    setLastRefresh(runs.find(r => r.conclusion === 'success')?.updated_at ?? null)
    return runs
  }, [gh, wf])

  const follow = useCallback(async () => {
    const before = peopleRef.current
    setJob({ state: 'working' })
    try {
      const run = await runWorkflow(gh, wf, r => setJob({ state: 'working', run: r }))
      if (run.conclusion !== 'success') {
        setJob({ state: 'error', url: run.html_url, message: isActive(run)
          ? 'The refresh is taking much longer than usual. Check back later.'
          : "The refresh didn't finish, so the roster wasn't changed." })
        return
      }
      await load()
      const c = rosterChanges(before, peopleRef.current)
      const parts = [
        c.added && `${c.added} added`, c.removed && `${c.removed} removed`,
        c.fundChanged && `${c.fundChanged} fund ${c.fundChanged === 1 ? 'change' : 'changes'}`,
      ].filter(Boolean)
      setJob({ state: 'done', message: parts.length ? `Roster refreshed: ${parts.join(', ')}.` : 'Roster refreshed. Nothing changed.' })
    } catch (e) {
      setJob({ state: 'error', message: (e as Error).message })
    }
  }, [gh, wf, load])

  // Load the roster; if someone already started a refresh, follow it.
  useEffect(() => {
    let live = true
    load()
      .then(runs => { if (live && runs.some(isActive)) follow() })
      .catch(e => { if (live) setLoadError((e as Error).message) })
    return () => { live = false }
  }, [load, follow])

  const working = job.state === 'working'
  const withFund = people?.filter(p => p.fund).length ?? 0

  return (
    <>
      <section className="card panel">
        <div className="panel__head">
          <div>
            <h2 className="h2">Roster</h2>
            <p className="muted">
              {people === null ? 'Loading…'
                : people.length === 0 ? 'No roster yet. Refresh it to pull everyone from Llumin.'
                : `${people.length} people, ${withFund} with a fund.`}
              {lastRefresh && ` Last refreshed ${fmtWhen(lastRefresh)}.`}
            </p>
          </div>
          <button className="btn btn--primary" onClick={follow} disabled={working || people === null}>
            {working ? 'Refreshing…' : 'Refresh roster'}
          </button>
        </div>
        {working && (
          <p className="status">
            {job.run?.status === 'in_progress'
              ? 'Pulling everyone and their funds from Llumin. This takes about 2 minutes; you can leave this page open.'
              : 'Starting the refresh…'}
          </p>
        )}
        {job.state === 'done' && <p className="status status--ok">{job.message}</p>}
        {job.state === 'error' && (
          <p className="status status--error">
            {job.message} {job.url && <a href={job.url} target="_blank" rel="noreferrer">Details on GitHub</a>}
          </p>
        )}
        {loadError && <p className="status status--error">Couldn't load the roster: {loadError}</p>}
      </section>
      {people && people.length > 0 && <RosterTable people={people} />}
    </>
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
    <section className="card panel">
      <label className="field">
        Find someone
        <input className="input" value={q} onChange={e => setQ(e.target.value)}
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
                  <td>{p.email}</td>
                  <td>{p.building}</td>
                  <td className={p.fund ? 'mono' : 'muted'}>{p.fund || 'No fund'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
