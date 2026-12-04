import { useMemo } from 'react'
import { Home } from './Home'
import { Login } from './Login'
import { makeGitHub, savedToken } from './session'

export function App() {
  const token = savedToken()
  const gh = useMemo(() => (token ? makeGitHub(token) : null), [token])
  return gh ? <Home gh={gh} /> : <Login />
}
