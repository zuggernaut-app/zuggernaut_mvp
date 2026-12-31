import { type FormEvent, useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import { ErrorAlert } from '../components/feedback/ErrorAlert'
import { InlineLoading } from '../components/feedback/InlineLoading'
import { MarketingShell } from '../components/layout/MarketingShell'
import styles from '../components/layout/MarketingShell.module.css'
import { useAuth } from '../hooks/useAuth'
import { useOnboardingState } from '../hooks/useOnboardingState'
import {
  MAX_EMAIL_LENGTH,
  MAX_URL_LENGTH,
  PASSWORD_MAX_LENGTH,
  validateSignupRegisterForm,
} from '../utils/validation'

function normalizeUrlParam(raw: string | null): string {
  if (!raw?.trim()) return ''
  const trimmed = raw.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

export function RegisterPage(): ReactElement {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { register } = useAuth()
  const { setBusinessId } = useOnboardingState()
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [websiteUrl, setWebsiteUrl] = useState(() => normalizeUrlParam(searchParams.get('url')))
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    const form = validateSignupRegisterForm({
      email,
      phone,
      websiteUrl,
      password,
      confirmPassword,
    })
    if (!form.ok) {
      setError(form.message)
      return
    }
    setBusy(true)
    try {
      const { user } = await register({
        email: form.email,
        password: form.password,
        phone: form.phone,
        ...(form.websiteUrl !== undefined ? { websiteUrl: form.websiteUrl } : {}),
      })
      if (user.primaryBusinessId) {
        setBusinessId(user.primaryBusinessId)
      }
      navigate('/signup/business-details', { replace: true })
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <MarketingShell>
      <h1>Create your account</h1>
      <p className="lead">
        Or <Link to="/start">start with your website</Link> to see your ad plan first.
      </p>
      <div className={styles.card}>
        <form className="form" style={{ maxWidth: 'none' }} onSubmit={(e) => void onSubmit(e)}>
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
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={PASSWORD_MAX_LENGTH}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="confirmPassword">Confirm password</label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={PASSWORD_MAX_LENGTH}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="phone">Phone</label>
            <input
              id="phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="websiteUrl">Website (optional)</label>
            <input
              id="websiteUrl"
              name="websiteUrl"
              type="text"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              placeholder="www.yoursite.com"
              maxLength={MAX_URL_LENGTH}
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
            />
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <InlineLoading label="Saving…" /> : 'Continue'}
            </button>
          </div>
        </form>
        <p style={{ textAlign: 'center', marginTop: '1rem', color: 'var(--color-muted)' }}>
          <Link to="/login">Already have an account?</Link>
        </p>
      </div>
    </MarketingShell>
  )
}