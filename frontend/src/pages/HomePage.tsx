import { type FormEvent, useEffect, useState, type ReactElement } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ApiError } from '../api/client'
import { pollBusinessSetupTrackingTest } from '../api/businessSetup'
import { listBusinessContexts } from '../api/businessContexts'
import { fetchIntegrationStatus } from '../api/integrations'
import { getLeadCampaignDashboard } from '../api/leadCampaigns'
import { LeadCampaignDashboard } from '../components/dashboard/LeadCampaignDashboard'
import { PageLayout } from '../components/layout/PageLayout'
import { InlineLoading } from '../components/feedback/InlineLoading'
import { useAuth } from '../hooks/useAuth'
import { useOnboardingState } from '../hooks/useOnboardingState'
import { GUEST_HANDOFF_NOTICE_KEY, GUEST_START_RESUME_KEY } from './StartFlowPage'
import { GUEST_PREVIEW_NOTICE_KEY } from './SignupWebsitePage'
import {
  hasSavedWebsite,
  isGuestCampaignHomeReady,
  isQuestionsComplete,
  isSignupComplete,
  resolveOnboardingPath,
  shouldLoadLeadCampaignDashboard,
} from '../lib/onboardingRouting'
import {
  confirmLeadCampaignBudget,
  enableLeadCampaignSlot,
  type LeadCampaignSlotName,
  type StartGateEvaluateHandoff,
} from '../api/leadCampaigns'
import { buildSetupProgressItems } from '../lib/setupProgressUi'
import type { BusinessContextDto } from '../types/api'
import type { IntegrationConnectionStatusDto } from '../api/integrations'

function resolveActiveBusinessContext(
  contexts: BusinessContextDto[],
  storedBusinessId: string | null,
  primaryBusinessId: string | null | undefined,
): BusinessContextDto | null {
  if (contexts.length === 0) return null

  const completedContexts = contexts
    .filter((ctx) => isQuestionsComplete(ctx))
    .sort(
      (a, b) =>
        Date.parse(b.questionsCompletedAt ?? b.confirmedAt ?? '') -
        Date.parse(a.questionsCompletedAt ?? a.confirmedAt ?? ''),
    )

  if (completedContexts.length > 0) {
    if (storedBusinessId) {
      const storedCompleted = completedContexts.find((ctx) => ctx.businessId === storedBusinessId)
      if (storedCompleted) return storedCompleted
    }

    if (primaryBusinessId) {
      const primaryCompleted = completedContexts.find(
        (ctx) => ctx.businessId === primaryBusinessId,
      )
      if (primaryCompleted) return primaryCompleted
    }

    return completedContexts[0]
  }

  if (storedBusinessId) {
    const storedMatch = contexts.find((ctx) => ctx.businessId === storedBusinessId)
    if (storedMatch) return storedMatch
  }

  if (primaryBusinessId) {
    const primaryMatch = contexts.find((ctx) => ctx.businessId === primaryBusinessId)
    if (primaryMatch) return primaryMatch
  }

  if (contexts.length === 1) return contexts[0]

  return null
}

function normalizeStartWebsiteUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

