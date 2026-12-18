import type { User } from './types'

// Empty or unset means /api on the same host (the dev server proxies it to foretagskallan-api).
export const apiUrl = import.meta.env.VITE_API_URL || '/api'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

// The login cookie is httpOnly, so it has to follow every request
export const apiFetch = (path: string, init?: RequestInit) =>
  fetch(`${apiUrl}${path}`, { credentials: 'include', ...init })

const jsonHeaders = { 'Content-Type': 'application/json' }

export const getMe = async (): Promise<User | null> => {
  const response = await apiFetch('/auth/me')
  // 401 = not logged in, 403 = no access to Företagskällan (any more)
  if (response.status === 401 || response.status === 403) return null
  if (!response.ok) {
    throw new ApiError(response.status, 'Could not fetch the user')
  }
  return (await response.json()) as User
}

export const login = async (username: string, password: string) => {
  const response = await apiFetch('/auth/login', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ username, password }),
  })
  if (!response.ok) {
    // The message tells a locked account from one without access, both are 403
    const body = (await response.json().catch(() => null)) as {
      message?: string
    } | null
    throw new ApiError(response.status, body?.message ?? 'Login failed')
  }
}

export const logout = async () => {
  await apiFetch('/auth/logout', { method: 'POST' })
}
