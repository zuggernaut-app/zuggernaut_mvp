import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import {
  createGuestStartSession,
  getGuestStartSession,
  saveGuestStartSnapshot,
  type ClientSnapshot,
  type GuestStartSessionDto,
} from '../api/guestStart'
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

const SESSION_KEY = 'zuggernaut_guest_start_token'
const GUEST_START_FAIL =
  "We couldn't start reading that site. Try again in a moment."

type Step = 'url' | 'collecting' | 'snapshot' | 'campaign' | 'account'

function guestStartFailureMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404 || err.code === 'not_found') {
      return GUEST_START_FAIL
    }
    if (/<(!DOCTYPE|html)/i.test(err.message)) {
      return GUEST_START_FAIL
    }
    return err.message
  }
  return GUEST_START_FAIL
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

function strFromUnknown(v: unknown): string {
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (Array.isArray(v) && v[0]) return String(v[0]).trim()
  return ''
}

function mapSuggestedToForm(suggested: Record<string, unknown> | null): ClientSnapshot {
  if (!suggested) return {}
  return {
    businessName: strFromUnknown(suggested.businessName),
    primaryOffer: strFromUnknown(suggested.services),
    serviceArea: strFromUnknown(suggested.serviceAreas),
    howBuyersContact: strFromUnknown(suggested.howBuyersContact) || 'call',
  }
}

function Motif(): ReactElement {
  return (
    <svg className={styles.motif} viewBox="0 0 48 32" aria-hidden="true">
      <rect className={styles.motifBar} x="4" y="8" width="8" height="20" rx="2" />
      <rect className={styles.motifBar} x="20" y="4" width="8" height="24" rx="2" />
      <rect className={styles.motifBar} x="36" y="12" width="8" height="16" rx="2" />
    </svg>
  )
}

