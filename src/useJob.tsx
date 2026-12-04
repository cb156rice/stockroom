import { useCallback, useState } from 'react'
import { runWorkflow, type GitHub, type WorkflowRun } from './github'

export type Job =
  | { state: 'idle' }
  | { state: 'working'; run?: WorkflowRun; note?: string }
  | { state: 'done'; message: string }
  | { state: 'error'; message: string; url?: string }

/** Runs (or follows an already running) GitHub job and keeps its state for the page. */
export function useJob(gh: GitHub, workflow: string) {
  const [job, setJob] = useState<Job>({ state: 'idle' })
  const run = useCallback(async (opts: { inputs?: Record<string, string>; attachOnly?: boolean; note?: string } = {}) => {
    setJob({ state: 'working', note: opts.note })
    try {
      const r = await runWorkflow(gh, workflow, r => setJob({ state: 'working', run: r, note: opts.note }), opts)
      if (r.conclusion !== 'success') {
        setJob({ state: 'error', url: r.html_url, message: r.status !== 'completed'
          ? 'This is taking much longer than usual. Check back later.'
          : "The job didn't finish. Nothing was lost; anything it completed is saved." })
        return null
      }
      return r
    } catch (e) {
      setJob({ state: 'error', message: (e as Error).message })
      return null
    }
  }, [gh, workflow])
  return { job, setJob, run, working: job.state === 'working' }
}

export function JobStatus({ job, working: workingText }: { job: Job; working: string }) {
  if (job.state === 'working') return <p className="status">{job.run ? workingText : 'Starting…'}</p>
  if (job.state === 'done') return <p className="status status--ok">{job.message}</p>
  if (job.state === 'error') return (
    <p className="status status--error">
      {job.message} {job.url && <a href={job.url} target="_blank" rel="noreferrer">Details on GitHub</a>}
    </p>
  )
  return null
}
