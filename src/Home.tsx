import { useCallback, useEffect, useState } from 'react'
import { config } from './config'
import { EXTRACTIONS, PREVIEW, isWaiting, netIdFromEmail, parseRows, toCsv, uploadName, type Preview, type Row } from './data'
import { encodeBase64Bytes, encodeBase64Text, GitHubError, isActive, type GitHub } from './github'
import { History } from './History'
import { Roster } from './Roster'
import { Scan } from './Scan'
import { disconnect, signedInEmail } from './session'
import { useJob } from './useJob'
import { Waiting } from './Waiting'

const NETID_KEY = 'stockroom:netid'

export function Home({ gh }: { gh: GitHub }) {
  const email = signedInEmail()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [postMode, setPostMode] = useState<'check' | 'post'>('check')
  const [issuedBy, setIssuedByState] = useState(() => netIdFromEmail(email) || localStorage.getItem(NETID_KEY) || '')
  const scan = useJob(gh, config.workflows.scan)
  const post = useJob(gh, config.workflows.post)
  const busy = scan.working || post.working

  const setIssuedBy = (v: string) => { setIssuedByState(v); try { localStorage.setItem(NETID_KEY, v) } catch { /* ignore */ } }

  const load = useCallback(async () => {
    const [f, p] = await Promise.all([gh.file(EXTRACTIONS), gh.fileText(PREVIEW)])
    const list = f ? parseRows(f.text) : []
    setRows(list)
    setPreview(p ? (JSON.parse(p) as Preview) : null)
    return list
  }, [gh])

  // Load the data, and follow a scan or post that someone already started.
  useEffect(() => {
    load().catch(e => setLoadError((e as Error).message))
    const follow = async (job: typeof scan, wf: string) => {
      if (!(await gh.runs(wf, 5)).some(isActive)) return
      if (await job.run({ attachOnly: true })) { await load(); job.setJob({ state: 'done', message: 'Finished. The lists below are up to date.' }) }
    }
    follow(scan, config.workflows.scan).catch(() => {})
    follow(post, config.workflows.post).catch(() => {})
  }, [gh])

  /** Saves a change to the extractions list, applied to the latest copy so nobody's change is lost. */
  async function saveRows(change: (rows: Row[]) => Row[], message: string) {
    setSaveError('')
    try {
      const f = await gh.file(EXTRACTIONS)
      const next = change(f ? parseRows(f.text) : [])
      await gh.putFile(EXTRACTIONS, encodeBase64Text(toCsv(next)), message, f?.sha)
      setRows(next)
    } catch (e) {
      setSaveError(e instanceof GitHubError && e.status === 409
        ? 'Someone else changed the list at the same moment. It has been reloaded; make your change again.'
        : `Couldn't save: ${(e as Error).message}`)
      await load().catch(() => {})
    }
  }
  const updateRow = (id: string, change: (r: Row) => Row, message: string) =>
    saveRows(list => list.map(r => (r.RowID === id ? change(r) : r)), message)

  async function uploadAndScan(files: File[], onProgress: (n: number) => void) {
    const before = rows?.length ?? 0
    for (const [i, file] of files.entries()) {
      onProgress(i + 1)
      const bytes = new Uint8Array(await file.arrayBuffer())
      await gh.putFile(`incoming/${uploadName(file.name)}`, encodeBase64Bytes(bytes), 'Upload a scan from the page')
    }
    onProgress(0)
    if (!(await scan.run())) return
    const list = await load()
    const added = list.length - before
    scan.setJob({ state: 'done', message: added > 0
      ? `Added ${added} ${added === 1 ? 'form' : 'forms'}. Look them over below, then Check.`
      : 'No new forms. These PDFs were already scanned before.' })
  }

  async function check() {
    setPostMode('check')
    if (!(await post.run({ inputs: { mode: 'check', issued_by: '' } }))) return
    await load()
    post.setJob({ state: 'idle' })
  }

  async function postAll() {
    setPostMode('post')
    const waitingIds = new Set((rows ?? []).filter(isWaiting).map(r => r.RowID))
    if (!(await post.run({ inputs: { mode: 'post', issued_by: issuedBy } }))) { await load().catch(() => {}); return }
    const list = await load()
    const done = list.filter(r => waitingIds.has(r.RowID))
    const posted = done.filter(r => r.Status === 'Posted').length
    const other = done.filter(r => r.Status && r.Status !== 'Posted').length
    post.setJob({ state: 'done', message: `Posted ${posted} ${posted === 1 ? 'issue' : 'issues'} to Llumin as ${issuedBy}.`
      + (other ? ` ${other} need attention; see below.` : '') })
  }

  const logOut = () => {
    if (confirm('Log out on this computer? You can sign in again any time.')) { disconnect(); location.reload() }
  }
  const waiting = rows?.filter(isWaiting) ?? []
  const finished = rows?.filter(r => !isWaiting(r)) ?? []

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
        {loadError && <p className="status status--error">Couldn't load the lists: {loadError}</p>}
        {saveError && <p className="status status--error">{saveError}</p>}
        <Scan job={scan.job} busy={busy} onScan={uploadAndScan} />
        {rows && (
          <Waiting
            rows={waiting} preview={preview} busy={busy} job={post.job} mode={postMode}
            issuedBy={issuedBy} setIssuedBy={setIssuedBy} canEditIssuedBy={!netIdFromEmail(email)}
            onCheck={check} onPost={postAll}
            onEdit={(id, change) => updateRow(id, change, 'Edit a form from the page')}
            onSkip={id => updateRow(id, r => ({ ...r, Status: 'Skipped', Notes: `Skipped on the page${issuedBy ? ` by ${issuedBy}` : ''}` }), 'Skip a form from the page')}
          />
        )}
        {rows && <History rows={finished} busy={busy}
          onRequeue={id => updateRow(id, r => ({ ...r, Status: '', RoutedAt: '', Notes: '' }), 'Send a form back to waiting from the page')} />}
        <Roster gh={gh} />
      </main>
    </>
  )
}
