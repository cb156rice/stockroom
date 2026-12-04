import { useMemo } from 'react'
import { Login } from './Login'
import { makeGitHub, savedToken } from './session'
import { Workbench } from './Workbench'

export function App() {
  const token = savedToken()
  const gh = useMemo(() => (token ? makeGitHub(token) : null), [token])
  return gh ? <Workbench gh={gh} /> : <Login />
}
