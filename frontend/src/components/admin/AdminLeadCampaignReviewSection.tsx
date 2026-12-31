import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'

import { ApiError } from '../../api/client'
import {
  adminAcceptMarketingAiPlan,
  adminApproveCampaignSlot,
  adminGetLeadCampaignWorkspace,
  adminGetMarketingAiPlanBuild,
  adminGetMarketingAiPlanReview,
  adminGetMarketingAiPlanStartGate,
  adminRegenerateCampaignSlot,
  adminRetryMarketingAiPlanBuild,
  adminSendBackMarketingAiPlan,
  adminSendBackCampaignSlot,
  adminStartOnboardingScrape,
  type AdminLeadCampaignSlot,
  type LeadCampaignSlotName,
  type MarketingAiPlanBuildRecord,
  type MarketingAiPlanReviewPlan,
  type MarketingAiPlanReviewResponse,
} from '../../api/adminLeadCampaigns'
import { ErrorAlert } from '../feedback/ErrorAlert'
import { InlineLoading } from '../feedback/InlineLoading'

interface AdminLeadCampaignReviewSectionProps {
  businessId: string
}

function formatPlaces(places: string[] | undefined): string {
  if (!Array.isArray(places) || places.length === 0) return '—'
  return places.join(', ')
}

function formatMicros(micros: number | undefined | null, currency?: string | null): string {
  if (!Number.isFinite(micros ?? NaN)) return '—'
  const amount = (micros as number) / 1_000_000
  return currency ? `${amount.toFixed(2)} ${currency}` : amount.toFixed(2)
}

type CampaignMonitoringReport = {
  recommendation: string
  dataThroughDay?: string
  clicks?: number
  spendAmount?: number
  countedCallCount?: number
  shorterCallCount?: number
}

type CampaignMonitoring = {
  slotKey?: string
  campaignResourceName?: string
  clicks?: number | null
  spendAmount?: number | null
  countedCallCount?: number | null
  shorterCallCount?: number | null
  costPerCountedCall?: number | null
  lastCheckedAt?: string | null
  liveStatus?: string | null
  liveStatusLines?: Array<{ status?: string; recordedAt?: string }>
  reports?: CampaignMonitoringReport[]
}

function formatAmount(amount: number | null | undefined, currency = 'USD'): string {
  if (amount == null || !Number.isFinite(amount)) return '—'
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return amount.toFixed(2)
  }
}

function liveStatusLabel(status: string | null | undefined): string {
  if (status === 'ENABLED') return 'On'
  if (status === 'PAUSED') return 'Paused'
  return status ?? '—'
}

const ITEM_REASONS = new Set(['ad_copy_off_brand', 'other', 'proof_line_weak'])

function sendBackReasonsForPlan(
  plan: MarketingAiPlanReviewPlan | null,
  review: MarketingAiPlanReviewResponse | null,
): string[] {
  if (!plan || !review) return []
  if (plan.status === 'internal_review') {
    return review.internalReviewSendBackReasons
  }
  if (plan.status === 'ready') {
    return review.readySendBackReasons
  }
  return []
}

