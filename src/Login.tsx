import { useEffect, useState, type FormEvent } from 'react'
import { config } from './config'
import { googleLoginReady, loadGoogle, signInWithGoogle } from './googleLogin'
import { connect, takeLoginNote } from './session'

/** Shown until this browser is signed in. */
export function Login() {
  const ready = googleLoginReady()
  const [note] = useState(takeLoginNote)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pasting, setPasting] = useState(!ready)
  const [token, setToken] = useState('')

  useEffect(() => { if (ready) loadGoogle().catch(e => setError((e as Error).message)) }, [ready])

  async function signIn() {
    setBusy(true); setError('')
    try {
      const { email, githubToken } = await signInWithGoogle()
      await connect(githubToken, email)
      location.reload()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }

  async function useToken(e: FormEvent) {
    e.preventDefault()
    if (!token.trim()) return
    setBusy(true); setError('')
    try { await connect(token); location.reload() } catch (err) { setError((err as Error).message); setBusy(false) }
  }

  return (
    <div className="app">
      <main className="login">
        <div className="login__card">
          <img className="login__logo" src={`${import.meta.env.BASE_URL}favicon.png`} alt="" />
          <h1>Stockroom Issue Reader</h1>
          <p>Scan dry ice and LN2 request forms and post them to Llumin. For Rice Chemistry stockroom staff.</p>
          {note && <p className="login__note">{note}</p>}
          {ready && (
            <button className="btn btn--primary btn--block" onClick={signIn} disabled={busy}>
              {busy && !pasting ? 'Signing in…' : `Sign in with Google (${config.google.domain})`}
            </button>
          )}
          {ready && pasting && <div className="login__or">or</div>}
          {!ready && <p>Rice sign-in isn't set up yet. For now, sign in with the GitHub key you were given.</p>}
          {pasting ? (
            <form onSubmit={useToken}>
              <label className="field-label" htmlFor="gh-key">GitHub key</label>
              <input id="gh-key" className="input mono" type="password" autoComplete="off" value={token}
                onChange={e => setToken(e.target.value)} placeholder="github_pat_…" />
              <button className={`btn btn--block${ready ? '' : ' btn--primary'}`} type="submit" disabled={busy || !token.trim()}>
                {busy ? 'Checking…' : 'Sign in'}
              </button>
            </form>
          ) : (
            <button className="link" onClick={() => setPasting(true)}>Use a GitHub key instead</button>
          )}
          {error && <p className="login__err" role="alert">{error}</p>}
        </div>
      </main>
    </div>
  )
}
