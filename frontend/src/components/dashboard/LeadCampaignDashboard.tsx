import { useCallback, useEffect, useState, type ReactElement } from 'react'

import { ApiError } from '../../api/client'
import {
  confirmLeadCampaignBudget,
  enableLeadCampaignSlot,
  evaluateLeadCampaignStartGate,
  getLeadCampaignDashboard,
  pauseLeadCampaignSlot,
  type LeadCampaignSlotName,
  type LeadCampaignSlotState,
  type MarketingAiPlanStartGate,
  type StartGateEvaluateHandoff,
  type StartGateEvaluateResponse,
} from '../../api/leadCampaigns'
import { ErrorAlert } from '../feedback/ErrorAlert'
import { InlineLoading } from '../feedback/InlineLoading'

type LeadCampaignPerformance = {
  lastCheckedAt: string
  spendAmount: number | null
  countedCallCount: number
  costPerCountedCall: number | null
  liveStatus: string | null
}

function formatMicros(micros: number | null | undefined, currency = 'USD'): string {
  if (micros == null) return '—'
  const amount = micros / 1_000_000
  try {
    return `${new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount)}/day`
  } catch {
    return `${amount.toFixed(2)} ${currency}/day`
  }
}

function blockedLabel(slot: LeadCampaignSlotState): string | null {
  if (!slot.blocked) return null
  if (slot.blocked.customerMessage === 'waiting_on_you') return 'Waiting on you'
  return "We're working on it"
}

