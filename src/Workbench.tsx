// The signed-in page. Left: the four steps, each showing where things stand. Right: Review (forms waiting
// to post), All forms, Roster and Activity. Every action runs as a job on GitHub, shown in a banner while it runs.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { config } from './config'
import { parseRoster, rosterChanges, type Person } from './csv'
import {
  checkFor, EXTRACTIONS, isNetId, isWaiting, LOCATIONS, netIdFromEmail, parseRows, PREVIEW, toCsv, uploadName, withEdit,
  type Preview, type PreviewRow, type Row,
} from './data'
import { encodeBase64Bytes, encodeBase64Text, GitHubError, isActive, runWorkflow, type GitHub } from './github'
import { disconnect, signedInEmail } from './session'
import { fmtWhen } from './time'
import { CheckBadge, CheckIcon, InboxIcon, StatusBadge, Switch, UploadIcon, useConfirm } from './ui'

type View = 'review' | 'forms' | 'roster' | 'activity'
type Filter = 'all' | 'Posted' | 'No Account' | 'No Fund' | 'Needs Review' | 'aside'
type Tone = 'ok' | 'warn' | 'err'
type Line = { id: number; ts: string; text: string; tone?: Tone | 'head' }
type Job = { label: string; phase: 'starting' | 'queued' | 'running' }

const AUTO_SCAN_KEY = 'stockroom:watcher'
const NETID_KEY = 'stockroom:netid'
const OUR_WORKFLOWS = [config.workflows.roster, config.workflows.scan, config.workflows.post]
const STALE_DAYS = 7
const FORMS_SHOWN = 300

const qtyText = (r: Row) => [r.DryIceQty && `Dry ice ${r.DryIceQty} lb`, r.LN2Qty && `LN2 ${r.LN2Qty} L`].filter(Boolean).join(' · ')
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const daysSince = (iso: string) => (Date.now() - Date.parse(iso)) / 86_400_000

