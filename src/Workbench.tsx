// The signed-in page. Same layout, wording and styles as the desktop app (code/scripts/gui.py);
// the difference is that each button starts a job on GitHub instead of a script on this computer.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { config } from './config'
import { parseCsv, parseRoster, rosterChanges, type Person } from './csv'
import {
  checkFor, EXTRACTIONS, isNetId, itemCodes, isWaiting, netIdFromEmail, parseRows, PREVIEW, toCsv, uploadName,
  type Column, type Preview, type PreviewRow, type Row,
} from './data'
import { encodeBase64Bytes, encodeBase64Text, GitHubError, isActive, runWorkflow, type GitHub } from './github'
import { disconnect, signedInEmail } from './session'

type Tab = 'log' | 'sheet' | 'roster'
type Line = { id: number; ts: string; text: string; cls: string }
type Cells = Record<string, string>
type TableRow = { id: string; row?: Row; cells: Cells }

const SHEETS = ['1 Extractions', '2 Roster', '3 No Account', '4 No Fund', '5 Posted', '6 Needs Review']
const EXTRACTION_HEADERS: Column[] = [
  'SourcePDF', 'ScanDate', 'Location', 'Name', 'NetID', 'DryIceCode', 'DryIceQty', 'LN2Code', 'LN2Qty',
  'Status', 'RoutedAt', 'Notes', 'IssueID', 'IssuedBy',
]
const EDITABLE = new Set(['Location', 'Name', 'NetID', 'DryIceCode', 'DryIceQty', 'LN2Code', 'LN2Qty', 'Notes'])
const BADGE_MAP: Record<string, string> = {
  'Posted': 'b-posted', 'No Account': 'b-no-account', 'No Fund': 'b-no-fund',
  'Needs Review': 'b-needs-review', 'Duplicate': 'b-skipped', 'Skipped': 'b-skipped',
}
const BUCKET_LABEL: Record<PreviewRow['bucket'], string> = {
  post: 'WOULD POST', no_account: 'No Account', no_fund: 'No Fund', review: 'Needs Review',
}
const POSTED_HEADERS = ['SourcePDF', 'ScanDate', 'Location', 'Name', 'CustomerID', 'AccountNbr', 'Items', 'IssueID', 'PostedAt', 'IssuedBy', 'Message']
const WATCHER_KEY = 'stockroom:watcher'
const NETID_KEY = 'stockroom:netid'
const OUR_WORKFLOWS = [config.workflows.roster, config.workflows.scan, config.workflows.post]

/** Same colouring rules as the desktop log. */
function classify(msg: string): string {
  const low = msg.toLowerCase()
  if (low.includes('error') || low.includes('failed') || low.includes('exception') || low.includes('❌')) return 'err'
  if (low.includes('warn') || low.includes('dry run') || low.includes('skipping') || low.includes('⚠')) return 'warn'
  if (low.includes('done') || low.includes('posted') || low.includes('wrote') || low.includes('moved') || low.includes(' ok') || low.includes('✅')) return 'ok'
  return ''
}

const itemsOf = (r: Row) => [[r.DryIceCode, r.DryIceQty], [r.LN2Code, r.LN2Qty]]
  .filter(([c, q]) => c && Number(q) > 0).map(([c, q]) => `${c}×${q}`).join(', ')
const tokens = (raw: string) => [...new Set((raw.match(/[A-Z]{1,5}\d{1,4}/gi) ?? []).map(t => t.toUpperCase()))]