export function StartFlowPage(): ReactElement {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const bootstrapKeyRef = useRef<string | null>(null)
  const { register, user } = useAuth()
  const { setBusinessId } = useOnboardingState()

  const [step, setStep] = useState<Step>('collecting')
  const [session, setSession] = useState<GuestStartSessionDto | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [businessName, setBusinessName] = useState('')
  const [primaryOffer, setPrimaryOffer] = useState('')
  const [serviceArea, setServiceArea] = useState('')
  const [howBuyersContact, setHowBuyersContact] = useState('call')
  const [orderValueHint, setOrderValueHint] = useState('')
  const [jobPriceSkipped, setJobPriceSkipped] = useState(false)

  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const urlParam = searchParams.get('url') ?? ''

  const applyFormFromSession = useCallback((s: GuestStartSessionDto) => {
    const fromClient =
      s.clientSnapshot && typeof s.clientSnapshot === 'object'
        ? (s.clientSnapshot as ClientSnapshot)
        : {}
    const fromSuggested = mapSuggestedToForm(s.suggested)
    setBusinessName(fromClient.businessName ?? fromSuggested.businessName ?? '')
    setPrimaryOffer(fromClient.primaryOffer ?? fromSuggested.primaryOffer ?? '')
    setServiceArea(fromClient.serviceArea ?? fromSuggested.serviceArea ?? '')
    setHowBuyersContact(
      fromClient.howBuyersContact ?? fromSuggested.howBuyersContact ?? 'call'
    )
    if (fromClient.orderValueHint) setOrderValueHint(fromClient.orderValueHint)
    if (fromClient.jobPriceSkipped) setJobPriceSkipped(true)
  }, [])

  const failGuestStart = useCallback((websiteUrl: string, err: unknown, bootstrapKey?: string) => {
    sessionStorage.removeItem(SESSION_KEY)
    setSession(null)
    if (bootstrapKey) {
      bootstrapKeyRef.current = `failed:${bootstrapKey}`
    } else {
      bootstrapKeyRef.current = null
    }
    setStep('url')
    setUrlInput(websiteUrl)
    setError(guestStartFailureMessage(err))
  }, [])

  const beginSession = useCallback(
    async (websiteUrl: string) => {
      setError(null)
      setBusy(true)
      try {
        const created = await createGuestStartSession(websiteUrl)
        sessionStorage.setItem(SESSION_KEY, created.sessionToken)
        bootstrapKeyRef.current = normalizeUrl(websiteUrl)
        setSession(created)
        setStep(created.ready ? 'snapshot' : 'collecting')
        if (created.ready) {
          applyFormFromSession(created)
        }
      } catch (err) {
        failGuestStart(websiteUrl, err, normalizeUrl(websiteUrl))
      } finally {
        setBusy(false)
      }
    },
    [applyFormFromSession, failGuestStart]
  )

  useEffect(() => {
    if (user) {
      navigate('/', { replace: true })
      return
    }

    const storedToken = sessionStorage.getItem(SESSION_KEY)
    const normalized = urlParam ? normalizeUrl(urlParam) : ''
    const bootstrapKey = normalized || (storedToken ? `token:${storedToken}` : '')

    if (!bootstrapKey) {
      setStep('url')
      return
    }

    if (bootstrapKeyRef.current === bootstrapKey) {
      return
    }
    if (bootstrapKeyRef.current === `failed:${bootstrapKey}`) {
      return
    }

    let cancelled = false
    void (async () => {
      setBusy(true)
      try {
        if (storedToken) {
          try {
            const existing = await getGuestStartSession(storedToken)
            if (cancelled) return
            const existingUrl = normalizeUrl(existing.websiteUrl)
            if (!normalized || existingUrl === normalized) {
              bootstrapKeyRef.current = normalized || `token:${storedToken}`
              setSession(existing)
              setStep(existing.ready ? 'snapshot' : 'collecting')
              if (existing.ready) applyFormFromSession(existing)
              return
            }
          } catch (err) {
            sessionStorage.removeItem(SESSION_KEY)
            if (!normalized) {
              if (!cancelled) failGuestStart('', err, bootstrapKey)
              return
            }
          }
        }

        if (normalized) {
          await beginSession(normalized)
        }
      } catch (err) {
        if (!cancelled) failGuestStart(normalized, err, bootstrapKey)
      } finally {
        if (!cancelled) setBusy(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [user, navigate, urlParam, beginSession, applyFormFromSession, failGuestStart])

  useEffect(() => {
    if (step !== 'collecting' || !session?.sessionToken) return
    if (session.ready) {
      applyFormFromSession(session)
      setStep('snapshot')
      return
    }

    const token = session.sessionToken
    const websiteUrl = session.websiteUrl
    let pollFailures = 0
    const id = window.setInterval(() => {
      void (async () => {
        try {
          const next = await getGuestStartSession(token)
          pollFailures = 0
          setSession(next)
          if (next.ready) {
            applyFormFromSession(next)
            setStep('snapshot')
          }
        } catch (err) {
          pollFailures += 1
          if (pollFailures >= 2) {
            window.clearInterval(id)
            failGuestStart(websiteUrl, err, normalizeUrl(websiteUrl))
          }
        }
      })()
    }, 2500)

    return () => window.clearInterval(id)
  }, [step, session?.sessionToken, session?.ready, session?.websiteUrl, applyFormFromSession, failGuestStart])

  const clientSnapshot = useMemo((): ClientSnapshot => {
    return {
      businessName,
      primaryOffer,
      serviceArea,
      howBuyersContact,
      orderValueHint: jobPriceSkipped ? undefined : orderValueHint || undefined,
      jobPriceSkipped,
    }
  }, [businessName, primaryOffer, serviceArea, howBuyersContact, orderValueHint, jobPriceSkipped])

  const dailyBudgetLine = useMemo(() => {
    if (jobPriceSkipped || !orderValueHint) return null
    const n = parseInt(orderValueHint, 10)
    if (!Number.isFinite(n) || n <= 0) return null
    const daily = n >= 350 ? 42 : Math.max(10, Math.round(n * 0.12))
    return `about $${daily}/day`
  }, [jobPriceSkipped, orderValueHint])

  async function onUrlSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const normalized = normalizeUrl(urlInput)
    if (!normalized) {
      setError('Enter your business website link.')
      return
    }
    bootstrapKeyRef.current = null
    await beginSession(normalized)
  }

  async function goToCampaign(): Promise<void> {
    if (!session?.sessionToken) return
    setBusy(true)
    setError(null)
    try {
      await saveGuestStartSnapshot(session.sessionToken, clientSnapshot)
      setStep('campaign')
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not save your answers.')
    } finally {
      setBusy(false)
    }
  }

  async function onAccountSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!session?.sessionToken) return
    setError(null)
    const form = validateSignupRegisterForm({
      email,
      phone,
      websiteUrl: session.websiteUrl,
      password,
      confirmPassword,
    })
    if (!form.ok) {
      setError(form.message)
      return
    }
    setBusy(true)
    try {
      await saveGuestStartSnapshot(session.sessionToken, clientSnapshot)
      const result = await register({
        email: form.email,
        password: form.password,
        phone: form.phone,
        websiteUrl: session.websiteUrl,
        guestSessionToken: session.sessionToken,
      })
      sessionStorage.removeItem(SESSION_KEY)
      if (result.primaryBusinessId) {
        setBusinessId(result.primaryBusinessId)
      }
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (step === 'url') {
    return (
      <MarketingShell heroBackground>
        <div className={styles.collectCenter}>
          <h1>Paste your business website</h1>
          <p className="lead">We&apos;ll read your site and show you a starter ad plan before you join.</p>
          <ErrorAlert message={error} />
          <form className="form" style={{ maxWidth: '28rem', width: '100%' }} onSubmit={(e) => void onUrlSubmit(e)}>
            <div className="field">
              <label htmlFor="start-url">Website link</label>
              <input
                id="start-url"
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="www.yourbusiness.com"
                maxLength={MAX_URL_LENGTH}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                required
              />
            </div>
            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? <InlineLoading label="Starting…" /> : 'Continue'}
              </button>
            </div>
          </form>
        </div>
      </MarketingShell>
    )
  }

  if (step === 'collecting') {
    const host = session?.websiteUrl
      ? (() => {
          try {
            return new URL(session.websiteUrl).hostname.replace(/^www\./, '')
          } catch {
            return session.websiteUrl
          }
        })()
      : ''
    return (
      <MarketingShell heroBackground>
        <div className={styles.collectCenter}>
          <Motif />
          <h1>Collecting Business Intelligence</h1>
          <p className="lead">{host || 'Reading your website…'}</p>
          {busy ? <InlineLoading label="Starting…" /> : null}
          <ErrorAlert message={error} />
        </div>
      </MarketingShell>
    )
  }

  if (step === 'snapshot') {
    return (
      <MarketingShell progressStep={1} progressTotal={3} progressLabel="Step 1 of 3 — Your business">
        <h1>Does this look right?</h1>
        <p className="lead">We pulled this from your site. Edit anything that&apos;s off.</p>
        <ErrorAlert message={error} />

        <div className={styles.fieldCard}>
          <p className={styles.fieldLabel}>Business name</p>
          <input
            style={{ width: '100%', padding: '0.65rem 0.75rem' }}
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
          />
        </div>

        <div className={styles.fieldCard}>
          <p className={styles.fieldLabel}>Main service</p>
          <input
            style={{ width: '100%', padding: '0.65rem 0.75rem' }}
            value={primaryOffer}
            onChange={(e) => setPrimaryOffer(e.target.value)}
          />
        </div>

        <div className={styles.fieldCard}>
          <p className={styles.fieldLabel}>City you serve</p>
          <input
            style={{ width: '100%', padding: '0.65rem 0.75rem' }}
            value={serviceArea}
            onChange={(e) => setServiceArea(e.target.value)}
          />
        </div>

        <div className={styles.fieldCard}>
          <p className={styles.fieldLabel}>How customers reach you</p>
          <div className={styles.chips}>
            {(['call', 'form', 'both'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className={`${styles.chip} ${howBuyersContact === v ? styles.chipSelected : ''}`}
                onClick={() => setHowBuyersContact(v)}
              >
                {v === 'call' ? 'Phone call' : v === 'form' ? 'Website form' : 'Both'}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.fieldCard}>
          <div className={styles.fieldHead}>
            <p className={styles.fieldLabel}>Typical job price</p>
            {!jobPriceSkipped ? (
              <button type="button" className={styles.skipBtn} onClick={() => setJobPriceSkipped(true)}>
                Skip for now
              </button>
            ) : null}
          </div>
          {!jobPriceSkipped ? (
            <div className={styles.chips}>
              {[
                { label: 'Under $200', value: '150' },
                { label: '$200 – $500', value: '350' },
                { label: '$500 – $1,000', value: '750' },
                { label: '$1,000+', value: '1500' },
              ].map((band) => (
                <button
                  key={band.value}
                  type="button"
                  className={`${styles.chip} ${orderValueHint === band.value ? styles.chipSelected : ''}`}
                  onClick={() => setOrderValueHint(band.value)}
                >
                  {band.label}
                </button>
              ))}
            </div>
          ) : (
            <p className="lead" style={{ margin: 0, fontSize: '0.9375rem' }}>
              We won&apos;t show a daily budget until you add a typical job price.
            </p>
          )}
        </div>

        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void goToCampaign()}>
            See your ad plan
          </button>
        </div>
      </MarketingShell>
    )
  }

  if (step === 'campaign') {
    return (
      <MarketingShell progressStep={2} progressTotal={3} progressLabel="Step 2 of 3 — Your ad plan">
        <h1>Here&apos;s what we&apos;d run for you</h1>
        <p className="lead">
          Plain-language preview for{' '}
          <strong>
            {primaryOffer || 'your service'} in {serviceArea || 'your city'}
          </strong>
          .
        </p>

        <p className={styles.stat}>
          <strong>People searching each month:</strong> we&apos;ll use Google&apos;s keyword data for your market when
          your plan is saved — this preview does not show exact counts yet.
        </p>
        {dailyBudgetLine ? (
          <p className={styles.stat}>
            <strong>Starting daily ad spend:</strong> {dailyBudgetLine} while Google learns — tuned to your typical
            job.
          </p>
        ) : (
          <p className={styles.stat}>
            <strong>Daily ad spend:</strong> add a typical job price to see a starter budget. We won&apos;t guess.
          </p>
        )}
        <p className={styles.stat}>
          <strong>Before anything runs:</strong> a Google Ads expert reviews your ads. Nothing goes live until you
          approve.
        </p>
        <p className={styles.stat} style={{ background: '#f8fafc', fontSize: '0.9375rem' }}>
          Context: home-services leads often cost around <strong>$90</strong> each in the U.S. Your results will differ.
        </p>

        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setStep('account')}>
            Save plan — create account
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setStep('snapshot')}>
            Back
          </button>
        </div>
      </MarketingShell>
    )
  }

  return (
    <MarketingShell progressStep={3} progressTotal={3} progressLabel="Step 3 of 3 — Save your plan">
      <h1>Create your free account</h1>
      <p className="lead">No card needed. Payment only when you choose to launch in Google.</p>
      <div className={styles.card}>
        <button type="button" className={styles.googleBtn} disabled aria-disabled="true">
          Continue with Google
        </button>
        <form className="form" style={{ maxWidth: 'none' }} onSubmit={(e) => void onAccountSubmit(e)}>
          <ErrorAlert message={error} />
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              maxLength={MAX_EMAIL_LENGTH}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="phone">Mobile phone</label>
            <input
              id="phone"
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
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
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={PASSWORD_MAX_LENGTH}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
            {busy ? <InlineLoading label="Creating account…" /> : 'Create account'}
          </button>
        </form>
        <p style={{ textAlign: 'center', marginTop: '1rem', color: 'var(--color-muted)' }}>
          Already have an account?{' '}
          <Link to={`/login?from=${encodeURIComponent('/start')}`}>Log in</Link>
        </p>
      </div>
    </MarketingShell>
  )
}