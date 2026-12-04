// Who is signed in on this browser. The GitHub token comes from the private key Sheet
// (googleLogin.ts) or is pasted in by hand, and is saved in this browser until Log out, or until
// GitHub rejects it (expired or replaced), which sends everyone back to the login page.
import { config } from './config'
import { GitHub } from './github'

const TOKEN_KEY = 'stockroom:github-token'
const EMAIL_KEY = 'stockroom:signed-in-email'
const NOTE_KEY = 'stockroom:login-note'

const get = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const del = (k: string) => { try { localStorage.removeItem(k) } catch { /* ignore */ } }

export const savedToken = () => get(TOKEN_KEY)
export const signedInEmail = () => get(EMAIL_KEY)
export const makeGitHub = (token: string) => new GitHub(token, config.dataRepo.owner, config.dataRepo.name)

/** Checks the token can see the private repo and its jobs, then saves it. Throws a readable message if not. */
export async function connect(token: string, email?: string): Promise<void> {
  const gh = makeGitHub(token.trim())
  let repo: { private: boolean }
  try {
    repo = await gh.repoInfo()
  } catch {
    throw new Error(`That key can't open ${config.dataRepo.owner}/${config.dataRepo.name}. It may have expired; ask the stockroom for a new one.`)
  }
  if (!repo.private) throw new Error(`${config.dataRepo.name} is public. It holds names and funds, so make it private first.`)
  try {
    await gh.runs(config.workflows.roster, 1)
  } catch {
    throw new Error("That key can open the repo but can't run its jobs. It needs Actions: Read and write.")
  }
  localStorage.setItem(TOKEN_KEY, token.trim())
  if (email) localStorage.setItem(EMAIL_KEY, email); else del(EMAIL_KEY)
}

export function disconnect() { del(TOKEN_KEY); del(EMAIL_KEY) }

/** GitHub said the saved token is no good: log out and show the login page with a note. */
export function watchForRejectedToken() {
  let checking = false
  addEventListener('github-token-rejected', async () => {
    const token = savedToken()
    if (!token || checking) return
    // A single 401 can be a GitHub hiccup: ask once more before signing anyone out.
    checking = true
    try {
      const res = await fetch(`https://api.github.com/repos/${config.dataRepo.owner}/${config.dataRepo.name}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, cache: 'no-store',
      })
      if (res.status !== 401) return
    } catch { return } finally { checking = false }
    disconnect()
    try { sessionStorage.setItem(NOTE_KEY, 'Your sign-in expired. Sign in again to keep going.') } catch { /* ignore */ }
    location.reload()
  })
}

export function takeLoginNote(): string | null {
  try {
    const n = sessionStorage.getItem(NOTE_KEY)
    sessionStorage.removeItem(NOTE_KEY)
    return n
  } catch { return null }
}