export function Workbench({ gh }: { gh: GitHub }) {
  const email = signedInEmail()
  const emailNetId = netIdFromEmail(email)

  // ── data ───────────────────────────────────────────────────────────────
  const [rows, setRows] = useState<Row[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [roster, setRoster] = useState<Person[]>([])
  const [posted, setPosted] = useState<Cells[]>([])
  const rowsRef = useRef<Row[]>([]); rowsRef.current = rows
  const rosterRef = useRef<Person[]>([]); rosterRef.current = roster

  const loadRows = useCallback(async () => {
    const [f, p] = await Promise.all([gh.file(EXTRACTIONS), gh.fileText(PREVIEW)])
    const list = f ? parseRows(f.text) : []
    const prev = p ? (JSON.parse(p) as Preview) : null
    setRows(list); setPreview(prev)
    return { list, prev }
  }, [gh])
  const loadRoster = useCallback(async () => {
    const t = await gh.fileText('data/roster.csv')
    const list = t ? parseRoster(t) : []
    setRoster(list)
    return list
  }, [gh])
  const loadPosted = useCallback(async () => {
    const t = await gh.fileText('data/posted.csv')
    const [h, ...body] = t ? parseCsv(t) : []
    setPosted(h ? body.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? '']))) : [])
  }, [gh])
  const loadAll = useCallback(() => Promise.all([loadRows(), loadRoster(), loadPosted()]), [loadRows, loadRoster, loadPosted])

  // ── log ────────────────────────────────────────────────────────────────
  const [lines, setLines] = useState<Line[]>([])
  const nextId = useRef(0)
  const logRef = useRef<HTMLDivElement>(null)
  const log = useCallback((text: string, cls?: string) => {
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false })
    setLines(l => [...l, { id: nextId.current++, ts, text, cls: cls ?? classify(text) }])
  }, [])
  useEffect(() => { logRef.current?.scrollTo(0, logRef.current.scrollHeight) }, [lines])

  // ── jobs and status bar ────────────────────────────────────────────────
  const [running, setRunning] = useState<string | null>(null)
  const runningRef = useRef<string | null>(null)
  const [othersActive, setOthersActive] = useState(false)
  const [queue, setQueue] = useState(0)
  const [watcher, setWatcherState] = useState(() => localStorage.getItem(WATCHER_KEY) === 'on')
  const busy = running !== null || othersActive
  const wasActive = useRef(false)

  const poll = useCallback(async () => {
    try {
      const [files, runs] = await Promise.all([gh.listDir('incoming'), gh.recentRuns(10)])
      setQueue(files.filter(f => f.toLowerCase().endsWith('.pdf')).length)
      const active = runs.some(r => isActive(r) && OUR_WORKFLOWS.some(w => r.path?.endsWith(w)))
      // Someone else's job just finished: show its results.
      if (wasActive.current && !active && !runningRef.current) loadAll().catch(() => {})
      wasActive.current = active
      setOthersActive(active && !runningRef.current)
    } catch { /* try again next time */ }
  }, [gh, loadAll])

  useEffect(() => {
    loadAll().catch(e => log(`Failed to load data from GitHub: ${(e as Error).message}`, 'err'))
    poll()
    const t = setInterval(() => { if (document.visibilityState === 'visible') poll() }, 15000)
    return () => clearInterval(t)
  }, [loadAll, poll, log])

  /** Starts a workflow and follows it, logging as it goes. Returns true if it succeeded. */
  async function job(label: string, workflow: string, inputs?: Record<string, string>): Promise<boolean> {
    log(`--- ${label} ---`)
    setRunning(label); runningRef.current = label
    let last = ''
    try {
      const run = await runWorkflow(gh, workflow, r => {
        if (r.status === last) return
        last = r.status
        if (r.status === 'queued' || r.status === 'waiting' || r.status === 'pending') log('  Waiting for GitHub to start the job...')
        else if (r.status === 'in_progress') log('  Running on GitHub...')
      }, { inputs })
      if (run.conclusion === 'success') return true
      log(`${label} failed (${run.conclusion ?? 'took too long'}). Details: ${run.html_url}`, 'err')
      return false
    } catch (e) {
      log(`Failed to launch ${label}: ${(e as Error).message}`, 'err')
      return false
    } finally {
      setRunning(null); runningRef.current = null
      poll()
    }
  }
  const blocked = () => {
    if (!busy) return false
    alert('A job is already running on GitHub. Wait for it to finish.')
    return true
  }

  // ── 1. account ─────────────────────────────────────────────────────────
  const [acctOpen, setAcctOpen] = useState(true)
  const [issuedBy, setIssuedByState] = useState(() => emailNetId || localStorage.getItem(NETID_KEY) || '')
  const setIssuedBy = (v: string) => { setIssuedByState(v); try { localStorage.setItem(NETID_KEY, v) } catch { /* ignore */ } }
  const logOut = () => { if (confirm('Log out on this computer?')) { disconnect(); location.reload() } }

  // ── 2. build roster ────────────────────────────────────────────────────
  async function buildRoster() {
    if (blocked()) return
    const before = rosterRef.current
    if (!(await job('Build Roster', config.workflows.roster))) return
    const after = await loadRoster()
    const c = rosterChanges(before, after)
    log(`Wrote ${after.length} rows to '2 Roster'`)
    log(`   ${after.filter(p => p.fund).length} have a fund, ${after.filter(p => !p.fund).length} do not (will route to Tab 4 if posted)`)
    if (before.length) log(`   Since last time: ${c.added} added, ${c.removed} removed, ${c.fundChanged} fund changes`)
    log('Build Roster done.')
  }

  // ── 3. scan ────────────────────────────────────────────────────────────
  const [dragOver, setDragOver] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const [pdfFilter, setPdfFilter] = useState('')
  const [sheet, setSheet] = useState(SHEETS[0])

  async function scan() {
    if (blocked()) return
    const beforeIds = new Set(rowsRef.current.map(r => r.RowID))
    const queued = await gh.listDir('incoming').then(f => f.filter(n => n.toLowerCase().endsWith('.pdf')))
    if (!queued.length) { log('Queue is empty. Drop a PDF first.', 'warn'); return }
    const ok = await job('Scan', config.workflows.scan)
    const { list } = await loadRows()
    const added = list.filter(r => !beforeIds.has(r.RowID))
    const byPdf = new Map<string, Row[]>()
    for (const r of added) byPdf.set(r.SourcePDF, [...(byPdf.get(r.SourcePDF) ?? []), r])
    for (const [pdf, forms] of byPdf) {
      log(`  Scanning ${pdf}...`)
      log(`    Found ${forms.length} form(s).`)
      for (const f of forms) log(`    Extracted: {Location: ${f.Location}, Name: ${f.Name}, NetID: ${f.NetID}, DryIceQty: ${f.DryIceQty || '-'}, LN2Qty: ${f.LN2Qty || '-'}}`)
      log(`    Written ${forms.length} row(s) to Tab 1.`)
      log(`    Moved to completed/${pdf}`)
    }
    const left = (await gh.listDir('incoming')).filter(n => n.toLowerCase().endsWith('.pdf'))
    const skipped = queued.filter(n => !byPdf.has(n) && !left.includes(n))
    if (skipped.length) log(`  Skipped ${skipped.length} PDF(s): same file as one already scanned. Moved to duplicates/.`, 'warn')
    if (left.length) log(`  ⚠ ${left.length} PDF(s) couldn't be read and are still in the queue.`)
    if (ok) log('Scan done.')
    const latest = [...byPdf.keys()].at(-1)
    if (latest) { setSheet(SHEETS[0]); setPdfFilter(latest) }
    poll()
  }

  async function uploadFiles(files: FileList | File[] | null) {
    const pdfs = Array.from(files ?? []).filter(f => f.name.toLowerCase().endsWith('.pdf'))
    if (!pdfs.length) return
    let n = 0
    for (const f of pdfs) {
      if (f.size > 25 * 1024 * 1024) { log(`  ${f.name} is over 25 MB; split it and try again.`, 'err'); continue }
      const name = uploadName(f.name)
      try {
        await gh.putFile(`incoming/${name}`, encodeBase64Bytes(new Uint8Array(await f.arrayBuffer())), 'Upload a scan from the page')
        log(`  Queued ${f.name} -> incoming/${name}`)
        n++
      } catch (e) { log(`  Upload of ${f.name} failed: ${(e as Error).message}`, 'err') }
    }
    if (fileInput.current) fileInput.current.value = ''
    await poll()
    if (n && watcher && !runningRef.current) scan()
  }

  function toggleWatcher() {
    const on = !watcher
    setWatcherState(on)
    try { localStorage.setItem(WATCHER_KEY, on ? 'on' : 'off') } catch { /* ignore */ }
    log(on ? 'Watcher started — PDFs you drop are scanned on GitHub right away.' : 'Watcher stopped.')
    if (on && queue > 0 && !busy) scan()
  }

  // ── 4. dry run / 5. post ───────────────────────────────────────────────
  function logPreview(list: Row[], prev: Preview | null) {
    const counts = { post: 0, no_account: 0, no_fund: 0, review: 0 }
    for (const r of list.filter(isWaiting)) {
      const c = checkFor(prev, r)
      if (!c) continue
      counts[c.bucket]++
      const who = c.bucket === 'post' ? c.customerId : (r.NetID || '?')
      const fund = c.bucket === 'post' ? `  fund ${c.fund}` : ''
      const why = c.reason ? `  (${c.reason})` : ''
      log(`  ${BUCKET_LABEL[c.bucket].padEnd(12)} ${r.Name} [${who}]  ${c.items || itemsOf(r)}${fund}${why}`, c.bucket === 'post' ? '' : 'warn')
    }
    log(`Dry run done. Would post ${counts.post}, No Account ${counts.no_account}, No Fund ${counts.no_fund}, `
      + `Needs Review ${counts.review}. Nothing was written to the spreadsheet.`)
  }

  async function dryRun() {
    if (blocked()) return
    if (!rowsRef.current.some(isWaiting)) { log('No pending rows in Tab 1. Nothing to do.'); return }
    if (!(await job('Dry Run', config.workflows.post, { mode: 'check', issued_by: '' }))) return
    const { list, prev } = await loadRows()
    logPreview(list, prev)
  }

  async function postIssues() {
    if (blocked()) return
    const waiting = rowsRef.current.filter(isWaiting)
    if (!waiting.length) { log('No pending rows in Tab 1. Nothing to do.'); return }
    if (!isNetId(issuedBy)) { alert('Enter your NetID under "Posting as" in step 1 first.'); setAcctOpen(true); return }
    const unchecked = waiting.filter(r => !checkFor(preview, r)).length
    if (unchecked) {
      alert(`Run Dry Run first.\n\n${unchecked} pending row(s) haven't been checked since they were scanned or edited.`)
      return
    }
    const willPost = waiting.filter(r => checkFor(preview, r)?.bucket === 'post').length
    if (!confirm(`This will POST ${willPost} issue(s) to Llumin as ${issuedBy.toUpperCase()}.\n\n`
      + `The Dry Run results are in the Log.\n\nProceed?`)) return
    const ids = new Set(waiting.map(r => r.RowID))
    await job('Post Issues', config.workflows.post, { mode: 'post', issued_by: issuedBy.toUpperCase() })
    // Show what happened even if the job stopped partway; each post is saved as it happens.
    const { list } = await loadRows()
    await loadPosted()
    const done = list.filter(r => ids.has(r.RowID))
    for (const r of done) {
      if (r.Status === 'Posted') log(`Posted ${r.NetID} -> Issue ${r.IssueID}`)
      else if (r.Status) log(`  ${r.Status}: ${r.Name} [${r.NetID}]  (${r.Notes})`, 'warn')
    }
    const n = (s: string) => done.filter(r => r.Status === s).length
    log(`Done.  Tab 3: +${n('No Account')}  Tab 4: +${n('No Fund')}  Tab 5: +${n('Posted')}  Tab 6: +${n('Needs Review')}`)
    const still = done.filter(isWaiting).length
    if (still) log(`⚠ ${still} row(s) were not processed and are still pending.`)
  }

  // ── saving edits ───────────────────────────────────────────────────────
  async function saveRow(id: string, change: (r: Row) => Row): Promise<boolean> {
    try {
      const f = await gh.file(EXTRACTIONS)
      const next = (f ? parseRows(f.text) : []).map(r => (r.RowID === id ? change(r) : r))
      await gh.putFile(EXTRACTIONS, encodeBase64Text(toCsv(next)), 'Edit Tab 1 from the page', f?.sha)
      setRows(next)
      return true
    } catch (e) {
      alert(e instanceof GitHubError && e.status === 409
        ? 'Someone else changed the spreadsheet at the same moment. It has been reloaded; make your change again.'
        : `Save failed: ${(e as Error).message}`)
      await loadRows().catch(() => {})
      return false
    }
  }

  // ── tabs ───────────────────────────────────────────────────────────────
  const [tab, setTab] = useState<Tab>('log')
  function switchTab(t: Tab) {
    setTab(t)
    if (t === 'sheet') loadAll().catch(() => {})
    if (t === 'roster') loadRoster().catch(() => {})
  }

  const fundIds = useMemo(() => new Set(roster.filter(p => p.fund).map(p => p.id.toUpperCase())), [roster])
  const table = useMemo((): { headers: string[]; rows: TableRow[] } => {
    const byStatus = (s: string) => rows.filter(r => r.Status === s)
    const derived = (list: Row[]): TableRow[] => list.map(r => ({ id: r.RowID, cells: {
      SourcePDF: r.SourcePDF, ScanDate: r.ScanDate, Location: r.Location, Name: r.Name,
      CustomerID: r.NetID, Items: itemsOf(r), Reason: r.Notes,
    } }))
    let t: { headers: string[]; rows: TableRow[] }
    switch (sheet) {
      case '2 Roster':
        t = { headers: ['CustomerID', 'Name', 'Email', 'Building', 'AccountNbr'], rows: roster.map(p => ({ id: p.id, cells: { CustomerID: p.id, Name: p.name, Email: p.email, Building: p.building, AccountNbr: p.fund } })) }
        break
      case '3 No Account':
      case '4 No Fund':
        t = { headers: ['SourcePDF', 'ScanDate', 'Location', 'Name', 'CustomerID', 'Items', 'Reason'], rows: derived(byStatus(sheet.slice(2))) }
        break
      case '5 Posted':
        t = { headers: POSTED_HEADERS, rows: posted.map((p, i) => ({ id: `${p.RowID || ''}-${i}`, cells: p })) }
        break
      case '6 Needs Review':
        t = {
          headers: ['SourcePDF', 'ScanDate', 'Location', 'Name', 'RawNetID', 'Candidates', 'ValidCandidates', 'Items', 'Reason'],
          rows: byStatus('Needs Review').map(r => ({ id: r.RowID, cells: {
            SourcePDF: r.SourcePDF, ScanDate: r.ScanDate, Location: r.Location, Name: r.Name, RawNetID: r.NetID,
            Candidates: tokens(r.NetID).join(', '), ValidCandidates: tokens(r.NetID).filter(c => fundIds.has(c)).join(', '),
            Items: itemsOf(r), Reason: r.Notes,
          } })),
        }
        break
      default:
        t = { headers: EXTRACTION_HEADERS, rows: rows.map(r => ({ id: r.RowID, row: r, cells: r })) }
    }
    if (pdfFilter && t.headers.includes('SourcePDF')) t = { ...t, rows: t.rows.filter(r => r.cells.SourcePDF === pdfFilter) }
    return t
  }, [sheet, rows, roster, posted, pdfFilter, fundIds])

  const [rosterQ, setRosterQ] = useState('')
  const rosterShown = useMemo(() => {
    const q = rosterQ.toLowerCase()
    return q ? roster.filter(p => [p.id, p.name, p.email, p.building, p.fund].some(v => v.toLowerCase().includes(q))) : roster
  }, [roster, rosterQ])

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragOver(false); uploadFiles(e.dataTransfer.files) }

  return (
    <>
      <header><h1>Chemistry Stockroom Issue Reader</h1></header>
      <main>
        {/* LEFT PANEL */}
        <div className="left">
          <div className="card">
            <div className="card-head toggle" onClick={() => setAcctOpen(o => !o)}>
              <span className="step">1</span>
              <h2>Account</h2>
              <span className="chevron">{acctOpen ? '▲' : '▼'}</span>
            </div>
            <div className={`card-body${acctOpen ? '' : ' hidden'}`}>
              <label>Signed in as</label>
              <div className="acct-line">{email ?? 'GitHub key'}</div>
              <label>Posting as (NetID)</label>
              <input type="text" value={issuedBy} readOnly={!!emailNetId} placeholder="e.g. cb156"
                onChange={e => setIssuedBy(e.target.value.trim().toUpperCase())} />
              <div className="acct-row"><button className="small-btn" onClick={logOut}>Log out</button></div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="step">2</span><h2>Build Roster</h2></div>
            <div className="card-body">
              <button className="btn accent" onClick={buildRoster} disabled={busy}>Build Roster</button>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="step">3</span><h2>Scan</h2></div>
            <div className="card-body">
              <div id="drop-zone" className={dragOver ? 'drag-over' : ''} onClick={() => fileInput.current?.click()}
                onDragOver={e => { e.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
                <div className="drop-arrow">↓</div>
                Drop PDF here<br />or click to browse
              </div>
              <input ref={fileInput} type="file" accept=".pdf" multiple style={{ display: 'none' }} onChange={e => uploadFiles(e.target.files)} />
              <button className={`btn ${watcher ? 'red' : 'green'}`} onClick={toggleWatcher} style={{ marginTop: 7 }}>
                {watcher ? 'Stop Watcher' : 'Start Watcher'}
              </button>
              {!watcher && queue > 0 && (
                <button className="btn" onClick={scan} disabled={busy}>Scan {queue} queued PDF{queue === 1 ? '' : 's'}</button>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="step">4</span><h2>Dry Run</h2></div>
            <div className="card-body"><button className="btn amber" onClick={dryRun} disabled={busy}>Dry Run</button></div>
          </div>

          <div className="card">
            <div className="card-head"><span className="step">5</span><h2>Post Issues</h2></div>
            <div className="card-body"><button className="btn red" onClick={postIssues} disabled={busy}>Post Issues</button></div>
          </div>
        </div>

        {/* RIGHT PANEL */}
        <div className="right">
          <div className="tabs">
            <button className={`tab-btn${tab === 'log' ? ' active' : ''}`} onClick={() => switchTab('log')}>Log</button>
            <button className={`tab-btn${tab === 'sheet' ? ' active' : ''}`} onClick={() => switchTab('sheet')}>Spreadsheet</button>
            <button className={`tab-btn${tab === 'roster' ? ' active' : ''}`} onClick={() => switchTab('roster')}>Roster</button>
          </div>

          <div className={`tab-panel${tab === 'log' ? ' active' : ''}`}>
            <div className="log-bar">
              <span>Activity Log</span>
              <button className="small-btn" onClick={() => setLines([])}>Clear</button>
            </div>
            <div id="log" ref={logRef}>
              {lines.map(l => (
                <span key={l.id}><span className="ts">{l.ts} </span><span className={l.cls}>{linkify(l.text)}</span>{'\n'}</span>
              ))}
            </div>
          </div>

          <div className={`tab-panel${tab === 'roster' ? ' active' : ''}`}>
            <div className="log-bar">
              <span>Student Roster</span>
              <input id="roster-search" type="text" placeholder="Search name, NetID…" value={rosterQ} onChange={e => setRosterQ(e.target.value)} />
              <button className="small-btn" onClick={() => loadRoster()}>Refresh</button>
            </div>
            <div id="roster-wrap">
              {roster.length === 0
                ? <div style={{ padding: 40, textAlign: 'center', color: 'var(--sub)', fontSize: '.88rem' }}>No roster yet — click Build Roster first.</div>
                : (
                  <table id="roster-table">
                    <thead><tr>{['CustomerID', 'Name', 'Email', 'Building', 'AccountNbr'].map(h => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>
                      {rosterShown.map(p => (
                        <tr key={p.id}>{[p.id, p.name, p.email, p.building, p.fund].map((v, i) => <td key={i} title={v}>{v}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                )}
            </div>
          </div>

          <div className={`tab-panel${tab === 'sheet' ? ' active' : ''}`}>
            <div className="sheet-nav">
              {SHEETS.map(s => (
                <button key={s} className={`sheet-nav-btn${s === sheet ? ' active' : ''}`} onClick={() => setSheet(s)}>{s}</button>
              ))}
            </div>
            <div className="sheet-toolbar">
              {pdfFilter && (
                <span className="filter-tag">
                  Showing: <b>{pdfFilter}</b>
                  <button className="filter-clear" title="Show all" onClick={() => setPdfFilter('')}>✕</button>
                </span>
              )}
              <span className="spacer" />
              <button className="small-btn" onClick={() => loadAll()}>Refresh</button>
            </div>
            <div id="sheet-wrap">
              {table.rows.length === 0
                ? <div id="sheet-empty">No data yet. Run a scan then switch here to review.</div>
                : (
                  <table id="sheet-table">
                    <thead><tr>{table.headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>
                      {table.rows.map(r => (
                        <tr key={r.id}>
                          {table.headers.map(h => (
                            <SheetCell key={h} col={h} value={r.cells[h] ?? ''} row={r.row} busy={busy}
                              onSave={(col, value) => saveRow(r.id, row => fillCodes({ ...row, [col]: value }))} />
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
            </div>
          </div>
        </div>
      </main>

      <footer>
        <span>Watcher: <b id="watcher-status" className={watcher ? 'on' : 'off'}>{watcher ? 'on' : 'off'}</b></span>
        <span>Queue: <b id="queue-count" className={queue > 0 ? 'pending' : ''}>{queue} PDF{queue === 1 ? '' : 's'}</b></span>
        <span id="proc-status">{running ? `${running} running on GitHub...` : othersActive ? 'A job is running on GitHub...' : ''}</span>
      </footer>
    </>
  )
}

/** A quantity with no item code gets the location's code, as the scanner would have set it. */
function fillCodes(r: Row): Row {
  const codes = itemCodes(r.Location)
  return {
    ...r,
    DryIceCode: Number(r.DryIceQty) > 0 ? (r.DryIceCode || codes.dry) : r.DryIceCode,
    LN2Code: Number(r.LN2Qty) > 0 ? (r.LN2Code || codes.ln2) : r.LN2Code,
  }
}

/** Turns URLs in a log line into links (failed jobs link to their details on GitHub). */
function linkify(text: string) {
  const parts = text.split(/(https:\/\/\S+)/)
  return parts.map((p, i) => (i % 2 ? <a key={i} className="log-link" href={p} target="_blank" rel="noreferrer">{p}</a> : p))
}

/** One spreadsheet cell: a status badge, an editable cell (Tab 1 only), or plain text. */
function SheetCell({ col, value, row, busy, onSave }: {
  col: string; value: string; row?: Row; busy: boolean; onSave: (col: Column, value: string) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const cancelled = useRef(false)
  const isTab1 = !!row

  if (col === 'Status') {
    const badge = <span className={`badge ${BADGE_MAP[value] ?? 'b-pending'}`}>{value || 'Pending'}</span>
    if (!isTab1 || !value || value === 'Posted') return <td>{badge}</td>
    const clear = () => {
      if (busy) { alert('A job is running on GitHub. Wait for it to finish.'); return }
      if (confirm(`Clear status "${value}"?\n\nThe row will be re-queued so the next Dry Run or Post re-processes it.`)) onSave('Status', '')
    }
    return <td className="status-clearable" title="Click to clear status and re-queue for reprocessing" onClick={clear}>{badge}</td>
  }

  if (isTab1 && EDITABLE.has(col)) {
    if (editing) {
      const commit = async () => {
        setEditing(false)
        if (cancelled.current) { cancelled.current = false; setDraft(value); return }
        if (draft !== value && !(await onSave(col as Column, draft))) setDraft(value)
      }
      return (
        <td className="editable editing">
          <input type="text" autoFocus value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit}
            onFocus={e => e.target.select()}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur() }
            }} />
        </td>
      )
    }
    return (
      <td className="editable" title="Click to edit" onClick={() => {
        if (busy) { alert('A job is running on GitHub. Wait for it to finish.'); return }
        setDraft(value); setEditing(true)
      }}>{value}</td>
    )
  }
  return <td title={value}>{value}</td>
}