export function AdminLeadCampaignReviewSection({
  businessId,
}: AdminLeadCampaignReviewSectionProps): ReactElement {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sendBackReasons, setSendBackReasons] = useState<string[]>([])
  const [planReview, setPlanReview] = useState<MarketingAiPlanReviewResponse | null>(null)
  const [planBuild, setPlanBuild] = useState<MarketingAiPlanBuildRecord | null>(null)
  const [startGate, setStartGate] = useState<MarketingAiPlanBuildRecord['startGate'] | null>(null)
  const [planReason, setPlanReason] = useState('offer_not_clear')
  const [planRemoveIds, setPlanRemoveIds] = useState<Set<string>>(new Set())
  const [slots, setSlots] = useState<{
    recommended: AdminLeadCampaignSlot | null
    alternative: AdminLeadCampaignSlot | null
  }>({ recommended: null, alternative: null })
  const [notifications, setNotifications] = useState<
    Array<{
      type: string
      slot: string
      policyTopic?: string
      adResourceName?: string
      createdAt?: string
    }>
  >([])
  const [campaignMonitoring, setCampaignMonitoring] = useState<CampaignMonitoring | null>(null)
  const [reasonBySlot, setReasonBySlot] = useState<Record<LeadCampaignSlotName, string>>({
    recommended: 'offer_not_clear',
    alternative: 'offer_not_clear',
  })
  const [noteBySlot, setNoteBySlot] = useState<Record<LeadCampaignSlotName, string>>({
    recommended: '',
    alternative: '',
  })

  const plan = planReview?.plan ?? null

  const eligibleItems = useMemo(() => {
    if (!plan || !ITEM_REASONS.has(planReason)) return []
    const fields =
      planReason === 'proof_line_weak'
        ? ['proofLine']
        : planReason === 'other'
          ? ['headlines', 'descriptions', 'keywords']
          : ['headlines', 'descriptions']
    const catalog = plan.strategyTrace?.candidates?.recommended ?? {}
    const rows: Array<{ itemId: string; text: string; field: string }> = []
    for (const field of fields) {
      const list = catalog[field as keyof typeof catalog]
      if (Array.isArray(list)) {
        for (const row of list) {
          if (row?.itemId) rows.push(row)
        }
      }
    }
    return rows
  }, [plan, planReason])

  const planSendBackReasons = useMemo(
    () => sendBackReasonsForPlan(plan, planReview),
    [plan, planReview],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [data, review] = await Promise.all([
        adminGetLeadCampaignWorkspace(businessId),
        adminGetMarketingAiPlanReview(businessId),
      ])
      setSlots({
        recommended: data.leadCampaignSet?.recommended ?? null,
        alternative: data.leadCampaignSet?.alternative ?? null,
      })
      setNotifications(data.leadCampaignSet?.operatorNotifications ?? [])
      setCampaignMonitoring(
        (data as { campaignMonitoring?: CampaignMonitoring | null }).campaignMonitoring ?? null,
      )
      setSendBackReasons(data.sendBackReasons ?? [])
      if (data.sendBackReasons?.[0]) {
        setReasonBySlot({
          recommended: data.sendBackReasons[0],
          alternative: data.sendBackReasons[0],
        })
      }
      setPlanReview(review)
      const planId = review.plan?.planId
      if (planId) {
        const [buildView, gate] = await Promise.all([
          adminGetMarketingAiPlanBuild(businessId, planId),
          adminGetMarketingAiPlanStartGate(businessId),
        ])
        setPlanBuild(buildView.build)
        setStartGate(gate.startGate ?? null)
      } else {
        setPlanBuild(null)
        setStartGate(null)
      }
      const initialReason =
        sendBackReasonsForPlan(review.plan, review)[0] ?? 'offer_not_clear'
      setPlanReason(initialReason)
      setPlanRemoveIds(new Set())
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not load lead campaigns.')
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    void load()
  }, [load])

  async function run(action: () => Promise<unknown>, success: string): Promise<void> {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      await action()
      setNotice(success)
      await load()
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Action failed.')
    } finally {
      setBusy(false)
    }
  }

  function toggleRemoveId(itemId: string): void {
    setPlanRemoveIds((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  if (loading) {
    return <InlineLoading label="Loading lead campaigns…" />
  }

  const disapprovalNotifications = notifications.filter((row) => row.type === 'ad_disapproved')

  const slotEntries = (['recommended', 'alternative'] as LeadCampaignSlotName[])
    .map((name) => ({ name, slot: slots[name] }))
    .filter((entry) => entry.slot?.reservedAt)

  const rec = plan?.recommended as
    | {
        offer?: string
        place?: string
        action?: string
        finalUrl?: string
        proofLine?: { text?: string }
        headlines?: Array<{ text?: string }>
        descriptions?: Array<{ text?: string }>
        keywords?: Array<{ text?: string }>
        createdBudgetMicros?: number
        recommendationMicros?: number
        learningMinimumMicros?: number
        recommendationDisplayAmount?: string
        learningMinimumDisplayAmount?: string
      }
    | undefined

  return (
    <section className="stack" style={{ marginTop: '1.5rem', gap: '1rem' }}>
      <h2>Lead campaigns</h2>
      {error ? <ErrorAlert message={error} /> : null}
      {notice ? <p role="status">{notice}</p> : null}

      <article
        style={{
          border: '1px solid var(--color-border, #ddd)',
          borderRadius: '8px',
          padding: '1rem',
        }}
      >
        <h3 style={{ marginTop: 0 }}>Marketing AI plan (review)</h3>
        {!plan ? (
          <p style={{ color: 'var(--color-muted)' }}>
            No plan in <code>ready</code> or <code>internal_review</code> for this business.
          </p>
        ) : (
          <>
            {planReview?.stale ? (
              <p className="alert alert-warning" role="status">
                This plan is stale. Operator reconfirmation is required before review actions.
              </p>
            ) : null}
            <dl style={{ margin: '0 0 1rem', fontSize: '0.95rem' }}>
              <dt>Status</dt>
              <dd>{plan.status}</dd>
              <dt>Fact version</dt>
              <dd>{plan.factVersion ?? '—'}</dd>
              <dt>Flags</dt>
              <dd>{plan.flags?.length ? plan.flags.join(', ') : '—'}</dd>
              {plan.status === 'internal_review' && plan.readBackBySlot ? (
                <>
                  <dt>Read-back</dt>
                  <dd>
                    <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.85rem' }}>
                      {JSON.stringify(plan.readBackBySlot, null, 2)}
                    </pre>
                  </dd>
                </>
              ) : null}
            </dl>
            {planBuild ? (
              <div style={{ marginBottom: '1rem' }}>
                <h4 style={{ margin: '0 0 0.5rem' }}>Google Ads build</h4>
                <dl style={{ margin: 0, fontSize: '0.95rem' }}>
                  <dt>Build status</dt>
                  <dd>{planBuild.status ?? '—'}</dd>
                  <dt>Attempts</dt>
                  <dd>{planBuild.attemptCount ?? 0}</dd>
                  {planBuild.refusalCode ? (
                    <>
                      <dt>Refusal</dt>
                      <dd>
                        {planBuild.refusalCode}
                        {planBuild.refusalMessage ? ` — ${planBuild.refusalMessage}` : ''}
                      </dd>
                    </>
                  ) : null}
                </dl>
                {planBuild.slots && Object.keys(planBuild.slots).length > 0 ? (
                  <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
                    {Object.entries(planBuild.slots).map(([slotName, row]) => (
                      <li key={slotName}>
                        {slotName}: {row.status ?? '—'}
                        {row.campaignResourceName ? ` · ${row.campaignResourceName}` : ''}
                        {row.active ? ' (active)' : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {planBuild.status === 'escalated' && plan.planId ? (
                  <button
                    type="button"
                    disabled={busy}
                    style={{ marginTop: '0.5rem' }}
                    onClick={() =>
                      void run(
                        () => adminRetryMarketingAiPlanBuild(businessId, plan.planId),
                        'Manual build retry started.',
                      )
                    }
                  >
                    Retry build
                  </button>
                ) : null}
              </div>
            ) : null}
            {startGate?.slots && startGate.slots.length > 0 ? (
              <div style={{ marginBottom: '1rem' }}>
                <h4 style={{ margin: '0 0 0.5rem' }}>Start-gate handoff</h4>
                <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.95rem' }}>
                  {startGate.slots.map((row) => (
                    <li key={row.slot}>
                      {row.slot}: campaign {row.campaignResourceName}, budget {row.budgetResourceName}{' '}
                      ({formatMicros(row.createdBudgetMicros)})
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {rec ? (
              <div style={{ marginBottom: '1rem' }}>
                <h4 style={{ margin: '0 0 0.5rem' }}>Recommended slot</h4>
                <dl style={{ margin: 0, fontSize: '0.95rem' }}>
                  <dt>Offer / place / action</dt>
                  <dd>
                    {[rec.offer, rec.place, rec.action].filter(Boolean).join(' · ') || '—'}
                  </dd>
                  <dt>Page</dt>
                  <dd>{rec.finalUrl ?? '—'}</dd>
                  <dt>Proof line</dt>
                  <dd>{rec.proofLine?.text ?? '—'}</dd>
                  <dt>Created budget</dt>
                  <dd>{formatMicros(rec.createdBudgetMicros, plan.accountCurrencyCode as string)}</dd>
                  <dt>Recommendation</dt>
                  <dd>
                    {rec.recommendationDisplayAmount ??
                      formatMicros(rec.recommendationMicros, plan.accountCurrencyCode as string)}
                  </dd>
                  <dt>Learning minimum</dt>
                  <dd>
                    {rec.learningMinimumDisplayAmount ??
                      formatMicros(rec.learningMinimumMicros, plan.accountCurrencyCode as string)}
                  </dd>
                  <dt>Headlines</dt>
                  <dd>
                    <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                      {(rec.headlines ?? []).map((row) => (
                        <li key={row.text}>{row.text}</li>
                      ))}
                    </ul>
                  </dd>
                  <dt>Descriptions</dt>
                  <dd>
                    <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                      {(rec.descriptions ?? []).map((row) => (
                        <li key={row.text}>{row.text}</li>
                      ))}
                    </ul>
                  </dd>
                  <dt>Keywords</dt>
                  <dd>
                    <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                      {(rec.keywords ?? []).map((row) => (
                        <li key={row.text}>{row.text}</li>
                      ))}
                    </ul>
                  </dd>
                </dl>
              </div>
            ) : null}
            {plan.status === 'ready' || plan.status === 'internal_review' ? (
              <div className="stack" style={{ gap: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="plan-send-back-reason">Send-back reason</label>
                  <select
                    id="plan-send-back-reason"
                    value={planReason}
                    onChange={(e) => {
                      setPlanReason(e.target.value)
                      setPlanRemoveIds(new Set())
                    }}
                  >
                    {planSendBackReasons.map((code) => (
                      <option key={code} value={code}>
                        {code.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                {eligibleItems.length > 0 ? (
                  <fieldset>
                    <legend>Remove eligible items</legend>
                    <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                      {eligibleItems.map((row) => (
                        <li key={row.itemId}>
                          <label>
                            <input
                              type="checkbox"
                              checked={planRemoveIds.has(row.itemId)}
                              onChange={() => toggleRemoveId(row.itemId)}
                            />{' '}
                            [{row.field}] {row.text}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                ) : null}
                <div className="cluster" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                  {plan.status === 'ready' ? (
                    <button
                      type="button"
                      disabled={busy || Boolean(planReview?.stale)}
                      onClick={() =>
                        void run(
                          () => adminAcceptMarketingAiPlan(businessId, plan.planId),
                          'Plan accepted.',
                        )
                      }
                    >
                      Accept plan
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy || Boolean(planReview?.stale)}
                    onClick={() =>
                      void run(
                        () =>
                          adminSendBackMarketingAiPlan(
                            businessId,
                            plan.planId,
                            planReason,
                            [...planRemoveIds],
                          ),
                        'Plan sent back.',
                      )
                    }
                  >
                    Send back plan
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
        {planReview?.operatorOutcomes &&
        Object.keys(planReview.operatorOutcomes).length > 0 ? (
          <div style={{ marginTop: '1rem' }}>
            <h4 style={{ marginBottom: '0.5rem' }}>Operator-owned plan outcomes</h4>
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {Object.values(planReview.operatorOutcomes).map((row) => (
                <li key={`${row.planId}-${row.reason}`}>
                  {row.code} ({row.reason}) — plan {row.planId}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </article>

      <div className="cluster" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(() => adminStartOnboardingScrape(businessId), 'Onboarding scrape started.')
          }
        >
          Start onboarding scrape
        </button>
      </div>

      {campaignMonitoring?.campaignResourceName ? (
        <article
          style={{
            border: '1px solid var(--color-border, #ddd)',
            borderRadius: '8px',
            padding: '1rem',
          }}
        >
          <h3 style={{ marginTop: 0 }}>Campaign performance</h3>
          {!campaignMonitoring.lastCheckedAt ? (
            <p style={{ color: 'var(--color-muted)', margin: 0 }}>No check has been stored yet.</p>
          ) : (
            <>
              <p style={{ margin: '0 0 0.75rem', fontSize: '0.9rem', color: 'var(--color-muted)' }}>
                As of {campaignMonitoring.lastCheckedAt}
              </p>
              <dl style={{ margin: '0 0 1rem', fontSize: '0.95rem' }}>
                <dt>Clicks</dt>
                <dd>{campaignMonitoring.clicks ?? '—'}</dd>
                <dt>Spend</dt>
                <dd>{formatAmount(campaignMonitoring.spendAmount)}</dd>
                <dt>Counted calls</dt>
                <dd>{campaignMonitoring.countedCallCount ?? '—'}</dd>
                <dt>Shorter calls</dt>
                <dd>{campaignMonitoring.shorterCallCount ?? '—'}</dd>
                <dt>Cost per counted call</dt>
                <dd>
                  {campaignMonitoring.costPerCountedCall != null
                    ? formatAmount(campaignMonitoring.costPerCountedCall)
                    : '—'}
                </dd>
                <dt>Campaign status</dt>
                <dd>{liveStatusLabel(campaignMonitoring.liveStatus)}</dd>
              </dl>
              {(campaignMonitoring.liveStatusLines ?? []).length > 0 ? (
                <div style={{ marginBottom: '1rem' }}>
                  <h4 style={{ margin: '0 0 0.5rem' }}>On / off history</h4>
                  <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.95rem' }}>
                    {(campaignMonitoring.liveStatusLines ?? []).map((line) => (
                      <li key={`${line.status}-${line.recordedAt}`}>
                        {liveStatusLabel(line.status)} — {line.recordedAt ?? '—'}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <h4 style={{ margin: '0 0 0.5rem' }}>Monitoring reports</h4>
              {(campaignMonitoring.reports ?? []).length === 0 ? (
                <p style={{ margin: 0, color: 'var(--color-muted)' }}>No rule has fired.</p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.95rem' }}>
                  {(campaignMonitoring.reports ?? []).map((report) => (
                    <li key={`${report.recommendation}-${report.dataThroughDay}`}>
                      {report.recommendation} · data through {report.dataThroughDay ?? '—'} · clicks{' '}
                      {report.clicks ?? '—'} · spend {formatAmount(report.spendAmount)} · counted
                      calls {report.countedCallCount ?? '—'} · shorter calls{' '}
                      {report.shorterCallCount ?? '—'}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </article>
      ) : null}

      {disapprovalNotifications.length > 0 ? (
        <div className="alert alert-info">
          <strong>Disapproval alerts</strong>
          <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
            {disapprovalNotifications.map((row) => (
              <li key={`${row.slot}-${row.adResourceName}-${row.createdAt}`}>
                {row.slot}: {row.policyTopic ?? 'policy issue'} — send back to regenerate
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {slotEntries.length === 0 ? (
        <p style={{ color: 'var(--color-muted)' }}>No managed campaign slots yet.</p>
      ) : (
        slotEntries.map(({ name, slot }) => {
          if (!slot) return null
          return (
            <article
              key={name}
              style={{
                border: '1px solid var(--color-border, #ddd)',
                borderRadius: '8px',
                padding: '1rem',
              }}
            >
              <h3 style={{ marginTop: 0, textTransform: 'capitalize' }}>{name} (legacy slot)</h3>
              <dl style={{ margin: '0 0 1rem', fontSize: '0.95rem' }}>
                <dt>Offer</dt>
                <dd>{slot.offer ?? '—'}</dd>
                <dt>Places</dt>
                <dd>{formatPlaces(slot.places)}</dd>
                <dt>Action</dt>
                <dd>{slot.action ?? '—'}</dd>
                <dt>Page</dt>
                <dd>{slot.page ?? '—'}</dd>
                <dt>Proof line</dt>
                <dd>{slot.proofLine ?? '—'}</dd>
                <dt>Review status</dt>
                <dd>{slot.reviewStatus ?? 'pending_review'}</dd>
              </dl>

              <div className="field" style={{ marginBottom: '0.75rem' }}>
                <label htmlFor={`send-back-reason-${name}`}>Send-back reason</label>
                <select
                  id={`send-back-reason-${name}`}
                  value={reasonBySlot[name]}
                  onChange={(e) =>
                    setReasonBySlot((prev) => ({ ...prev, [name]: e.target.value }))
                  }
                >
                  {sendBackReasons.map((code) => (
                    <option key={code} value={code}>
                      {code.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginBottom: '0.75rem' }}>
                <label htmlFor={`send-back-note-${name}`}>Send-back note (optional)</label>
                <input
                  id={`send-back-note-${name}`}
                  value={noteBySlot[name]}
                  onChange={(e) =>
                    setNoteBySlot((prev) => ({ ...prev, [name]: e.target.value }))
                  }
                />
              </div>

              <div className="cluster" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                {slot.reviewStatus !== 'approved' && slot.reviewStatus !== 'retired' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => adminApproveCampaignSlot(businessId, name),
                        `${name} campaign approved.`,
                      )
                    }
                  >
                    Approve slot
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () =>
                        adminSendBackCampaignSlot(
                          businessId,
                          name,
                          reasonBySlot[name],
                          noteBySlot[name] || undefined,
                        ),
                      `${name} campaign sent back.`,
                    )
                  }
                >
                  Send back
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => adminRegenerateCampaignSlot(businessId, name),
                      `${name} ad regenerated.`,
                    )
                  }
                >
                  Regenerate ad
                </button>
              </div>
            </article>
          )
        })
      )}
    </section>
  )
}