function formatSpendAmount(amount: number | null | undefined, currency: string): string {
  if (amount == null || !Number.isFinite(amount)) return '—'
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency}`
  }
}

function campaignLiveLabel(status: string | null | undefined): string {
  if (status === 'ENABLED') return 'On'
  if (status === 'PAUSED') return 'Paused'
  return status ?? 'Paused'
}

function reasonMessage(code: string): string {
  switch (code) {
    case 'below_learning_minimum':
      return 'Proposed daily budget is below the learning minimum for this campaign.'
    case 'below_floor':
      return 'Proposed daily budget is below the per-campaign floor.'
    case 'exceeds_combined_ceiling':
      return 'Combined proposed daily budgets exceed your plan ceiling.'
    case 'invalid_proposed_budget':
      return 'Enter a valid positive daily budget.'
    default:
      return code
  }
}

interface LeadCampaignDashboardProps {
  businessId: string
  onStartGateHandoff?: (handoff: StartGateEvaluateHandoff) => void
  startHandoffBusy?: boolean
}

export function LeadCampaignDashboard({
  businessId,
  onStartGateHandoff,
  startHandoffBusy = false,
}: LeadCampaignDashboardProps): ReactElement {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busySlot, setBusySlot] = useState<LeadCampaignSlotName | null>(null)
  const [slots, setSlots] = useState<{
    recommended: LeadCampaignSlotState | null
    alternative: LeadCampaignSlotState | null
  }>({ recommended: null, alternative: null })
  const [leadCampaignPerformance, setLeadCampaignPerformance] =
    useState<LeadCampaignPerformance | null>(null)
  const [currency, setCurrency] = useState('USD')
  const [budgetFloorMicros, setBudgetFloorMicros] = useState<number | null>(null)
  const [budgetCeilingMicros, setBudgetCeilingMicros] = useState<number | null>(null)
  const [recommendedBudgetLabel, setRecommendedBudgetLabel] = useState<string | null>(null)
  const [recommendedBudgetMicros, setRecommendedBudgetMicros] = useState<number | null>(null)
  const [budgetInputs, setBudgetInputs] = useState<Record<LeadCampaignSlotName, string>>({
    recommended: '',
    alternative: '',
  })
  const [startGate, setStartGate] = useState<MarketingAiPlanStartGate | null>(null)
  const [startGateAvailable, setStartGateAvailable] = useState(false)
  const [marketingBlocked, setMarketingBlocked] = useState(false)
  const [gateEvaluateBusy, setGateEvaluateBusy] = useState(false)
  const [gateEvaluation, setGateEvaluation] = useState<StartGateEvaluateResponse | null>(null)
  const [gateProposals, setGateProposals] = useState<Record<LeadCampaignSlotName, string>>({
    recommended: '',
    alternative: '',
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const dashboard = await getLeadCampaignDashboard(businessId)
      setSlots(dashboard.slots)
      setCurrency(dashboard.currency ?? 'USD')
      setBudgetFloorMicros(dashboard.budgetFloorMicros ?? null)
      setBudgetCeilingMicros(dashboard.budgetCeilingMicros ?? null)
      setRecommendedBudgetLabel(dashboard.recommendedBudgetLabel ?? null)
      setRecommendedBudgetMicros(dashboard.recommendedBudgetMicros ?? null)
      setStartGate(dashboard.marketingAiPlanStartGate ?? null)
      setStartGateAvailable(dashboard.marketingAiPlanStartGateAvailable === true)
      setMarketingBlocked(
        dashboard.marketingPlanCustomerBlocked?.customerMessage === 'working_on_it' ||
          dashboard.stale === true,
      )
      setBudgetInputs({
        recommended: dashboard.slots.recommended?.committedBudgetMicros
          ? String(dashboard.slots.recommended.committedBudgetMicros / 1_000_000)
          : '',
        alternative: dashboard.slots.alternative?.committedBudgetMicros
          ? String(dashboard.slots.alternative.committedBudgetMicros / 1_000_000)
          : '',
      })
      if (dashboard.marketingAiPlanStartGate?.slots) {
        const nextProposals: Record<LeadCampaignSlotName, string> = {
          recommended: '',
          alternative: '',
        }
        for (const row of dashboard.marketingAiPlanStartGate.slots) {
          const micros =
            row.displayedRecommendationMicros ?? row.recommendationMicros ?? null
          nextProposals[row.slot] =
            micros != null ? String(micros / 1_000_000) : ''
        }
        setGateProposals(nextProposals)
      }
      setGateEvaluation(null)
      setLeadCampaignPerformance(
        (dashboard as { leadCampaignPerformance?: LeadCampaignPerformance | null })
          .leadCampaignPerformance ?? null,
      )
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not load campaigns.')
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    void load()
  }, [load])

  async function runSlotAction(
    slot: LeadCampaignSlotName,
    action: () => Promise<unknown>,
  ): Promise<void> {
    setBusySlot(slot)
    setError(null)
    try {
      await action()
      await load()
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Action failed.')
    } finally {
      setBusySlot(null)
    }
  }

  async function onEvaluateStartGate(): Promise<void> {
    if (!startGate?.planId) return
    setGateEvaluateBusy(true)
    setError(null)
    setGateEvaluation(null)
    try {
      const proposed: Partial<Record<LeadCampaignSlotName, number>> = {}
      for (const slot of ['recommended', 'alternative'] as LeadCampaignSlotName[]) {
        const major = Number(gateProposals[slot])
        if (Number.isFinite(major) && major > 0) {
          proposed[slot] = Math.round(major * 1_000_000)
        }
      }
      const result = await evaluateLeadCampaignStartGate(
        businessId,
        startGate.planId,
        proposed,
      )
      setGateEvaluation(result)
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not evaluate budgets.')
    } finally {
      setGateEvaluateBusy(false)
    }
  }

  function onContinueStartFlow(): void {
    if (!gateEvaluation?.handoff || !gateEvaluation.startAllowed) return
    onStartGateHandoff?.(gateEvaluation.handoff)
  }

  if (loading) {
    return <InlineLoading label="Loading campaigns…" />
  }

  const showStartGatePanel = startGateAvailable && startGate != null
  const showWorkingOnIt = !showStartGatePanel && marketingBlocked

  const entries = (['recommended', 'alternative'] as LeadCampaignSlotName[])
    .map((name) => ({ name, slot: slots[name] }))
    .filter((entry) => entry.slot != null)

  if (entries.length === 0 && !showStartGatePanel && !showWorkingOnIt) {
    return (
      <p style={{ color: 'var(--color-muted)' }}>
        Your campaigns are being prepared. Check back soon.
      </p>
    )
  }

  const gateSlotsByName = new Map(
    (startGate?.slots ?? []).map((row) => [row.slot, row]),
  )

  return (
    <div className="stack" style={{ gap: '1.25rem' }}>
      {error ? <ErrorAlert message={error} /> : null}

      {showWorkingOnIt ? (
        <p style={{ margin: 0, color: 'var(--color-muted)' }}>We&apos;re working on it.</p>
      ) : null}

      {showStartGatePanel ? (
        <section
          style={{
            border: '1px solid var(--color-border, #ddd)',
            borderRadius: '8px',
            padding: '1rem',
          }}
        >
          <h2 style={{ marginTop: 0 }}>Start your campaigns</h2>
          <p style={{ color: 'var(--color-muted)', marginTop: 0 }}>
            Review recommended daily budgets ({startGate.accountCurrencyCode}), then enter what you
            want to spend. Budgets are not saved until the next step.
          </p>
          {(['recommended', 'alternative'] as LeadCampaignSlotName[]).map((slotName) => {
            const gateSlot = gateSlotsByName.get(slotName)
            if (!gateSlot) return null
            const evalRow = gateEvaluation?.slotResults?.[slotName]
            return (
              <div key={slotName} style={{ marginBottom: '1.25rem' }}>
                <h3 style={{ textTransform: 'capitalize', marginBottom: '0.35rem' }}>{slotName}</h3>
                <p style={{ margin: '0 0 0.35rem' }}>
                  Recommended daily budget:{' '}
                  <strong>
                    {formatMicros(
                      gateSlot.displayedRecommendationMicros ?? gateSlot.recommendationMicros,
                      startGate.accountCurrencyCode,
                    )}
                  </strong>
                </p>
                {gateSlot.cappedByPlanCeiling ? (
                  <p style={{ margin: '0 0 0.35rem', fontSize: '0.9rem', color: 'var(--color-muted)' }}>
                    This amount was capped because it would exceed your combined plan ceiling.
                  </p>
                ) : null}
                {gateSlot.learningMinimumMicros != null ? (
                  <p style={{ margin: '0 0 0.35rem', fontSize: '0.9rem', color: 'var(--color-muted)' }}>
                    Learning minimum:{' '}
                    {formatMicros(gateSlot.learningMinimumMicros, startGate.accountCurrencyCode)}.
                    This campaign cannot learn below that daily budget.
                  </p>
                ) : null}
                <label style={{ display: 'block' }}>
                  <span style={{ display: 'block', marginBottom: '0.25rem' }}>
                    Proposed daily budget ({startGate.accountCurrencyCode})
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={gateProposals[slotName]}
                    onChange={(event) =>
                      setGateProposals((prev) => ({ ...prev, [slotName]: event.target.value }))
                    }
                    style={{ width: '100%', maxWidth: '12rem' }}
                  />
                </label>
                {evalRow && !evalRow.allowed ? (
                  <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem', color: 'var(--color-caution, #a60)' }}>
                    {evalRow.reasons.map((reason) => (
                      <li key={reason}>{reasonMessage(reason)}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )
          })}
          {gateEvaluation && !gateEvaluation.combined.allowed ? (
            <p style={{ color: 'var(--color-caution, #a60)' }}>
              {reasonMessage(gateEvaluation.combined.reasons[0] ?? 'exceeds_combined_ceiling')}
            </p>
          ) : null}
          <div className="cluster" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={gateEvaluateBusy}
              onClick={() => void onEvaluateStartGate()}
            >
              {gateEvaluateBusy ? 'Checking…' : 'Continue'}
            </button>
            {gateEvaluation?.startAllowed ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={startHandoffBusy || !onStartGateHandoff}
                onClick={onContinueStartFlow}
              >
                {startHandoffBusy ? 'Starting…' : 'Next step'}
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {leadCampaignPerformance ? (
        <section
          style={{
            border: '1px solid var(--color-border, #ddd)',
            borderRadius: '8px',
            padding: '1rem',
          }}
        >
          <h2 style={{ marginTop: 0 }}>Campaign performance</h2>
          <p style={{ margin: '0 0 0.35rem', fontSize: '0.9rem', color: 'var(--color-muted)' }}>
            As of {leadCampaignPerformance.lastCheckedAt}
          </p>
          <p style={{ margin: '0 0 0.35rem' }}>
            Spend: {formatSpendAmount(leadCampaignPerformance.spendAmount, currency)} · Counted calls:{' '}
            {leadCampaignPerformance.countedCallCount} · Status:{' '}
            {campaignLiveLabel(leadCampaignPerformance.liveStatus)}
          </p>
          {leadCampaignPerformance.costPerCountedCall != null ? (
            <p style={{ margin: 0, color: 'var(--color-muted)' }}>
              Cost per counted call:{' '}
              {formatSpendAmount(leadCampaignPerformance.costPerCountedCall, currency)}
            </p>
          ) : null}
        </section>
      ) : null}

      {entries.map(({ name, slot }) => {
        if (!slot) return null
        const blocked = blockedLabel(slot)
        const isEnabled = slot.liveStatus === 'ENABLED'
        const budgetMajor = budgetInputs[name]
        const parsedBudgetMicros = Number(budgetMajor) > 0
          ? Math.round(Number(budgetMajor) * 1_000_000)
          : null

        return (
          <section
            key={name}
            style={{
              border: '1px solid var(--color-border, #ddd)',
              borderRadius: '8px',
              padding: '1rem',
            }}
          >
            <h2 style={{ marginTop: 0, textTransform: 'capitalize' }}>{name}</h2>
            <p style={{ margin: '0 0 0.5rem', color: 'var(--color-muted)' }}>
              {slot.offer ?? 'Lead campaign'} · {slot.action ?? 'forms'}
            </p>
            <p style={{ margin: '0 0 0.5rem' }}>
              Status: <strong>{slot.liveStatus ?? 'PAUSED'}</strong>
              {slot.reviewStatus ? ` · Review: ${slot.reviewStatus}` : null}
            </p>
            {blocked ? (
              <p style={{ margin: '0 0 0.75rem', color: 'var(--color-muted)' }}>{blocked}</p>
            ) : null}
            <p style={{ margin: '0 0 0.5rem' }}>
              Budget: {formatMicros(slot.amountMicros ?? slot.committedBudgetMicros, currency)}
            </p>
            {recommendedBudgetLabel ? (
              <p style={{ margin: '0 0 0.5rem', color: 'var(--color-muted)' }}>
                Recommended budget: <strong>{recommendedBudgetLabel}</strong>
              </p>
            ) : recommendedBudgetMicros != null ? (
              <p style={{ margin: '0 0 0.5rem', color: 'var(--color-muted)' }}>
                Recommended budget:{' '}
                <strong>{formatMicros(recommendedBudgetMicros, currency)}</strong>
              </p>
            ) : null}
            {!slot.budgetConfirmedAt ? (
              <label style={{ display: 'block', marginBottom: '0.75rem' }}>
                <span style={{ display: 'block', marginBottom: '0.25rem' }}>
                  Daily budget ({currency})
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetInputs[name]}
                  onChange={(event) =>
                    setBudgetInputs((prev) => ({ ...prev, [name]: event.target.value }))
                  }
                  style={{ width: '100%', maxWidth: '12rem' }}
                />
                {budgetFloorMicros != null && budgetCeilingMicros != null ? (
                  <span style={{ display: 'block', fontSize: '0.85rem', color: 'var(--color-muted)' }}>
                    Allowed range: {formatMicros(budgetFloorMicros, currency)} –{' '}
                    {formatMicros(budgetCeilingMicros, currency)}
                  </span>
                ) : null}
              </label>
            ) : null}
            <div className="cluster" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              {!slot.budgetConfirmedAt ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busySlot === name || !parsedBudgetMicros}
                  onClick={() =>
                    void runSlotAction(name, () =>
                      confirmLeadCampaignBudget(businessId, name, parsedBudgetMicros as number),
                    )
                  }
                >
                  Confirm budget
                </button>
              ) : null}
              {!isEnabled && slot.reviewStatus === 'approved' && slot.budgetConfirmedAt ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busySlot === name}
                  onClick={() =>
                    void runSlotAction(name, () => enableLeadCampaignSlot(businessId, name))
                  }
                >
                  Start campaign
                </button>
              ) : null}
              {isEnabled ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busySlot === name}
                  onClick={() =>
                    void runSlotAction(name, () => pauseLeadCampaignSlot(businessId, name))
                  }
                >
                  Pause
                </button>
              ) : null}
            </div>
          </section>
        )
      })}
      <p>
        <a className="btn btn-secondary" href="/billing">Billing & subscription</a>
      </p>
    </div>
  )
}