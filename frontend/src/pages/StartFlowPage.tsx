import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { GuestHandoffDto } from '../api/auth'
import { GUEST_PREVIEW_NOTICE_KEY } from './SignupWebsitePage'

export const GUEST_HANDOFF_NOTICE_KEY = 'zuggernaut_guest_handoff_notice'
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

export const GUEST_START_RESUME_KEY = 'zuggernaut_guest_start_resume'
const RESUME_KEY = GUEST_START_RESUME_KEY
const LEGACY_SESSION_KEY = 'zuggernaut_guest_start_token'
const GUEST_SESSION_TTL_MS = 48 * 60 * 60 * 1000
const GUEST_START_FAIL =
  "We couldn't start reading that site. Try again in a moment."
const COLLECT_CONTINUE_MS = 20_000
const COLLECT_STOP_POLL_MS = 60_000

type Step = 'url' | 'collecting' | 'snapshot' | 'campaign' | 'account'

type GuestResumeState = {
  sessionToken: string
  websiteUrl: string
  expiresAt: number
  step: Step
  businessName: string
  primaryOffer: string
  serviceArea: string
  howBuyersContact: string | null
  orderValueHint: string
  jobPriceSkipped: boolean
}

export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    parsed.hostname = parsed.hostname.toLowerCase()
    return parsed.href
  } catch {
    return withScheme
  }
}

export function normalizeGuestResumeUrl(a: string, b: string): boolean {
  return normalizeUrl(a) === normalizeUrl(b)
}

export function clearGuestStartResume(): void {
  clearGuestResume()
}

function strFromUnknown(v: unknown): string {
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (Array.isArray(v) && v[0]) return String(v[0]).trim()
  return ''
}

export function mapSuggestedToForm(suggested: Record<string, unknown> | null): ClientSnapshot {
  if (!suggested) return {}
  const how = strFromUnknown(suggested.howBuyersContact)
  const price = strFromUnknown(suggested.orderValueHint)
  return {
    businessName: strFromUnknown(suggested.businessName),
    primaryOffer: strFromUnknown(suggested.services),
    serviceArea: strFromUnknown(suggested.serviceAreas),
    ...(how ? { howBuyersContact: how } : {}),
    ...(price ? { orderValueHint: price } : {}),
  }
}

export function shouldShowGuestSiteReadWarning(
  suggested: Record<string, unknown> | null | undefined,
): boolean {
  if (!suggested || typeof suggested !== 'object') return false
  if (suggested.manualFallback === true) return true
  const form = mapSuggestedToForm(suggested)
  const hasName = Boolean(form.businessName?.trim())
  const hasService = Boolean(form.primaryOffer?.trim())
  const hasCity = Boolean(form.serviceArea?.trim())
  return !hasName && !hasService && !hasCity
}

