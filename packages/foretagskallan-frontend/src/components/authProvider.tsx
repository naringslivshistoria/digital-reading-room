import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

import * as api from '../common/api'
import type { User } from '../common/types'
import { AuthContext } from '../hooks/useAuth'

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    api
      .getMe()
      .then((me) => {
        if (!cancelled) setUser(me)
      })
      .catch((error) => console.error(error))
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    await api.login(username, password)
    const me = await api.getMe()
    if (!me) throw new api.ApiError(401, 'Not logged in after login')
    setUser(me)
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } finally {
      setUser(null)
    }
  }, [])

  const expire = useCallback(() => setUser(null), [])

  const auth = useMemo(
    () => ({ user, loading, login, logout, expire }),
    [user, loading, login, logout, expire]
  )

  return <AuthContext value={auth}>{children}</AuthContext>
}
