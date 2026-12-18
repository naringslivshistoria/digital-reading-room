import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation } from 'react-router'

import { ApiError } from '../../common/api'
import { EyeIcon, EyeOffIcon } from '../../components/icons'
import { bodyM, primaryButton, textLink } from '../../components/styles'
import { TextField } from '../../components/textField'
import { useAuth } from '../../hooks/useAuth'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { emailError } from './validation'

const passwordError = (value: string) =>
  value ? '' : 'Fyll i lösenordet för tjänsten'

const loginErrorText = (error: unknown) => {
  if (error instanceof ApiError && error.status === 401) {
    return 'Fel skolmejl eller lösenord'
  }
  if (error instanceof ApiError && error.status === 403) {
    return /locked/i.test(error.message)
      ? 'Kontot är låst. Be din lärare eller handledare om hjälp.'
      : 'Kontot har inte tillgång till tjänsten. Be din lärare eller handledare om hjälp.'
  }
  return 'Det gick inte att logga in just nu. Försök igen om en stund.'
}

export const LoginPage = () => {
  useDocumentTitle('Logga in')
  const { login } = useAuth()
  const location = useLocation()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({ email: '', password: '' })
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [noAccountOpen, setNoAccountOpen] = useState(false)

  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  // Coming here from another page puts the cursor in the first field, a first load does not
  useEffect(() => {
    if (location.key !== 'default') emailRef.current?.focus()
  }, [location.key])

  const validate = (nextEmail = email, nextPassword = password) => {
    const next = {
      email: emailError(nextEmail),
      password: passwordError(nextPassword),
    }
    setErrors(next)
    return next
  }

  const onEmailChange = (value: string) => {
    setEmail(value)
    if (errors.email) validate(value, password)
  }

  const onPasswordChange = (value: string) => {
    setPassword(value)
    // The eye is only shown when there is something to show
    if (!value) setShowPassword(false)
    if (errors.password) validate(email, value)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setStatus('')
    const found = validate()
    if (found.email || found.password) {
      ;(found.email ? emailRef : passwordRef).current?.focus()
      return
    }

    setBusy(true)
    try {
      // On success the route guard sends the user on to the start page
      await login(email.trim().toLowerCase(), password)
    } catch (error) {
      setStatus(loginErrorText(error))
      setBusy(false)
    }
  }

  return (
    <section
      aria-labelledby="login-title"
      className="flex w-full max-w-[442px] flex-col items-center gap-4 self-center justify-self-center rounded-[32px] border border-transparent bg-container-surface-default p-10 text-center shadow-[0_1px_2px_rgba(25,23,20,0.04),0_4px_12px_rgba(25,23,20,0.05),0_16px_40px_rgba(25,23,20,0.08)] [view-transition-name:auth-card] max-md:col-start-1 max-md:row-start-2 max-sm:px-6 max-sm:py-8 sm:max-md:low-760:px-10 sm:max-md:low-760:py-8 sm:max-md:low-660:py-6 md:col-start-2 md:row-start-1 md:mx-6 md:border-0 md:bg-transparent md:p-0 md:shadow-none"
    >
      {/* From 901 px the white box holds only the heading and the form, the links lie below it */}
      <div className="max-md:contents md:flex md:w-full md:max-w-[442px] md:flex-col md:items-center md:gap-4 md:rounded-[32px] md:bg-container-surface-default md:p-10 md:text-center md:shadow-[0_1px_2px_rgba(25,23,20,0.04),0_2px_8px_rgba(25,23,20,0.05),0_0_24px_rgba(25,23,20,0.06)]">
        <h1
          id="login-title"
          className="w-full max-w-[360px] font-sans-bold text-[28px] leading-[1.2] font-bold sm:max-md:low-660:-mb-1"
        >
          Logga in
        </h1>
        <p className={`w-full max-w-[360px] ${bodyM}`}>
          Som inloggad kan du få hjälp av AI&#8209;arkivarien att söka i arkiven
        </p>

        <form
          noValidate
          onSubmit={onSubmit}
          className="flex w-full max-w-[360px] flex-col gap-2 pt-4 text-left sm:low-760:gap-1 sm:low-760:pt-0 sm:max-md:low-660:-mt-1"
        >
          <TextField
            ref={emailRef}
            id="email"
            name="email"
            type="email"
            label="Skolmejl"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(event) => onEmailChange(event.target.value)}
            error={errors.email}
          />
          <TextField
            ref={passwordRef}
            id="password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            label="Lösenord för tjänsten"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => onPasswordChange(event.target.value)}
            error={errors.password}
            trailing={
              password && (
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-controls="password"
                  onClick={() => setShowPassword(!showPassword)}
                  className="grid size-6 flex-none place-items-center rounded-[4px] text-text-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <span className="sr-only">
                    {showPassword ? 'Dölj lösenord' : 'Visa lösenord'}
                  </span>
                  {/* The icon shows what a click does: open eye while the password is hidden */}
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              )
            }
          />
          <div>
            <button type="submit" aria-busy={busy} className={primaryButton}>
              {busy ? 'Loggar in …' : 'Logga in'}
            </button>
          </div>
          <p
            role="status"
            aria-live="polite"
            className="text-center text-[14px] text-balance text-error empty:hidden"
          >
            {status}
          </p>
        </form>
      </div>

      <div className="mt-1 flex w-full max-w-[360px] flex-col md:relative md:mt-4">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            aria-expanded={noAccountOpen}
            aria-controls="no-account-info"
            onClick={() => setNoAccountOpen(!noAccountOpen)}
            className={textLink}
          >
            Jag har inget konto
          </button>
          <Link
            to="/glomt-losenord"
            state={{ email: email.trim() }}
            viewTransition
            className={textLink}
          >
            Glömt lösenord
          </Link>
        </div>
        {/* Folds out: the height (grid 0fr to 1fr) and the opacity are animated.
            From 901 px it takes no room in the flow, so the box stands still. */}
        <div
          aria-hidden={!noAccountOpen}
          className={`grid md:absolute md:top-full md:right-0 md:left-0 ${
            noAccountOpen
              ? 'visible grid-rows-[1fr] opacity-100 [transition:grid-template-rows_.35s_cubic-bezier(.2,.7,.2,1),opacity_.3s_ease_.05s,visibility_0s]'
              : 'invisible grid-rows-[0fr] opacity-0 [transition:grid-template-rows_.35s_cubic-bezier(.2,.7,.2,1),opacity_.25s_ease,visibility_0s_linear_.35s]'
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            <p
              id="no-account-info"
              className="pt-6 text-left text-[14px] leading-normal text-text-default"
            >
              {'Be din undervisande lärare eller handledare att mejla till '}
              <a
                href="mailto:skola@naringslivshistoria.se"
                className="underline [overflow-wrap:anywhere] [text-underline-position:from-font] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                skola@naringslivshistoria.se
              </a>
              {' för att lägga till dig'}
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
