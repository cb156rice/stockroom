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

  // Load Google's script before the click, so the browser doesn't block the sign-in window.
  useEffect(() => { if (ready) loadGoogle().catch(e => setError((e as Error).message)) }, [ready])

  async function signIn() {
    setBusy(true); setError('')
    try {
      const { email, githubToken } = await signInWithGoogle()
      await connect(githubToken, email)
      location.reload()
    } catch (e) {
      setError((e as Error).message); setBusy(false)
    }
  }

  async function useToken(e: FormEvent) {
    e.preventDefault()
    if (!token.trim()) return
    setBusy(true); setError('')
    try {
      await connect(token)
      location.reload()
    } catch (err) {
      setError((err as Error).message); setBusy(false)
    }
  }

  return (
    <main className="login">
      <div className="login__box">
        <div className="eyebrow">Rice Chemistry Stockroom</div>
        <h1 className="login__title">Stockroom issues</h1>
        {note && <p className="login__note">{note}</p>}
        {ready ? (
          <>
            <p>Sign in with your Rice Google account ({config.google.domain}). You'll stay signed in on this computer.</p>
            <button className="btn btn--primary login__google" onClick={signIn} disabled={busy}>
              {busy && !pasting ? 'Signing in…' : 'Sign in with Google'}
            </button>
          </>
        ) : (
          <p>Rice sign-in isn't set up yet. For now, sign in with a GitHub key.</p>
        )}
        {pasting ? (
          <form className="login__token" onSubmit={useToken}>
            <label className="field">
              GitHub key
              <input className="input mono" type="password" autoComplete="off" value={token}
                onChange={e => setToken(e.target.value)} placeholder="github_pat_…" />
            </label>
            <button className="btn" type="submit" disabled={busy || !token.trim()}>
              {busy ? 'Checking…' : 'Sign in with key'}
            </button>
          </form>
        ) : (
          <div className="login__other">
            <button className="link-btn" onClick={() => setPasting(true)}>Use a GitHub key instead</button>
          </div>
        )}
        {error && <p className="field__error" role="alert">{error}</p>}
      </div>
    </main>
  )
}