export function Workbench({ gh }: { gh: GitHub }) {
  const email = signedInEmail()
  const emailNetId = netIdFromEmail(email)
  const [dialog, ask] = useConfirm()

  // ── data ───────────────────────────────────────────────────────────────
  const [rows, setRows] = useState<Row[] | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [roster, setRoster] = useState<Person[]>([])
  const [rosterAt, setRosterAt] = useState<string | null>(null)
  const rowsRef = useRef<Row[]>([]); rowsRef.current = rows ?? []
  const rosterRef = useRef<Person[]>([]); rosterRef.current = roster

  const loadRows = useCallback(async () => {
    const [f, p] = await Promise.all([gh.file(EXTRACTIONS), gh.fileText(PREVIEW)])
    const list = f ? parseRows(f.text) : []
    const prev = p ? (JSON.parse(p) as Preview) : null
    setRows(list); setPreview(prev)
    return { list, prev }
  }, [gh])
  const loadRoster = useCallback(async () => {
    const [t, runs] = await Promise.all([gh.fileText('data/roster.csv'), gh.runs(config.workflows.roster, 20)])
    const list = t ? parseRoster(t) : []
    setRoster(list)
    setRosterAt(runs.find(r => r.conclusion === 'success')?.updated_at ?? null)
    return list
  }, [gh])
  const loadAll = useCallback(() => Promise.all([loadRows(), loadRoster()]), [loadRows, loadRoster])

  // ── activity log & banner ──────────────────────────────────────────────
  const [lines, setLines] = useState<Line[]>([])
  const nextId = useRef(0)
  const log = useCallback((text: string, tone?: Line['tone']) => {
    const ts = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })
    setLines(l => [...l, { id: nextId.current++, ts, text, tone }])
  }, [])
  const [notice, setNotice] = useState<{ tone: Tone; text: ReactNode } | null>(null)

  // ── jobs, queue, polling ───────────────────────────────────────────────
  const [job, setJob] = useState<Job | null>(null)
  const jobRef = useRef<Job | null>(null)
  const [othersActive, setOthersActive] = useState(false)
  const [queue, setQueue] = useState<string[]>([])
  const [autoScan, setAutoScanState] = useState(() => localStorage.getItem(AUTO_SCAN_KEY) === 'on')
  const busy = job !== null || othersActive
  const wasActive = useRef(false)

  const poll = useCallback(async () => {
    try {
      const [files, runs] = await Promise.all([gh.listDir('incoming'), gh.recentRuns(10)])
      setQueue(files.filter(f => f.toLowerCase().endsWith('.pdf')))
      const active = runs.some(r => isActive(r) && OUR_WORKFLOWS.some(w => r.path?.endsWith(w)))
      if (wasActive.current && !active && !jobRef.current) loadAll().catch(() => {}) // someone else's job finished
      wasActive.current = active
      setOthersActive(active && !jobRef.current)
    } catch { /* next time */ }
  }, [gh, loadAll])

  useEffect(() => {
    loadAll().catch(e => setNotice({ tone: 'err', text: `Couldn't load data from GitHub: ${(e as Error).message}` }))
    poll()
    const t = setInterval(() => { if (document.visibilityState === 'visible') poll() }, 15000)
    return () => clearInterval(t)
  }, [loadAll, poll])

  /** Starts a workflow on GitHub and follows it. Returns true if it succeeded. */
  async function runJob(label: string, workflow: string, inputs?: Record<string, string>): Promise<boolean> {
    setNotice(null)
    log(label, 'head')
    const set = (j: Job | null) => { jobRef.current = j; setJob(j) }
    set({ label, phase: 'starting' })
    try {
      const run = await runWorkflow(gh, workflow, r => {
        set({ label, phase: r.status === 'in_progress' ? 'running' : 'queued' })
      }, { inputs })
      if (run.conclusion === 'success') return true
      log(`Didn't finish (${run.conclusion ?? 'took too long'}). Details: ${run.html_url}`, 'err')
      setNotice({ tone: 'err', text: <>{label} didn't finish. Anything it completed is saved. <a href={run.html_url} target="_blank" rel="noreferrer">Details on GitHub</a></> })
      return false
    } catch (e) {
      log(`Couldn't start: ${(e as Error).message}`, 'err')
      setNotice({ tone: 'err', text: `${label} couldn't start: ${(e as Error).message}` })
      return false
    } finally {
      set(null)
      poll()
    }
  }

  // ── step 1: roster ─────────────────────────────────────────────────────
  async function refreshRoster() {
    const before = rosterRef.current
    if (!(await runJob('Refreshing the roster', config.workflows.roster))) return
    const after = await loadRoster()
    const c = rosterChanges(before, after)
    const parts = [c.added && `${c.added} added`, c.removed && `${c.removed} removed`, c.fundChanged && plural(c.fundChanged, 'fund change')].filter(Boolean)
    const msg = `Roster refreshed: ${after.length} people, ${after.filter(p => p.fund).length} with a fund.` + (before.length ? ` ${parts.length ? parts.join(', ') : 'No changes'} since last time.` : '')
    log(msg, 'ok'); setNotice({ tone: 'ok', text: msg })
  }

  // ── step 2: scan ───────────────────────────────────────────────────────
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  async function scan() {
    const queued = (await gh.listDir('incoming')).filter(n => n.toLowerCase().endsWith('.pdf'))
    if (!queued.length) return
    const beforeIds = new Set(rowsRef.current.map(r => r.RowID))
    const ok = await runJob(`Scanning ${plural(queued.length, 'PDF')}`, config.workflows.scan)
    const { list } = await loadRows()
    const added = list.filter(r => !beforeIds.has(r.RowID))
    const pdfs = new Set(added.map(r => r.SourcePDF))
    for (const pdf of pdfs) {
      const forms = added.filter(r => r.SourcePDF === pdf)
      log(`${pdf}: ${plural(forms.length, 'form')} read`)
      for (const f of forms) log(`   ${f.Name || '(no name)'}  ${f.NetID}  ${f.Location}  ${qtyText(f) || 'no quantity'}`)
    }
    const left = (await gh.listDir('incoming')).filter(n => n.toLowerCase().endsWith('.pdf'))
    const skipped = queued.filter(n => !pdfs.has(n) && !left.includes(n)).length
    if (skipped) log(`${plural(skipped, 'PDF')} skipped: already scanned before.`, 'warn')
    if (left.length) log(`${plural(left.length, 'PDF')} couldn't be read and ${left.length === 1 ? 'is' : 'are'} still in the queue.`, 'err')
    if (ok) {
      const msg = added.length
        ? `Added ${plural(added.length, 'form')} from ${plural(pdfs.size, 'PDF')}. Look them over, then run the dry run.`
        : skipped ? 'No new forms: those PDFs were already scanned.' : 'No forms found.'
      log(msg, added.length ? 'ok' : 'warn')
      setNotice({ tone: added.length ? 'ok' : 'warn', text: msg })
      if (added.length) setView('review')
    }
    poll()
  }

  async function uploadFiles(files: FileList | File[] | null) {
    const all = Array.from(files ?? [])
    const pdfs = all.filter(f => f.name.toLowerCase().endsWith('.pdf'))
    if (fileInput.current) fileInput.current.value = ''
    if (pdfs.length < all.length) setNotice({ tone: 'warn', text: 'Only PDF files can be scanned; the others were left out.' })
    let n = 0
    for (const [i, f] of pdfs.entries()) {
      if (f.size > 25 * 1024 * 1024) { setNotice({ tone: 'err', text: `${f.name} is over 25 MB. Split it and try again.` }); continue }
      setUploading(`Uploading ${pdfs.length > 1 ? `${i + 1} of ${pdfs.length}` : f.name}…`)
      try {
        await gh.putFile(`incoming/${uploadName(f.name)}`, encodeBase64Bytes(new Uint8Array(await f.arrayBuffer())), 'Upload a scan from the page')
        log(`Uploaded ${f.name}`)
        n++
      } catch (e) {
        setNotice({ tone: 'err', text: `Upload of ${f.name} failed: ${(e as Error).message}` })
      }
    }
    setUploading(null)
    await poll()
    if (n && autoScan && !jobRef.current) scan()
  }

  function setAutoScan(on: boolean) {
    setAutoScanState(on)
    try { localStorage.setItem(AUTO_SCAN_KEY, on ? 'on' : 'off') } catch { /* ignore */ }
    if (on && queue.length && !busy) scan()
  }

  // ── step 3 & 4: dry run, post ──────────────────────────────────────────
  const waiting = useMemo(() => (rows ?? []).filter(isWaiting), [rows])
  const checks = useMemo(() => waiting.map(r => checkFor(preview, r)), [waiting, preview])
  const unchecked = checks.filter(c => !c).length
  const willPost = checks.filter(c => c?.bucket === 'post').length
  const wontPost = waiting.length - willPost - unchecked

  const [issuedBy, setIssuedByState] = useState(() => emailNetId || localStorage.getItem(NETID_KEY) || '')
  const setIssuedBy = (v: string) => { setIssuedByState(v); try { localStorage.setItem(NETID_KEY, v) } catch { /* ignore */ } }

  async function dryRun() {
    if (!(await runJob('Dry run', config.workflows.post, { mode: 'check', issued_by: '' }))) return
    const { list, prev } = await loadRows()
    const counts: Record<PreviewRow['bucket'], number> = { post: 0, no_account: 0, no_fund: 0, review: 0 }
    const label: Record<PreviewRow['bucket'], string> = { post: 'Will post', no_account: 'No account', no_fund: 'No fund', review: 'Needs review' }
    for (const r of list.filter(isWaiting)) {
      const c = checkFor(prev, r)
      if (!c) continue
      counts[c.bucket]++
      log(`   ${label[c.bucket]}: ${r.Name || '(no name)'} [${r.NetID}]  ${c.bucket === 'post' ? `fund ${c.fund}` : c.reason}`, c.bucket === 'post' ? undefined : 'warn')
    }
    const other = counts.no_account + counts.no_fund + counts.review
    const why = [counts.no_account && `${counts.no_account} no account`, counts.no_fund && `${counts.no_fund} no fund`, counts.review && `${counts.review} need review`].filter(Boolean).join(', ')
    const msg = `Dry run done: ${counts.post} will post${other ? `, ${other} won't (${why})` : ''}. Nothing was posted.`
    log(msg, 'ok'); setNotice({ tone: other ? 'warn' : 'ok', text: msg }); setView('review')
  }

  async function postIssues() {
    const who = issuedBy.toUpperCase()
    const okGo = willPost === 0
      ? await ask({
          title: 'None of these can be posted',
          confirm: `Move ${plural(wontPost, 'form')}`,
          body: <p>Move the {plural(wontPost, 'form')} to All forms with the reason each wasn't posted? Fix the cause there, then send them back.</p>,
        })
      : await ask({
          title: `Post ${plural(willPost, 'issue')} to Llumin?`,
          danger: true,
          confirm: `Post ${plural(willPost, 'issue')}`,
          body: <>
            <p>They'll be recorded as issued by <strong className="mono">{who}</strong>. Posted issues can only be undone in Llumin.</p>
            {wontPost > 0 && <p className="muted">The other {plural(wontPost, 'form')} will move to All forms with the reason they weren't posted.</p>}
          </>,
        })
    if (!okGo) return
    const ids = new Set(waiting.map(r => r.RowID))
    await runJob(willPost ? `Posting ${plural(willPost, 'issue')}` : 'Moving forms to All forms', config.workflows.post, { mode: 'post', issued_by: who })
    // Each post is saved as Llumin accepts it, so show results even if the job stopped partway.
    const { list } = await loadRows()
    const done = list.filter(r => ids.has(r.RowID))
    for (const r of done) {
      if (r.Status === 'Posted') log(`   Posted ${r.Name} [${r.NetID}] → issue ${r.IssueID}`, 'ok')
      else if (r.Status) log(`   ${r.Status}: ${r.Name} [${r.NetID}]  ${r.Notes}`, 'warn')
    }
    const posted = done.filter(r => r.Status === 'Posted').length
    const problems = done.filter(r => r.Status && r.Status !== 'Posted').length
    const left = done.filter(isWaiting).length
    const msg = (willPost ? `Posted ${plural(posted, 'issue')} as ${who}.` : 'Moved to All forms.') + (problems ? ` ${problems} need attention.` : '') + (left ? ` ${left} weren't processed and are still waiting.` : '')
    log(msg, posted ? 'ok' : 'warn'); setNotice({ tone: problems || left ? 'warn' : 'ok', text: msg })
    if (problems) { setView('forms'); setFilter(needsFilter(done)) }
  }

  // ── saving edits ───────────────────────────────────────────────────────
  async function saveRow(id: string, change: (r: Row) => Row): Promise<boolean> {
    try {
      const f = await gh.file(EXTRACTIONS)
      const next = (f ? parseRows(f.text) : []).map(r => (r.RowID === id ? change(r) : r))
      await gh.putFile(EXTRACTIONS, encodeBase64Text(toCsv(next)), 'Edit a form from the page', f?.sha)
      setRows(next)
      return true
    } catch (e) {
      setNotice({ tone: 'err', text: e instanceof GitHubError && e.status === 409
        ? 'Someone else changed the list at the same moment. It was reloaded; make your change again.'
        : `Couldn't save: ${(e as Error).message}` })
      await loadRows().catch(() => {})
      return false
    }
  }
  async function skip(r: Row) {
    if (await ask({ title: 'Skip this form?', confirm: 'Skip', body: <p>{r.Name || 'This form'} won't be posted. You can bring it back from All forms → Set aside.</p> }))
      saveRow(r.RowID, x => ({ ...x, Status: 'Skipped', RoutedAt: '', Notes: `Skipped on the page${issuedBy ? ` by ${issuedBy}` : ''}` }))
  }
  async function requeue(r: Row) {
    if (await ask({ title: 'Send back to Review?', confirm: 'Send back', body: <p>{r.Name || 'This form'} goes back to Review, and the next dry run and post will include it.</p> }))
      saveRow(r.RowID, x => ({ ...x, Status: '', RoutedAt: '', Notes: '' }))
  }
  async function logOut() {
    if (await ask({ title: 'Log out?', confirm: 'Log out', body: <p>You can sign in again any time.</p> })) { disconnect(); location.reload() }
  }

  // ── views ──────────────────────────────────────────────────────────────
  const [view, setView] = useState<View>('review')
  const [filter, setFilter] = useState<Filter>('all')
  const [pdf, setPdf] = useState('')
  const [q, setQ] = useState('')
  const [rosterQ, setRosterQ] = useState('')
  const done = useMemo(() => (rows ?? []).filter(r => !isWaiting(r)), [rows])

  const rosterAge = rosterAt ? daysSince(rosterAt) : Infinity
  const jobText = job
    ? `${job.label}${job.phase === 'queued' ? ' — waiting for GitHub to start it' : job.phase === 'starting' ? '…' : ' on GitHub…'}`
    : othersActive ? 'Someone else is running a job on GitHub. The buttons come back when it finishes.' : ''

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}favicon.png`} alt="" />
          <span className="brand__name">Stockroom Issue Reader</span>
          <span className="brand__sub">Rice Chemistry</span>
        </div>
        <div className="topbar__right">
          <span className="topbar__user">{email ?? 'Signed in with a GitHub key'}</span>
          <button className="btn btn--ghost" onClick={logOut}>Log out</button>
        </div>
      </header>

      <div className="layout">
        {/* ── steps ── */}
        <aside className="rail">
          <div className="rail__title">Workflow</div>

          <Step n={1} title="Roster" done={rosterAge < STALE_DAYS}>
            <Status tone={!roster.length || rosterAge >= STALE_DAYS ? 'warn' : 'ok'}>
              {!roster.length ? 'No roster yet. Refresh it before posting.'
                : <>{roster.length.toLocaleString()} people{rosterAt && <>, updated {fmtWhen(rosterAt)}</>}
                  {rosterAge >= STALE_DAYS && <>. Over a week old: refresh before posting.</>}</>}
            </Status>
            <button className="btn btn--block" onClick={refreshRoster} disabled={busy}>Refresh roster</button>
          </Step>

          <Step n={2} title="Scan forms" done={false}>
            <div className={`drop${dragOver ? ' drop--over' : ''}`} role="button" tabIndex={0}
              onClick={() => fileInput.current?.click()} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') fileInput.current?.click() }}
              onDragOver={e => { e.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)}
              onDrop={(e: DragEvent) => { e.preventDefault(); setDragOver(false); uploadFiles(e.dataTransfer.files) }}>
              <UploadIcon />
              {uploading ?? <><strong>Drop PDFs here</strong> or click to choose</>}
            </div>
            <input ref={fileInput} type="file" accept=".pdf,application/pdf" multiple className="sr-only" onChange={e => uploadFiles(e.target.files)} />
            <Switch checked={autoScan} onChange={setAutoScan}>Scan as soon as they're uploaded</Switch>
            {queue.length > 0 && (
              <>
                <Status tone="warn">{plural(queue.length, 'PDF')} waiting to be scanned.</Status>
                {!autoScan && <button className="btn btn--block btn--primary" onClick={scan} disabled={busy}>Scan {plural(queue.length, 'PDF')}</button>}
              </>
            )}
          </Step>

          <Step n={3} title="Dry run" done={waiting.length > 0 && unchecked === 0}>
            <Status tone={!waiting.length ? undefined : unchecked ? 'warn' : 'ok'}>
              {!waiting.length ? 'Nothing waiting.'
                : unchecked ? `${plural(unchecked, 'form')} not checked yet${unchecked < waiting.length ? ' (new or edited)' : ''}.`
                : `All ${plural(waiting.length, 'form')} checked. A dry run never posts.`}
            </Status>
            <button className="btn btn--block" onClick={dryRun} disabled={busy || !waiting.length}>Run dry run</button>
          </Step>

          <Step n={4} title="Post to Llumin" done={false}>
            <Status tone={!waiting.length || unchecked ? undefined : willPost ? 'ok' : 'warn'}>
              {!waiting.length ? 'Nothing to post.'
                : unchecked ? 'Run the dry run first.'
                : `${willPost} will post${wontPost ? `, ${wontPost} won't` : ''}.`}
            </Status>
            <div className="netid">
              Posting as
              {emailNetId ? <strong>{emailNetId}</strong>
                : <input className="input" value={issuedBy} placeholder="NetID" aria-label="Your NetID" onChange={e => setIssuedBy(e.target.value.trim().toUpperCase())} />}
              {issuedBy && !isNetId(issuedBy) && <span className="log__text--err">Not a NetID</span>}
            </div>
            <button className="btn btn--block btn--primary" onClick={postIssues}
              disabled={busy || !waiting.length || unchecked > 0 || !isNetId(issuedBy)}>
              {!waiting.length || unchecked ? 'Post issues' : willPost ? `Post ${plural(willPost, 'issue')}` : `Move ${plural(wontPost, 'form')} to All forms`}
            </button>
          </Step>
        </aside>

        {/* ── views ── */}
        <section className="main">
          {jobText && <div className="banner banner--job"><span className="spinner" />{jobText}</div>}
          {notice && (
            <div className={`banner banner--${notice.tone}`} role="status">
              <span>{notice.text}</span>
              <button className="banner__close" aria-label="Dismiss" onClick={() => setNotice(null)}>×</button>
            </div>
          )}

          <nav className="tabs" role="tablist">
            <Tab on={view === 'review'} onClick={() => setView('review')} count={waiting.length}>Review</Tab>
            <Tab on={view === 'forms'} onClick={() => setView('forms')} count={done.length}>All forms</Tab>
            <Tab on={view === 'roster'} onClick={() => setView('roster')}>Roster</Tab>
            <Tab on={view === 'activity'} onClick={() => setView('activity')}>Activity</Tab>
          </nav>

          <div className="view">
            {rows === null ? <p className="hint">Loading…</p>
              : view === 'review' ? <Review rows={waiting} checks={checks} busy={busy} onSave={saveRow} onSkip={skip} />
              : view === 'forms' ? <AllForms rows={done} filter={filter} setFilter={setFilter} pdf={pdf} setPdf={setPdf} q={q} setQ={setQ} busy={busy} onRequeue={requeue} />
              : view === 'roster' ? <RosterView people={roster} q={rosterQ} setQ={setRosterQ} />
              : <Activity lines={lines} onClear={() => setLines([])} />}
          </div>
        </section>
      </div>
      {dialog}
    </div>
  )
}

function needsFilter(rows: Row[]): Filter {
  for (const s of ['No Account', 'No Fund', 'Needs Review'] as const) if (rows.some(r => r.Status === s)) return s
  return 'all'
}

// ── small layout pieces ────────────────────────────────────────────────────
function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <div className={`step${done ? ' step--done' : ''}`}>
      <div className="step__head">
        <span className="step__num">{done ? <CheckIcon /> : n}</span>
        <span className="step__title">{title}</span>
      </div>
      {children}
    </div>
  )
}
function Status({ tone, children }: { tone?: 'ok' | 'warn' | 'bad'; children: ReactNode }) {
  return <div className="step__status"><span className={`dot${tone ? ` dot--${tone}` : ''}`} /><span>{children}</span></div>
}
function Tab({ on, onClick, count, children }: { on: boolean; onClick: () => void; count?: number; children: ReactNode }) {
  return (
    <button role="tab" aria-selected={on} className={`tab${on ? ' tab--on' : ''}`} onClick={onClick}>
      {children}{count !== undefined && <span className="count">{count}</span>}
    </button>
  )
}
function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><InboxIcon /><div className="empty__title">{title}</div>{children && <div>{children}</div>}</div>
}

// ── Review: forms waiting to post, editable ──────────────────────────────
function Review({ rows, checks, busy, onSave, onSkip }: {
  rows: Row[]; checks: (PreviewRow | null)[]; busy: boolean
  onSave: (id: string, change: (r: Row) => Row) => Promise<boolean>; onSkip: (r: Row) => void
}) {
  if (!rows.length) return <Empty title="Nothing to review">Scanned forms show up here. Drop PDFs in step 2 to start.</Empty>
  const save = (r: Row, k: 'Name' | 'NetID' | 'Location' | 'DryIceQty' | 'LN2Qty') => (v: string) => onSave(r.RowID, x => withEdit(x, { [k]: v }))
  return (
    <>
      <p className="hint">Click any value to fix a misread. Edited forms need another dry run before posting.</p>
      <div className="table-card">
        <table className="table">
          <thead><tr><th>Name</th><th>NetID</th><th>Location</th><th className="num">Dry ice (lb)</th><th className="num">LN2 (L)</th><th>Dry run</th><th>Scanned from</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.RowID}>
                <td><EditCell value={r.Name} busy={busy} onSave={save(r, 'Name')} placeholder="(no name)" /></td>
                <td className="mono"><EditCell value={r.NetID} busy={busy} onSave={v => save(r, 'NetID')(v.trim().toUpperCase())} placeholder="—" /></td>
                <td>
                  <select className="cell-select" value={r.Location} disabled={busy} onChange={e => save(r, 'Location')(e.target.value)} aria-label="Location">
                    {!LOCATIONS.includes(r.Location) && <option value={r.Location}>{r.Location || '—'}</option>}
                    {LOCATIONS.map(l => <option key={l}>{l}</option>)}
                  </select>
                </td>
                <td className="num"><EditCell value={r.DryIceQty} busy={busy} onSave={save(r, 'DryIceQty')} number placeholder="—" /></td>
                <td className="num"><EditCell value={r.LN2Qty} busy={busy} onSave={save(r, 'LN2Qty')} number placeholder="—" /></td>
                <td><CheckBadge c={checks[i]} /></td>
                <td><span className="trunc muted" title={r.SourcePDF}>{r.SourcePDF}</span><span className="sub">{r.ScanDate}</span></td>
                <td className="actions"><button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => onSkip(r)}>Skip</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function EditCell({ value, busy, onSave, placeholder, number }: {
  value: string; busy: boolean; onSave: (v: string) => Promise<boolean> | void; placeholder?: string; number?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [bad, setBad] = useState(false)
  const cancelled = useRef(false)
  if (editing) {
    const commit = async () => {
      if (cancelled.current) { cancelled.current = false; setEditing(false); setBad(false); return }
      let v = draft.trim()
      if (number && v) {
        if (!/^\d+(\.\d+)?$/.test(v)) { setBad(true); return }
        v = String(Math.ceil(Number(v)))
      }
      setEditing(false)
      if (v !== value) await onSave(v)
    }
    return (
      <input className="cell-input" autoFocus value={draft} inputMode={number ? 'decimal' : undefined} aria-invalid={bad}
        style={bad ? { outlineColor: 'var(--bad-dot)' } : undefined}
        onChange={e => { setDraft(e.target.value); setBad(false) }} onFocus={e => e.target.select()} onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur() }
        }} />
    )
  }
  return (
    <span className={`cell${value ? '' : ' cell--empty'}`} role="button" tabIndex={busy ? -1 : 0} title={busy ? 'Wait for the job to finish' : 'Click to edit'}
      onClick={() => { if (!busy) { setDraft(value); setEditing(true) } }}
      onKeyDown={e => { if (!busy && e.key === 'Enter') { setDraft(value); setEditing(true) } }}>
      {value || placeholder}
    </span>
  )
}

// ── All forms: everything already routed ─────────────────────────────────
const inFilter = (r: Row, f: Filter) => f === 'all' || (f === 'aside' ? ['Skipped', 'Duplicate'].includes(r.Status) : r.Status === f)

function AllForms({ rows, filter, setFilter, pdf, setPdf, q, setQ, busy, onRequeue }: {
  rows: Row[]; filter: Filter; setFilter: (f: Filter) => void; pdf: string; setPdf: (p: string) => void
  q: string; setQ: (q: string) => void; busy: boolean; onRequeue: (r: Row) => void
}) {
  const chips: [Filter, string][] = [['all', 'All'], ['Posted', 'Posted'], ['No Account', 'No account'], ['No Fund', 'No fund'], ['Needs Review', 'Needs review'], ['aside', 'Set aside']]
  const pdfs = useMemo(() => [...new Set(rows.map(r => r.SourcePDF))].reverse(), [rows])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return [...rows].reverse().filter(r => inFilter(r, filter) && (!pdf || r.SourcePDF === pdf)
      && (!s || [r.Name, r.NetID, r.IssueID, r.Notes].some(v => v.toLowerCase().includes(s))))
  }, [rows, filter, pdf, q])

  if (!rows.length) return <Empty title="No forms yet">Forms land here once they're posted, or set aside with the reason.</Empty>
  return (
    <>
      <div className="chips">
        {chips.map(([f, label]) => {
          const n = rows.filter(r => inFilter(r, f)).length
          if (f !== 'all' && f !== filter && !n) return null
          return <button key={f} className={`chip${filter === f ? ' chip--on' : ''}`} onClick={() => setFilter(f)}>{label} <span className="chip__n">{n}</span></button>
        })}
      </div>
      <div className="toolbar">
        <input className="input input--search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, NetID or issue" aria-label="Search forms" />
        <select className="input" value={pdf} onChange={e => setPdf(e.target.value)} aria-label="Scanned PDF">
          <option value="">All PDFs</option>
          {pdfs.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      {!shown.length ? <p className="hint">No forms match.</p> : (
        <div className="table-card">
          <table className="table">
            <thead><tr><th>Status</th><th>Name</th><th>NetID</th><th>Items</th><th>Result</th><th>Scanned</th><th /></tr></thead>
            <tbody>
              {shown.slice(0, FORMS_SHOWN).map(r => (
                <tr key={r.RowID}>
                  <td><StatusBadge status={r.Status} /></td>
                  <td>{r.Name || <span className="faint">(no name)</span>}<span className="sub">{r.Location}</span></td>
                  <td className="mono">{r.NetID}</td>
                  <td className="nowrap">{qtyText(r)}</td>
                  <td>{r.Status === 'Posted'
                    ? <>Issue <span className="mono">{r.IssueID}</span><span className="sub">{[r.IssuedBy && `by ${r.IssuedBy}`, r.RoutedAt.slice(0, 16)].filter(Boolean).join(', ')}</span></>
                    : <span className="muted">{r.Notes}</span>}</td>
                  <td className="nowrap">{r.ScanDate}<span className="sub trunc" title={r.SourcePDF}>{r.SourcePDF}</span></td>
                  <td className="actions">{r.Status !== 'Posted' && <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => onRequeue(r)}>Send back</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > FORMS_SHOWN && <p className="hint">Showing the newest {FORMS_SHOWN} of {shown.length}. Search or pick a PDF to narrow it down.</p>}
    </>
  )
}

// ── Roster ───────────────────────────────────────────────────────────────
function RosterView({ people, q, setQ }: { people: Person[]; q: string; setQ: (q: string) => void }) {
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? people.filter(p => [p.id, p.name, p.email, p.building, p.fund].some(v => v.toLowerCase().includes(s))) : people
  }, [people, q])
  if (!people.length) return <Empty title="No roster yet">Refresh the roster in step 1 to pull everyone from Llumin.</Empty>
  return (
    <>
      <div className="toolbar">
        <input className="input input--search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, NetID, email or fund" aria-label="Search roster" />
        <span className="toolbar__spacer" />
        <span className="hint">{shown.length === people.length ? `${people.length.toLocaleString()} people` : `${shown.length} of ${people.length.toLocaleString()}`}</span>
      </div>
      <div className="table-card">
        <table className="table">
          <thead><tr><th>NetID</th><th>Name</th><th>Email</th><th>Building</th><th>Fund</th></tr></thead>
          <tbody>
            {shown.slice(0, 500).map(p => (
              <tr key={p.id}>
                <td className="mono">{p.id}</td>
                <td>{p.name}</td>
                <td className="nowrap">{p.email}</td>
                <td className="nowrap">{p.building}</td>
                <td>{p.fund ? <span className="mono">{p.fund}</span> : <span className="faint">No fund</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > 500 && <p className="hint">Showing the first 500. Search to find someone.</p>}
    </>
  )
}

// ── Activity ─────────────────────────────────────────────────────────────
function Activity({ lines, onClear }: { lines: Line[]; onClear: () => void }) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [lines])
  if (!lines.length) return <Empty title="No activity yet">What you do on this page is listed here until you close it.</Empty>
  return (
    <>
      <div className="toolbar"><span className="hint">This session</span><span className="toolbar__spacer" /><button className="btn btn--sm" onClick={onClear}>Clear</button></div>
      <div className="log">
        {lines.map(l => (
          <div key={l.id} className={`log__line${l.tone === 'head' ? ' log__line--head' : ''}`}>
            <span className="log__time">{l.ts}</span>
            <span className={`log__text${l.tone && l.tone !== 'head' ? ` log__text--${l.tone}` : ''}`}>{linkify(l.text)}</span>
          </div>
        ))}
        <div ref={end} />
      </div>
    </>
  )
}

function linkify(text: string) {
  return text.split(/(https:\/\/\S+)/).map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noreferrer">Details on GitHub</a> : p))
}
