import { useRef, useState } from 'react'
import { JobStatus, type Job } from './useJob'

const MAX_MB = 25

export function Scan({ job, busy, onScan }: {
  job: Job; busy: boolean; onScan: (files: File[], onProgress: (n: number) => void) => Promise<void>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(0)
  const [error, setError] = useState('')

  function pick(list: FileList | null) {
    setError('')
    const all = Array.from(list ?? [])
    const pdfs = all.filter(f => f.name.toLowerCase().endsWith('.pdf'))
    const big = pdfs.filter(f => f.size > MAX_MB * 1024 * 1024)
    if (pdfs.length < all.length) setError('Only PDF files can be scanned; the others were left out.')
    if (big.length) setError(`${big.map(f => f.name).join(', ')} ${big.length === 1 ? 'is' : 'are'} over ${MAX_MB} MB. Split ${big.length === 1 ? 'it' : 'them'} and try again.`)
    setFiles(pdfs.filter(f => f.size <= MAX_MB * 1024 * 1024))
  }

  async function go() {
    setError('')
    try {
      await onScan(files, setUploading)
      setFiles([])
      if (input.current) input.current.value = ''
    } catch (e) {
      setError(`Upload failed: ${(e as Error).message}`)
    } finally {
      setUploading(0)
    }
  }

  return (
    <section className="card panel">
      <div className="panel__head">
        <div>
          <h2 className="h2">1. Scan forms</h2>
          <p className="muted">Choose the scanned PDFs. Each form in them becomes a row below. A PDF that was scanned before is skipped.</p>
        </div>
      </div>
      <div className="scan__pick">
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple disabled={busy || uploading > 0}
          onChange={e => pick(e.target.files)} />
        <button className="btn btn--primary" onClick={go} disabled={!files.length || busy || uploading > 0}>
          {files.length > 1 ? `Upload and scan ${files.length} PDFs` : 'Upload and scan'}
        </button>
      </div>
      {uploading > 0 && <p className="status">Uploading {uploading} of {files.length}…</p>}
      {uploading === 0 && <JobStatus job={job} working="Reading the forms with Claude. This takes about 20 seconds per PDF." />}
      {error && <p className="status status--error">{error}</p>}
    </section>
  )
}
