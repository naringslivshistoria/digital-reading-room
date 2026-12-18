import { Navigate, Outlet } from 'react-router'

import { useAuth } from '../hooks/useAuth'

// Pages that need a logged-in user. Others are sent to the login page.
export const RequireAuth = () => {
  const { user, loading } = useAuth()
  if (loading) return null
  return user ? <Outlet /> : <Navigate to="/logga-in" replace />
}

// The login pages. A logged-in user stays inside the service.
export const PublicOnly = () => {
  const { user, loading } = useAuth()
  if (loading) return null
  return user ? <Navigate to="/" replace /> : <Outlet />
}
