// The few GitHub REST calls the page needs, made from the browser with the staff token
// (fine-grained, private data repo only: Actions read/write, Contents read, Metadata read).

export interface WorkflowRun {
  id: number
  status: string // queued, in_progress, completed…
  conclusion: string | null // success, failure, cancelled…
  created_at: string
  updated_at: string
  html_url: string
}

export class GitHubError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export class GitHub {
  private readonly token: string
  readonly owner: string
  readonly repo: string
  private readonly fetchFn: typeof fetch

  constructor(token: string, owner: string, repo: string, fetchFn: typeof fetch = (...a) => fetch(...a)) {
    this.token = token
    this.owner = owner
    this.repo = repo
    this.fetchFn = fetchFn
  }

  private async call(method: string, path: string, opts: { body?: unknown; accept?: string } = {}): Promise<Response> {
    const res = await this.fetchFn(`https://api.github.com/repos/${this.owner}/${this.repo}${path}`, {
      method,
      headers: {
        Accept: opts.accept ?? 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
    })
    if (!res.ok) {
      let msg = res.statusText
      try { msg = ((await res.json()) as { message?: string }).message ?? msg } catch { /* not JSON */ }
      // A rejected token signs this browser out (see watchForRejectedToken in session.ts).
      if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('github-token-rejected'))
      throw new GitHubError(res.status, msg)
    }
    return res
  }

  async repoInfo(): Promise<{ private: boolean }> {
    return (await this.call('GET', '')).json()
  }

  /** Starts a workflow on main. GitHub answers 204 without saying which run it started. */
  async dispatch(workflow: string): Promise<void> {
    await this.call('POST', `/actions/workflows/${workflow}/dispatches`, { body: { ref: 'main' } })
  }

  async runs(workflow: string, perPage = 10): Promise<WorkflowRun[]> {
    const res = await this.call('GET', `/actions/workflows/${workflow}/runs?per_page=${perPage}`)
    return ((await res.json()) as { workflow_runs: WorkflowRun[] }).workflow_runs
  }

  async run(id: number): Promise<WorkflowRun> {
    return (await this.call('GET', `/actions/runs/${id}`)).json()
  }

  /** A text file from main, or null if it doesn't exist yet. */
  async fileText(path: string): Promise<string | null> {
    try {
      const res = await this.call('GET', `/contents/${path}?ref=main`, { accept: 'application/vnd.github.raw+json' })
      return await res.text()
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null
      throw e
    }
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export const isActive = (r: WorkflowRun) => r.status !== 'completed'

/**
 * Starts a workflow and follows it to the end. If one is already running, follows that one instead
 * of starting a second. Calls onRun as soon as the run is known.
 */
export async function runWorkflow(
  gh: GitHub, workflow: string, onRun: (r: WorkflowRun) => void, timeoutMs = 30 * 60_000,
): Promise<WorkflowRun> {
  const existing = (await gh.runs(workflow, 5)).find(isActive)
  let run = existing
  if (!run) {
    const startedAt = Date.now() - 15_000 // allow for clock differences
    await gh.dispatch(workflow)
    for (let i = 0; i < 30 && !run; i++) {
      await sleep(2000)
      run = (await gh.runs(workflow, 5)).find(r => Date.parse(r.created_at) >= startedAt)
    }
    if (!run) throw new Error("GitHub didn't start the job. Try again in a minute.")
  }
  onRun(run)
  const end = Date.now() + timeoutMs
  while (isActive(run) && Date.now() < end) {
    await sleep(5000)
    run = await gh.run(run.id)
    onRun(run)
  }
  return run
}
