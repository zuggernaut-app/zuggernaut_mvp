import { type FormEvent, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  GUEST_START_RESUME_KEY,
  GUEST_HANDOFF_NOTICE_KEY,
  clearGuestStartResume,
} from './StartFlowPage'
import { GUEST_PREVIEW_NOTICE_KEY } from './SignupWebsitePage'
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

type GuestResumeState = {
  sessionToken: string
  termsAccepted?: boolean
}

function readSavedGuestResume(): GuestResumeState | null {
  try {
    const raw = localStorage.getItem(GUEST_START_RESUME_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as GuestResumeState
    if (!parsed?.sessionToken) return null
    return parsed
  } catch {
    return null
  }
}

export function LoginPage(): ReactElement {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const loginState = location.state as {
    from?: string
    sessionExpired?: boolean
    guestSessionToken?: string
    termsAccepted?: boolean
  } | null
  const fromParam = searchParams.get('from')
  const from = fromParam && fromParam.startsWith('/') ? fromParam : (loginState?.from ?? '/')
  const sessionExpired = loginState?.sessionExpired === true
  const { login } = useAuth()
  const { setBusinessId } = useOnboardingState()

  const savedResume = useMemo(() => readSavedGuestResume(), [])
  const resumeToken =
    typeof loginState?.guestSessionToken === 'string' && loginState.guestSessionToken.trim()
      ? loginState.guestSessionToken.trim()
      : savedResume?.sessionToken?.trim() ?? ''
  const needsTermsPrompt = Boolean(resumeToken) && loginState?.termsAccepted !== true

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [termsAccepted, setTermsAccepted] = useState(!needsTermsPrompt)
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

    if (resumeToken && !termsAccepted) {
      setError('You must accept the terms to attach your in-progress preview.')
      return
    }

    setBusy(true)

    try {
      const { user: loggedInUser, guestHandoff } = await login({
        email: parsed.email,
        password: parsed.password,
        ...(resumeToken && termsAccepted
          ? { guestSessionToken: resumeToken, termsAccepted: true }
          : {}),
      })
      if (loggedInUser.primaryBusinessId) {
        setBusinessId(loggedInUser.primaryBusinessId)
      }
      if (guestHandoff) {
        clearGuestStartResume()
      }
      if (guestHandoff?.status === 'preview_expired') {
        sessionStorage.setItem(
          GUEST_PREVIEW_NOTICE_KEY,
          'Your preview has expired. Enter your business website to continue.',
        )
        navigate('/signup/website', { replace: true })
        return
      }
      if (guestHandoff?.status === 'preview_not_used') {
        sessionStorage.setItem(
          GUEST_HANDOFF_NOTICE_KEY,
          'Your new preview was not used. We kept your existing business details.',
        )
        navigate('/', { replace: true })
        return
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
          {needsTermsPrompt ? (
            <div className="field" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: '0.5rem' }}>
              <input
                id="login-terms"
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                style={{ marginTop: '0.25rem' }}
              />
              <label htmlFor="login-terms" style={{ fontWeight: 400 }}>
                I agree to the{' '}
                <Link to="/terms" target="_blank" rel="noopener noreferrer">
                  Zuggernaut terms and conditions
                </Link>{' '}
                to attach my saved preview
              </label>
            </div>
          ) : null}
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <InlineLoading label="Signing in…" /> : 'Log in'}
            </button>
          </div>
        </form>
        <p style={{ textAlign: 'center', marginTop: '1rem', fontSize: '0.95rem' }}>
          <Link to="/password-reset/request">Forgot password?</Link>
        </p>
        <p style={{ textAlign: 'center', marginTop: '0.5rem', color: 'var(--color-muted)' }}>
          New here? <Link to="/start">Create an account</Link>
        </p>
      </div>
    </MarketingShell>
  )
}