import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation } from 'react-router'

import {
  bodyM,
  displayS,
  primaryButton,
  textLink,
} from '../../components/styles'
import { TextField } from '../../components/textField'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { emailError } from './validation'

export const ForgotPage = () => {
  useDocumentTitle('Glömt lösenord')
  const location = useLocation()
  // The email already typed on the login page follows along
  const fromLogin = (location.state as { email?: string } | null)?.email ?? ''

  const [email, setEmail] = useState(fromLogin)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const emailRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (location.key !== 'default') emailRef.current?.focus()
  }, [location.key])

  const onChange = (value: string) => {
    setEmail(value)
    if (error) setError(emailError(value))
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setStatus('')
    const found = emailError(email)
    setError(found)
    if (found) {
      emailRef.current?.focus()
      return
    }
    // TODO: foretagskallan-api has no endpoint for password reset yet
    setStatus('Det går inte att återställa lösenordet här än.')
  }

  return (
    <section
      aria-labelledby="forgot-title"
      className="flex w-full max-w-[442px] flex-col items-center gap-4 self-center justify-self-center rounded-[32px] border border-transparent bg-container-surface-default p-10 text-center shadow-[0_1px_2px_rgba(25,23,20,0.04),0_4px_12px_rgba(25,23,20,0.05),0_16px_40px_rgba(25,23,20,0.08)] [view-transition-name:auth-card] max-md:col-start-1 max-md:row-start-2 max-sm:px-6 max-sm:py-8 sm:low-760:px-10 sm:low-760:py-8 sm:low-660:py-6 md:col-start-2 md:row-start-1 md:mx-6"
    >
      <h1
        id="forgot-title"
        className={`w-full max-w-[360px] ${displayS} max-sm:text-[28px] sm:low-660:-mb-1`}
      >
        Glömt lösenord
      </h1>
      <p className={`w-full max-w-[360px] ${bodyM}`}>
        För att skapa ett nytt lösenord behöver
        <br className="max-sm:hidden" /> du fylla i din skolmejl så vi kan
        skicka en återställningslänk till dig
      </p>

      <form
        noValidate
        onSubmit={onSubmit}
        className="flex w-full max-w-[360px] flex-col gap-2 pt-4 text-left sm:low-760:gap-1 sm:low-760:pt-0 sm:low-660:-mt-1"
      >
        <TextField
          ref={emailRef}
          id="reset-email"
          name="reset-email"
          type="email"
          label="Skolmejl"
          autoComplete="username"
          inputMode="email"
          required
          value={email}
          onChange={(event) => onChange(event.target.value)}
          error={error}
        />
        <div>
          <button type="submit" className={primaryButton}>
            Skicka återställningslänk
          </button>
        </div>
        <p
          role="status"
          aria-live="polite"
          className="text-center text-[14px] text-balance text-text-muted empty:hidden"
        >
          {status}
        </p>
      </form>

      <div className="mt-1 flex w-full max-w-[360px] justify-center">
        <Link to="/logga-in" viewTransition className={textLink}>
          Tillbaka till inloggning
        </Link>
      </div>
    </section>
  )
}
