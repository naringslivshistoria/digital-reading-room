import { createContext, useContext } from 'react'

import type { User } from '../common/types'

export interface Auth {
  user: User | null
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
  // Call when the API answers 401 or 403: the session has ended
  expire: () => void
}

export const AuthContext = createContext<Auth | null>(null)

export const useAuth = () => {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth must be used inside AuthProvider')
  return auth
}
