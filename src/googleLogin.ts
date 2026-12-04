// "Sign in with Google" for the stockroom issues page.
//
// The GitHub token lives in one cell (A1) of a private Google Sheet that's shared only with the
// stockroom staff. Signing in with a Rice Google account lets the browser read that cell; Google
// decides who can read it, so the check can't be skipped in the browser. Nothing secret ships in
// this code: the client ID and Sheet ID are public identifiers.
//
// Uses Google Identity Services (the "token" flow), which needs no server.
import { config } from './config'

const GIS_SRC = 'https://accounts.google.com/gsi/client'
const SCOPES = 'openid email https://www.googleapis.com/auth/spreadsheets.readonly'

interface TokenResponse { access_token?: string; error?: string; error_description?: string }
interface TokenClient { requestAccessToken(o?: { prompt?: string; login_hint?: string }): void }
interface GoogleOAuth2 {
  initTokenClient(o: {
    client_id: string
    scope: string
    hd?: string
    callback: (r: TokenResponse) => void
    error_callback?: (e: { type: string }) => void
  }): TokenClient
}
declare global { interface Window { google?: { accounts: { oauth2: GoogleOAuth2 } } } }

export const googleLoginReady = () => !!(config.google.clientId && config.google.sheetId)

let loading: Promise<void> | null = null
/** Loads Google's sign-in script once. Call it early so the popup opens right on the click. */
export function loadGoogle(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = GIS_SRC
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => { loading = null; reject(new Error("Couldn't load Google sign-in. Check the internet connection and try again.")) }
    document.head.appendChild(s)
  })
  return loading
}

/** Opens Google's sign-in popup and resolves with a short-lived Google access token. */
function askGoogle(loginHint?: string): Promise<string> {
  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) return Promise.reject(new Error('Google sign-in is still loading. Try again in a moment.'))
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: config.google.clientId,
      scope: SCOPES,
      hd: config.google.domain,
      callback: r => r.access_token ? resolve(r.access_token) : reject(new Error(r.error_description || r.error || 'Google sign-in failed.')),
      error_callback: e => reject(new Error(e.type === 'popup_closed' ? 'The Google window was closed before signing in.'
        : e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window. Allow pop-ups for this site and try again.'
        : 'Google sign-in failed.')),
    })
    client.requestAccessToken({ prompt: '', login_hint: loginHint })
  })
}

async function googleGet<T>(url: string, accessToken: string): Promise<{ status: number; body: T | null }> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' })
  let body: T | null = null
  try { body = await res.json() as T } catch { /* not JSON */ }
  return { status: res.status, body }
}

/**
 * Signs in with Google and returns the person's email and the GitHub token from the Sheet.
 * Throws with a message meant for the person signing in.
 */
export async function signInWithGoogle(loginHint?: string): Promise<{ email: string; githubToken: string }> {
  await loadGoogle()
  const accessToken = await askGoogle(loginHint)

  const who = await googleGet<{ email?: string; email_verified?: boolean; hd?: string }>('https://openidconnect.googleapis.com/v1/userinfo', accessToken)
  const email = who.body?.email?.toLowerCase() ?? ''
  const domain = config.google.domain
  if (!email || who.body?.email_verified === false) throw new Error("Google didn't share which account you signed in with. Try again.")
  if (!email.endsWith('@' + domain)) throw new Error(`Sign in with your ${domain} account. ${email} isn't one.`)

  const cell = await googleGet<{ values?: string[][]; error?: { message?: string } }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.google.sheetId)}/values/A1`, accessToken)
  if (cell.status === 403 || cell.status === 404) {
    throw new Error(`${email} doesn't have access yet. Ask the stockroom to share the "Stockroom issues key" sheet with you.`)
  }
  if (cell.status !== 200) throw new Error(`Google error ${cell.status}: ${cell.body?.error?.message ?? 'could not read the key sheet.'}`)
  const githubToken = cell.body?.values?.[0]?.[0]?.trim() ?? ''
  if (!githubToken) throw new Error('The key sheet is empty. Paste the GitHub token into cell A1.')
  return { email, githubToken }
}
