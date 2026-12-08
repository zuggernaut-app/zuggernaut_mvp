import { type FormEvent, useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import { ErrorAlert } from '../components/feedback/ErrorAlert'
import { InlineLoading } from '../components/feedback/InlineLoading'
import { MarketingShell } from '../components/layout/MarketingShell'
import styles from '../components/layout/MarketingShell.module.css'
import { useAuth } from '../hooks/useAuth'
import { useOnboardingState } from '../hooks/useOnboardingState'
import {
  MAX_EMAIL_LENGTH,
  PASSWORD_MAX_LENGTH,
  validateLoginForm,
} from '../utils/validation'

export function LoginPage(): ReactElement {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const loginState = location.state as { from?: string; sessionExpired?: boolean } | null
  const fromParam = searchParams.get('from')
  const from = fromParam && fromParam.startsWith('/') ? fromParam : (loginState?.from ?? '/')
  const sessionExpired = loginState?.sessionExpired === true
  const { login } = useAuth()
  const { setBusinessId } = useOnboardingState()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)

    const parsed = validateLoginForm(email, password)
    if (!parsed.ok) {
      setError(parsed.message)
      return
    }

    setBusy(true)
    try {
      const loggedInUser = await login(parsed.email, parsed.password)
      if (loggedInUser.primaryBusinessId) {
        setBusinessId(loggedInUser.primaryBusinessId)
      }
      navigate(from, { replace: true })
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <MarketingShell>
      <h1>Log in</h1>
      <p className="lead">Use the email and password you registered with.</p>
      <div className={styles.card}>
        <form className="form" style={{ maxWidth: 'none' }} onSubmit={(e) => void onSubmit(e)}>
          {sessionExpired ? (
            <div className="alert alert-info" style={{ marginBottom: '1rem' }}>
              Your session expired. Sign in again.
            </div>
          ) : null}
          <ErrorAlert message={error} />
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={MAX_EMAIL_LENGTH}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              maxLength={PASSWORD_MAX_LENGTH}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <InlineLoading label="Signing in…" /> : 'Log in'}
            </button>
          </div>
        </form>
        <p style={{ textAlign: 'center', marginTop: '1rem', color: 'var(--color-muted)' }}>
          New here? <Link to="/start">Create an account</Link>
        </p>
      </div>
    </MarketingShell>
  )
}