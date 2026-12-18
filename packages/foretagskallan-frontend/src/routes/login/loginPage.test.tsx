import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AuthProvider } from '../../components/authProvider'
import { PublicOnly, RequireAuth } from '../../components/routeGuards'
import { LoginPage } from './loginPage'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const user = { username: 'elev@skola.se', firstName: 'Elev', lastName: 'Ett' }

// A stand-in for foretagskallan-api: logged out until the login succeeds
const mockApi = (loginResponse: () => Response, startLoggedIn = false) => {
  let loggedIn = startLoggedIn
  const calls: { path: string; body?: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^\/api/, '')
      calls.push({
        path,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      if (path === '/auth/me') {
        return loggedIn ? json(200, user) : new Response(null, { status: 401 })
      }
      if (path === '/auth/login') {
        const response = loginResponse()
        loggedIn = response.ok
        return response
      }
      return new Response(null, { status: 404 })
    })
  )
  return calls
}

const renderApp = (path: string) => {
  const router = createMemoryRouter(
    [
      {
        element: <PublicOnly />,
        children: [{ path: '/logga-in', element: <LoginPage /> }],
      },
      {
        element: <RequireAuth />,
        children: [{ path: '/', element: <p>Startsidan</p> }],
      },
    ],
    { initialEntries: [path] }
  )
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  )
}

const fillAndSubmit = async (email: string, password: string) => {
  const actor = userEvent.setup()
  if (email) await actor.type(await screen.findByLabelText('Skolmejl'), email)
  if (password) {
    await actor.type(screen.getByLabelText('Lösenord för tjänsten'), password)
  }
  await actor.click(await screen.findByRole('button', { name: 'Logga in' }))
}

afterEach(() => vi.unstubAllGlobals())

describe('login', () => {
  it('sends a logged-out visitor to the login page', async () => {
    mockApi(() => json(200, {}))
    renderApp('/')
    expect(
      await screen.findByRole('heading', { name: 'Logga in' })
    ).toBeInTheDocument()
  })

  it('sends a logged-in visitor past the login page', async () => {
    mockApi(() => json(200, {}), true)
    renderApp('/logga-in')
    expect(await screen.findByText('Startsidan')).toBeInTheDocument()
  })

  it('logs in and shows the start page', async () => {
    const calls = mockApi(() => json(200, { message: 'Login successful' }))
    renderApp('/logga-in')
    await fillAndSubmit(' Elev@Skola.se', 'hemligt')
    expect(await screen.findByText('Startsidan')).toBeInTheDocument()
    expect(calls.find((call) => call.path === '/auth/login')?.body).toEqual({
      username: 'elev@skola.se',
      password: 'hemligt',
    })
  })

  it('asks for both fields before anything is sent', async () => {
    const calls = mockApi(() => json(200, {}))
    renderApp('/logga-in')
    await fillAndSubmit('', '')
    expect(
      await screen.findByText('Fyll i lösenordet för tjänsten')
    ).toBeInTheDocument()
    expect(calls.some((call) => call.path === '/auth/login')).toBe(false)
  })

  it.each([
    [401, 'Unknown user or invalid password.', 'Fel skolmejl eller lösenord'],
    [403, 'User locked.', /Kontot är låst/],
    [403, 'No access to Företagskällan.', /har inte tillgång till tjänsten/],
    [500, 'Internal Server Error', /Det gick inte att logga in just nu/],
  ])('explains a failed login (%i %s)', async (status, message, text) => {
    mockApi(() => json(status, { message }))
    renderApp('/logga-in')
    await fillAndSubmit('elev@skola.se', 'hemligt')
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByText('Startsidan')).not.toBeInTheDocument()
  })
})
