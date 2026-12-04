import { useEffect, useState, type FormEvent } from 'react'
import { config } from './config'
import { googleLoginReady, loadGoogle, signInWithGoogle } from './googleLogin'
import { connect, takeLoginNote } from './session'

/** Shown until this browser is signed in. Same look as the desktop app. */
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
    <>
      <header><h1>Chemistry Stockroom Issue Reader</h1></header>
      <div className="login-wrap">
        <div className="card login-card">
          <div className="card-head"><span className="step">✓</span><h2>Sign in</h2></div>
          <div className="card-body">
            {note && <p className="note">{note}</p>}
            {ready && (
              <>
                <p>Sign in with your Rice Google account ({config.google.domain}). You'll stay signed in on this computer.</p>
                <button className="btn accent" onClick={signIn} disabled={busy}>{busy && !pasting ? 'Signing in…' : 'Sign in with Google'}</button>
              </>
            )}
            {!ready && <p>Rice sign-in isn't set up yet. For now, sign in with a GitHub key.</p>}
            {pasting ? (
              <form onSubmit={useToken} style={{ marginTop: ready ? 12 : 0 }}>
                <label htmlFor="gh-key">GitHub key</label>
                <input id="gh-key" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} placeholder="github_pat_…" />
                <button className="btn" type="submit" disabled={busy || !token.trim()} style={{ marginTop: 8 }}>{busy ? 'Checking…' : 'Sign in with key'}</button>
              </form>
            ) : (
              <button className="link-small" onClick={() => setPasting(true)}>Use a GitHub key instead</button>
            )}
            {error && <p className="err-msg" role="alert">{error}</p>}
          </div>
        </div>
      </div>
    </>
  )
}