export function HomePage(): ReactElement {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const [websiteUrl, setWebsiteUrl] = useState('')
  const [websiteError, setWebsiteError] = useState<string | null>(null)
  const { snapshot, setBusinessId } = useOnboardingState()
  const [contextLoading, setContextLoading] = useState(false)
  const [activeContext, setActiveContext] = useState<BusinessContextDto | null | undefined>(
    undefined,
  )
  const [hasLeadCampaigns, setHasLeadCampaigns] = useState(false)
  const [dashboardChecked, setDashboardChecked] = useState(false)
  const [connections, setConnections] = useState<
    Record<string, IntegrationConnectionStatusDto | null> | null
  >(null)
  const [trackingTestResult, setTrackingTestResult] = useState<Record<string, string> | null>(
    null,
  )
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null)
  const [previewNotice, setPreviewNotice] = useState<string | null>(null)
  const [startHandoffBusy, setStartHandoffBusy] = useState(false)
  const [startHandoffError, setStartHandoffError] = useState<string | null>(null)

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(GUEST_HANDOFF_NOTICE_KEY)
      if (stored) {
        setHandoffNotice(stored)
        sessionStorage.removeItem(GUEST_HANDOFF_NOTICE_KEY)
      }
      const previewStored = sessionStorage.getItem(GUEST_PREVIEW_NOTICE_KEY)
      if (previewStored) {
        setPreviewNotice(previewStored)
        sessionStorage.removeItem(GUEST_PREVIEW_NOTICE_KEY)
      }
    } catch {
      /* ignore */
    }
  }, [user])

  useEffect(() => {
    if (!user) {
      setActiveContext(undefined)
      setDashboardChecked(false)
      setHasLeadCampaigns(false)
      setConnections(null)
      setTrackingTestResult(null)
      return
    }

    let cancelled = false
    void (async () => {
      setContextLoading(true)
      setDashboardChecked(false)
      try {
        const res = await listBusinessContexts()
        const resolved = resolveActiveBusinessContext(
          res.businessContexts,
          snapshot.businessId,
          user.primaryBusinessId,
        )
        if (!cancelled) {
          if (resolved) setBusinessId(resolved.businessId)
          setActiveContext(resolved)
          if (shouldLoadLeadCampaignDashboard(resolved)) {
            try {
              const [dashboard, integrationStatus, trackingPoll] = await Promise.all([
                getLeadCampaignDashboard(resolved!.businessId),
                fetchIntegrationStatus(resolved!.businessId),
                pollBusinessSetupTrackingTest(resolved!.businessId).catch(() => null),
              ])
              const anySlot =
                dashboard.slots.recommended != null || dashboard.slots.alternative != null
              const hasPlanBuild = dashboard.marketingAiPlanBuild != null
              setHasLeadCampaigns(anySlot || hasPlanBuild)
              setConnections(integrationStatus.connections)
              setTrackingTestResult(trackingPoll?.goals ?? null)
            } catch {
              setHasLeadCampaigns(false)
              setConnections(null)
              setTrackingTestResult(null)
            }
          } else {
            setHasLeadCampaigns(false)
            setConnections(null)
            setTrackingTestResult(null)
          }
          setDashboardChecked(true)
        }
      } catch {
        if (!cancelled) {
          setActiveContext(null)
          setDashboardChecked(true)
        }
      } finally {
        if (!cancelled) setContextLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [user, snapshot.businessId, user?.primaryBusinessId, setBusinessId])

  if (
    loading ||
    (user && (contextLoading || activeContext === undefined || !dashboardChecked))
  ) {
    return (
      <PageLayout title="Welcome">
        <InlineLoading />
      </PageLayout>
    )
  }

  function guestLoginLinkState(): {
    guestSessionToken?: string
    termsAccepted?: boolean
    from: string
  } {
    try {
      const raw = localStorage.getItem(GUEST_START_RESUME_KEY)
      if (!raw) return { from: '/login' }
      const parsed = JSON.parse(raw) as { sessionToken?: string }
      if (!parsed?.sessionToken) return { from: '/login' }
      return { from: '/login', guestSessionToken: parsed.sessionToken }
    } catch {
      return { from: '/login' }
    }
  }

  async function onStartGateHandoff(handoff: StartGateEvaluateHandoff): Promise<void> {
    if (!activeContext?.businessId || !handoff.startAllowed) return
    setStartHandoffBusy(true)
    setStartHandoffError(null)
    try {
      for (const slot of ['recommended', 'alternative'] as LeadCampaignSlotName[]) {
        const micros = handoff.proposedBudgetMicrosBySlot?.[slot]
        if (typeof micros === 'number' && micros > 0) {
          await confirmLeadCampaignBudget(activeContext.businessId, slot, micros)
        }
      }
      for (const row of handoff.slots) {
        await enableLeadCampaignSlot(activeContext.businessId, row.slot)
      }
      window.location.reload()
    } catch (err) {
      if (err instanceof ApiError) setStartHandoffError(err.message)
      else setStartHandoffError('Could not continue the start flow.')
    } finally {
      setStartHandoffBusy(false)
    }
  }

  function signedInNotices(): ReactElement | null {
    if (!handoffNotice && !previewNotice) return null
    return (
      <>
        {previewNotice ? (
          <p role="status" className="alert alert-info" style={{ marginBottom: '1rem' }}>
            {previewNotice}
          </p>
        ) : null}
        {handoffNotice ? (
          <p role="status" className="alert alert-info" style={{ marginBottom: '1rem' }}>
            {handoffNotice}
          </p>
        ) : null}
      </>
    )
  }

  if (!user) {
    const loginState = guestLoginLinkState()
    function onWebsiteSubmit(e: FormEvent): void {
      e.preventDefault()
      const normalized = normalizeStartWebsiteUrl(websiteUrl)
      if (!normalized) {
        setWebsiteError('Enter your business website link.')
        return
      }
      setWebsiteError(null)
      navigate(`/start?url=${encodeURIComponent(normalized)}`)
    }

    return (
      <PageLayout
        title="Paste your business website"
        lead="We'll read your site and show you a starter ad plan before you join."
      >
        {websiteError ? (
          <p role="alert" style={{ color: 'var(--color-danger, #b91c1c)', margin: '0 0 1rem' }}>
            {websiteError}
          </p>
        ) : null}
        <form className="form" style={{ maxWidth: '28rem' }} onSubmit={onWebsiteSubmit}>
          <div className="field">
            <label htmlFor="home-website-url">Website link</label>
            <input
              id="home-website-url"
              type="text"
              inputMode="url"
              autoComplete="url"
              placeholder="www.yourbusiness.com"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              required
            />
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary">
              Continue
            </button>
            <Link className="btn btn-secondary" to="/login" state={loginState}>
              Log in
            </Link>
          </div>
        </form>
      </PageLayout>
    )
  }

  const onboardingPath = resolveOnboardingPath(activeContext)
  if (onboardingPath) {
    return <Navigate to={onboardingPath} replace />
  }

  if (
    activeContext &&
    shouldLoadLeadCampaignDashboard(activeContext) &&
    hasLeadCampaigns
  ) {
    return (
      <PageLayout
        title={activeContext.businessName ?? 'Your campaigns'}
        lead="Monitor your lead campaigns."
      >
        {signedInNotices()}
        {startHandoffError ? (
          <p role="alert" style={{ color: 'var(--color-danger, #b91c1c)' }}>
            {startHandoffError}
          </p>
        ) : null}
        <LeadCampaignDashboard
          businessId={activeContext.businessId}
          onStartGateHandoff={(handoff) => void onStartGateHandoff(handoff)}
          startHandoffBusy={startHandoffBusy}
        />
      </PageLayout>
    )
  }

  if (
    activeContext &&
    (shouldLoadLeadCampaignDashboard(activeContext) ||
      isSignupComplete(activeContext))
  ) {
    const postCallReady = isGuestCampaignHomeReady(activeContext)
    const questionsDone = isQuestionsComplete(activeContext)
    const progress = questionsDone
      ? buildSetupProgressItems(activeContext, connections, trackingTestResult)
      : []
    const signupThankYou = isSignupComplete(activeContext) && !postCallReady && !questionsDone
    const waitingOnYou = isSignupComplete(activeContext) && !hasSavedWebsite(activeContext)
    const workingOnIt = isSignupComplete(activeContext) && !waitingOnYou && !postCallReady
    return (
      <PageLayout
        title="Thank you"
        lead={
          signupThankYou
            ? 'We will call you to finish setup.'
            : "We'll call you to take this forward."
        }
      >
        {signedInNotices()}
        {waitingOnYou ? (
          <p style={{ margin: '0 0 1rem', color: 'var(--color-muted)' }}>
            <strong>Waiting on you</strong> — finish the steps we need from you.
          </p>
        ) : null}
        {workingOnIt ? (
          <p style={{ margin: '0 0 1rem', color: 'var(--color-muted)' }}>
            <strong>We&apos;re working on it</strong> — our team is preparing your setup.
          </p>
        ) : null}
        {signupThankYou ? (
          <>
            <p style={{ margin: '0 0 1rem', color: 'var(--color-muted)' }}>
              Plan for about 30 minutes on the call.
            </p>
            <p style={{ margin: '0 0 1rem', color: 'var(--color-muted)' }}>
              Your business website and the phone you want customers to reach you on.
            </p>
            <p style={{ margin: '0 0 1rem', fontSize: '0.95rem' }}>
              <Link to="/signup/business-details">Edit your business details</Link>
            </p>
          </>
        ) : (
          <p style={{ margin: '0 0 1rem', color: 'var(--color-muted)' }}>
            An expert will call you to help finish setup.
          </p>
        )}
        {progress.length > 0 ? (
          <ul style={{ margin: '0 0 1rem', paddingLeft: '1.25rem', color: 'var(--color-muted)' }}>
            {progress.map((item) => (
              <li key={item.id}>
                {item.label}: {item.done ? 'Done' : 'Still open'}
              </li>
            ))}
          </ul>
        ) : null}
        {questionsDone ? (
          <p style={{ margin: '0 0 1rem', fontSize: '0.95rem' }}>
            <Link to="/onboarding/business" state={{ editMode: true }}>
              Change your answers
            </Link>
          </p>
        ) : null}
        <p style={{ margin: 0, fontSize: '0.95rem', color: 'var(--color-muted)' }}>
          Signed in as <strong>{user.email}</strong>.
        </p>
      </PageLayout>
    )
  }

  return (
    <PageLayout title="Welcome" lead="Let's get your account set up.">
      <div className="actions" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
        <p style={{ margin: '0 0 0.5rem', fontSize: '0.95rem', color: 'var(--color-muted)' }}>
          Signed in as <strong>{user.email}</strong>.
        </p>
        <Link className="btn btn-primary" to="/onboarding/accounts">
          Get started
        </Link>
      </div>
    </PageLayout>
  )
}