function readResume(): GuestResumeState | null {
  try {
    const raw = localStorage.getItem(RESUME_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as GuestResumeState
    if (!parsed?.sessionToken || !parsed.expiresAt) return null
    if (parsed.expiresAt <= Date.now()) {
      localStorage.removeItem(RESUME_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function clearGuestResume(): void {
  localStorage.removeItem(RESUME_KEY)
  sessionStorage.removeItem(LEGACY_SESSION_KEY)
}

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

function siteDisplayName(websiteUrl: string | undefined): string {
  if (!websiteUrl) return ''
  try {
    return new URL(websiteUrl).hostname.replace(/^www\./, '')
  } catch {
    return websiteUrl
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
  const { register, user, loading: authLoading } = useAuth()
  const { setBusinessId } = useOnboardingState()

  const [step, setStep] = useState<Step>('url')
  const [session, setSession] = useState<GuestStartSessionDto | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [collectingCanContinue, setCollectingCanContinue] = useState(false)
  const [collectingPollingStopped, setCollectingPollingStopped] = useState(false)

  const [businessName, setBusinessName] = useState('')
  const [primaryOffer, setPrimaryOffer] = useState('')
  const [serviceArea, setServiceArea] = useState('')
  const [howBuyersContact, setHowBuyersContact] = useState<string | null>(null)
  const [orderValueHint, setOrderValueHint] = useState('')
  const [jobPriceSkipped, setJobPriceSkipped] = useState(false)

  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [termsAccepted, setTermsAccepted] = useState(false)

  const urlParam = searchParams.get('url') ?? ''
  const resumeExpiresAtRef = useRef<number>(Date.now() + GUEST_SESSION_TTL_MS)

  const applyFormFromSession = useCallback((s: GuestStartSessionDto) => {
    const fromClient =
      s.clientSnapshot && typeof s.clientSnapshot === 'object'
        ? (s.clientSnapshot as ClientSnapshot)
        : {}
    const fromSuggested = mapSuggestedToForm(s.suggested)
    setBusinessName(fromClient.businessName ?? fromSuggested.businessName ?? '')
    setPrimaryOffer(fromClient.primaryOffer ?? fromSuggested.primaryOffer ?? '')
    setServiceArea(fromClient.serviceArea ?? fromSuggested.serviceArea ?? '')
    const contactFromClient =
      typeof fromClient.howBuyersContact === 'string' && fromClient.howBuyersContact.trim()
        ? fromClient.howBuyersContact.trim()
        : ''
    const contactFromSuggested = fromSuggested.howBuyersContact?.trim()
      ? fromSuggested.howBuyersContact.trim()
      : ''
    setHowBuyersContact(contactFromClient || contactFromSuggested || null)
    if (fromClient.orderValueHint) {
      setOrderValueHint(fromClient.orderValueHint)
    } else if (fromSuggested.orderValueHint) {
      setOrderValueHint(fromSuggested.orderValueHint)
    }
    if (fromClient.jobPriceSkipped) setJobPriceSkipped(true)
  }, [])

  const applyResumeForm = useCallback((resume: GuestResumeState) => {
    setBusinessName(resume.businessName)
    setPrimaryOffer(resume.primaryOffer)
    setServiceArea(resume.serviceArea)
    setHowBuyersContact(resume.howBuyersContact)
    setOrderValueHint(resume.orderValueHint)
    setJobPriceSkipped(resume.jobPriceSkipped)
  }, [])

  const persistResume = useCallback(
    (overrides?: Partial<GuestResumeState>) => {
      if (!session?.sessionToken) return
      const payload: GuestResumeState = {
        sessionToken: session.sessionToken,
        websiteUrl: session.websiteUrl,
        expiresAt: resumeExpiresAtRef.current,
        step,
        businessName,
        primaryOffer,
        serviceArea,
        howBuyersContact,
        orderValueHint,
        jobPriceSkipped,
        ...overrides,
      }
      localStorage.setItem(RESUME_KEY, JSON.stringify(payload))
    },
    [
      session?.sessionToken,
      session?.websiteUrl,
      step,
      businessName,
      primaryOffer,
      serviceArea,
      howBuyersContact,
      orderValueHint,
      jobPriceSkipped,
    ]
  )

  const failGuestStart = useCallback((websiteUrl: string, err: unknown, bootstrapKey?: string) => {
    clearGuestResume()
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

  const resetCollectingTimers = useCallback(() => {
    setCollectingCanContinue(false)
    setCollectingPollingStopped(false)
  }, [])

  const goToSnapshotFromCollecting = useCallback(() => {
    if (session) {
      applyFormFromSession(session)
    }
    setStep('snapshot')
    persistResume({ step: 'snapshot' })
  }, [session, applyFormFromSession, persistResume])

  const beginSession = useCallback(
    async (websiteUrl: string) => {
      setError(null)
      setBusy(true)
      resetCollectingTimers()
      try {
        const created = await createGuestStartSession(websiteUrl)
        resumeExpiresAtRef.current = Date.now() + GUEST_SESSION_TTL_MS
        bootstrapKeyRef.current = normalizeUrl(websiteUrl)
        setSession(created)
        const nextStep: Step = created.ready ? 'snapshot' : 'collecting'
        setStep(nextStep)
        if (created.ready) {
          applyFormFromSession(created)
        }
        localStorage.setItem(
          RESUME_KEY,
          JSON.stringify({
            sessionToken: created.sessionToken,
            websiteUrl: created.websiteUrl,
            expiresAt: resumeExpiresAtRef.current,
            step: nextStep,
            businessName: '',
            primaryOffer: '',
            serviceArea: '',
            howBuyersContact: null,
            orderValueHint: '',
            jobPriceSkipped: false,
          } satisfies GuestResumeState)
        )
        sessionStorage.removeItem(LEGACY_SESSION_KEY)
      } catch (err) {
        failGuestStart(websiteUrl, err, normalizeUrl(websiteUrl))
      } finally {
        setBusy(false)
      }
    },
    [applyFormFromSession, failGuestStart, resetCollectingTimers]
  )

  useEffect(() => {
    if (authLoading) {
      return
    }
    if (user) {
      navigate('/', { replace: true })
      return
    }

    const legacyToken = sessionStorage.getItem(LEGACY_SESSION_KEY)
    if (legacyToken) {
      sessionStorage.removeItem(LEGACY_SESSION_KEY)
      const existingResume = readResume()
      if (!existingResume) {
        localStorage.setItem(
          RESUME_KEY,
          JSON.stringify({
            sessionToken: legacyToken,
            websiteUrl: '',
            expiresAt: Date.now() + GUEST_SESSION_TTL_MS,
            step: 'collecting',
            businessName: '',
            primaryOffer: '',
            serviceArea: '',
            howBuyersContact: null,
            orderValueHint: '',
            jobPriceSkipped: false,
          } satisfies GuestResumeState)
        )
      }
    }

    const resume = readResume()
    const storedToken = resume?.sessionToken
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
            if (!normalized || normalizeGuestResumeUrl(existing.websiteUrl, normalized)) {
              bootstrapKeyRef.current = normalized || `token:${storedToken}`
              resumeExpiresAtRef.current =
                resume?.expiresAt ?? Date.now() + GUEST_SESSION_TTL_MS
              setSession(existing)

              const resumeStep = resume?.step
              const canRestoreStep =
                resumeStep &&
                resume.sessionToken === existing.sessionToken &&
                (resumeStep === 'snapshot' ||
                  resumeStep === 'campaign' ||
                  resumeStep === 'account' ||
                  (resumeStep === 'collecting' && !existing.ready))

              if (canRestoreStep) {
                setStep(resumeStep)
                applyResumeForm(resume)
              } else if (existing.ready) {
                setStep('snapshot')
                applyFormFromSession(existing)
              } else {
                resetCollectingTimers()
                setStep('collecting')
              }
              return
            }
          } catch (err) {
            clearGuestResume()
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
  }, [
    authLoading,
    user,
    navigate,
    urlParam,
    beginSession,
    applyFormFromSession,
    applyResumeForm,
    failGuestStart,
    resetCollectingTimers,
  ])

  useEffect(() => {
    if (step !== 'collecting' || !session?.sessionToken) return
    if (session.ready) {
      applyFormFromSession(session)
      setStep('snapshot')
      persistResume({ step: 'snapshot' })
      return
    }

    const token = session.sessionToken
    const websiteUrl = session.websiteUrl
    let pollFailures = 0
    let gotResponse = false

    const id = window.setInterval(() => {
      if (collectingPollingStopped) return
      void (async () => {
        try {
          const next = await getGuestStartSession(token)
          gotResponse = true
          pollFailures = 0
          setSession(next)
          if (next.ready) {
            window.clearInterval(id)
            applyFormFromSession(next)
            setStep('snapshot')
            persistResume({ step: 'snapshot' })
          }
        } catch (err) {
          pollFailures += 1
          if (!gotResponse && pollFailures >= 2) {
            window.clearInterval(id)
            failGuestStart(websiteUrl, err, normalizeUrl(websiteUrl))
          }
        }
      })()
    }, 2500)

    return () => window.clearInterval(id)
  }, [
    step,
    session?.sessionToken,
    session?.ready,
    session?.websiteUrl,
    collectingPollingStopped,
    applyFormFromSession,
    failGuestStart,
    persistResume,
  ])

  useEffect(() => {
    if (step !== 'collecting') return
    setCollectingCanContinue(false)
    setCollectingPollingStopped(false)
    const continueTimer = window.setTimeout(() => setCollectingCanContinue(true), COLLECT_CONTINUE_MS)
    const stopPollTimer = window.setTimeout(() => setCollectingPollingStopped(true), COLLECT_STOP_POLL_MS)
    return () => {
      window.clearTimeout(continueTimer)
      window.clearTimeout(stopPollTimer)
    }
  }, [step])

  useEffect(() => {
    if (!session?.sessionToken) return
    persistResume()
  }, [session?.sessionToken, persistResume])

  const clientSnapshot = useMemo((): ClientSnapshot => {
    const snap: ClientSnapshot = {
      businessName,
      primaryOffer,
      serviceArea,
      orderValueHint: jobPriceSkipped ? undefined : orderValueHint || undefined,
      jobPriceSkipped,
    }
    if (howBuyersContact) {
      snap.howBuyersContact = howBuyersContact
    }
    return snap
  }, [businessName, primaryOffer, serviceArea, howBuyersContact, orderValueHint, jobPriceSkipped])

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
      persistResume({ step: 'campaign' })
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not save your answers.')
    } finally {
      setBusy(false)
    }
  }

  function navigateAfterGuestAuth(guestHandoff?: GuestHandoffDto): void {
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
    }
    navigate('/', { replace: true })
  }

  if (authLoading) {
    return (
      <MarketingShell heroBackground>
        <div className={styles.collectCenter}>
          <InlineLoading label="Loading…" />
        </div>
      </MarketingShell>
    )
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
      termsAccepted,
    })
    if (!form.ok) {
      setError(form.message)
      return
    }
    setBusy(true)
    try {
      try {
        await saveGuestStartSnapshot(session.sessionToken, clientSnapshot)
      } catch (snapErr) {
        if (!(snapErr instanceof ApiError && (snapErr.status === 404 || snapErr.code === 'not_found'))) {
          throw snapErr
        }
      }
      const { user: registeredUser, guestHandoff } = await register({
        email: form.email,
        password: form.password,
        phone: form.phone,
        websiteUrl: session.websiteUrl,
        guestSessionToken: session.sessionToken,
        termsAccepted: true,
      })
      clearGuestResume()
      if (registeredUser.primaryBusinessId) {
        setBusinessId(registeredUser.primaryBusinessId)
      }
      navigateAfterGuestAuth(guestHandoff)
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
                type="text"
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
    const siteName = siteDisplayName(session?.websiteUrl)
    return (
      <MarketingShell heroBackground>
        <div className={styles.collectCenter}>
          <Motif />
          <h1>{siteName || 'Your website'}</h1>
          <p className="lead">We&apos;re reading your site so we can suggest your ad plan.</p>
          {busy ? <InlineLoading label="Starting…" /> : null}
          <ErrorAlert message={error} />
          {collectingCanContinue ? (
            <div className="actions" style={{ marginTop: '1.25rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => goToSnapshotFromCollecting()}
              >
                Continue
              </button>
            </div>
          ) : null}
        </div>
      </MarketingShell>
    )
  }

  if (step === 'snapshot') {
    const showReadWarning = shouldShowGuestSiteReadWarning(session?.suggested)
    return (
      <MarketingShell progressStep={1} progressTotal={3} progressLabel="Step 1 of 3 — Your business">
        <h1>Does this look right?</h1>
        <p className="lead">We pulled this from your site. Edit anything that&apos;s off.</p>
        {showReadWarning ? (
          <p className="lead" role="status">
            We couldn&apos;t read your site, fill this in.
          </p>
        ) : null}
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
                aria-pressed={howBuyersContact === v}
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
          ) : null}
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
        <p className={styles.stat}>
          <strong>Daily ad spend:</strong> We&apos;ll recommend your daily budget after the call.
        </p>
        <p className={styles.stat}>
          <strong>Before anything runs:</strong> a Google Ads expert reviews your ads. Nothing goes live until you
          approve.
        </p>
        <p className={styles.stat} style={{ background: '#f8fafc', fontSize: '0.9375rem' }}>
          Context: home-services leads often cost around <strong>$90</strong> each in the U.S. Your results will differ.
        </p>

        <div className="actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setStep('account')
              persistResume({ step: 'account' })
            }}
          >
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
            <label htmlFor="confirm-password">Confirm password</label>
            <input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={PASSWORD_MAX_LENGTH}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <div className="field" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: '0.5rem' }}>
            <input
              id="start-terms"
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              style={{ marginTop: '0.25rem' }}
            />
            <label htmlFor="start-terms" style={{ fontWeight: 400 }}>
              I agree to the{' '}
              <Link to="/terms" target="_blank" rel="noopener noreferrer">
                Zuggernaut terms and conditions
              </Link>
            </label>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
            {busy ? <InlineLoading label="Creating account…" /> : 'Create account'}
          </button>
        </form>
        <p style={{ textAlign: 'center', marginTop: '1rem', color: 'var(--color-muted)' }}>
          Already have an account?{' '}
          <Link
            to={`/login?from=${encodeURIComponent('/start')}`}
            state={{
              guestSessionToken: session?.sessionToken,
              termsAccepted,
            }}
            onClick={(e) => {
              if (!termsAccepted) {
                e.preventDefault()
                setError('You must accept the terms to continue.')
              }
            }}
          >
            Log in
          </Link>
        </p>
      </div>
    </MarketingShell>
  )
}