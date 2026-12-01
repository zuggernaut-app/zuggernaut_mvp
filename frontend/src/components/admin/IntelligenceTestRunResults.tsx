import type { ReactElement } from 'react'

import type {
  IntelligenceTestObservability,
  IntelligenceTestRunDetail,
  IntelligenceTestRunStep,
} from '../../api/intelligenceTestRuns'

export const MISSING_MEDIAN_NOTE =
  'When Google returned no service-and-place median cost per click, the recommendation equals the created budget at the floor. A missing median does not refuse the plan; there is no learning minimum.'

export const JOB_VALUE_LOWERED_NOTE =
  'The recommendation is below the median cost per click, but the plan does not include the job_value_lowered flag.'

export const LOOKUP_REFUSED_BUDGET_LABEL = 'No budget.'

function formatMicros(micros: unknown, currency = 'USD'): string {
  const n = Number(micros)
  if (!Number.isFinite(n)) return '—'
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(
      n / 1_000_000,
    )
  } catch {
    return String(n / 1_000_000)
  }
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

function renderScalar(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'object') return JSON.stringify(value, null, 2)
  return String(value)
}

function GoogleLookupDiagnostics({
  payload,
}: {
  payload: Record<string, unknown> | null | undefined
}): ReactElement | null {
  if (!payload || typeof payload !== 'object') {
    return null
  }
  return (
    <>
      {typeof payload.reason === 'string' && payload.reason ? (
        <>
          <dt>Reason</dt>
          <dd>{payload.reason}</dd>
        </>
      ) : null}
      {payload.googleStatus != null ? (
        <>
          <dt>Google status</dt>
          <dd>{renderScalar(payload.googleStatus)}</dd>
        </>
      ) : null}
      {payload.suggestionCount != null ? (
        <>
          <dt>Suggestion count</dt>
          <dd>{renderScalar(payload.suggestionCount)}</dd>
        </>
      ) : null}
      {Array.isArray(payload.suggestions) ? (
        <>
          <dt>Suggestions</dt>
          <dd>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(payload.suggestions)}</pre>
          </dd>
        </>
      ) : null}
      {typeof payload.message === 'string' && payload.message ? (
        <>
          <dt>Google message</dt>
          <dd>{payload.message}</dd>
        </>
      ) : null}
      {typeof payload.requestId === 'string' && payload.requestId ? (
        <>
          <dt>Request id</dt>
          <dd>{payload.requestId}</dd>
        </>
      ) : null}
      {payload.buildCode != null ? (
        <>
          <dt>Build code</dt>
          <dd>{renderScalar(payload.buildCode)}</dd>
        </>
      ) : null}
    </>
  )
}

function ObservabilityNotes({ observability }: { observability: IntelligenceTestObservability }): ReactElement | null {
  const notes: string[] = []
  if (observability.missingMedianRecommendationEqualsFloor) notes.push(MISSING_MEDIAN_NOTE)
  if (observability.jobValueLoweredWithoutFlag) notes.push(JOB_VALUE_LOWERED_NOTE)
  if (observability.orderValueMissingFlagPresent) {
    notes.push('The plan includes the order_value_missing flag because order value was not confirmed on the call.')
  }
  if (notes.length < 1) return null
  return (
    <section style={{ marginBottom: '1rem' }}>
      <h3>Observability</h3>
      <ul>
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </section>
  )
}

function StepResultBody({
  step,
  lookupRefused,
  currency,
}: {
  step: IntelligenceTestRunStep
  lookupRefused: boolean
  currency: string
}): ReactElement {
  const r = step.result ?? {}

  if (step.name === 'operator_fact_check') {
    return (
      <dl>
        <dt>Fact version</dt>
        <dd>{renderScalar(r.factVersion)}</dd>
        <dt>Intake field sources</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.intakeFieldSources)}</pre>
        </dd>
        <dt>Contact methods</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.contactMethods)}</pre>
        </dd>
        <dt>Order value hint</dt>
        <dd>{renderScalar(r.orderValueHint)}</dd>
      </dl>
    )
  }

  if (step.name === 'save_call_answers') {
    return (
      <dl>
        <dt>Order value unknown</dt>
        <dd>{renderScalar(r.orderValueUnknown)}</dd>
        <dt>Weekly capacity not sure</dt>
        <dd>{renderScalar(r.weeklyCapacityNotSure)}</dd>
      </dl>
    )
  }

  if (step.name === 'signup_scrape' || step.name === 'verify_scrape_pages') {
    return (
      <dl>
        {r.scrapeRunId != null ? (
          <>
            <dt>Scrape run</dt>
            <dd>{renderScalar(r.scrapeRunId)}</dd>
          </>
        ) : null}
        <dt>Status</dt>
        <dd>{renderScalar(r.status)}</dd>
        <dt>Page count</dt>
        <dd>{renderScalar(r.pageCount)}</dd>
        {Array.isArray(r.pageAddresses) ? (
          <>
            <dt>Page addresses</dt>
            <dd>
              <ul>
                {(r.pageAddresses as unknown[]).map((url) => (
                  <li key={String(url)}>{String(url)}</li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
        {r.workflowId != null ? (
          <>
            <dt>Workflow</dt>
            <dd>{renderScalar(r.workflowId)}</dd>
          </>
        ) : null}
      </dl>
    )
  }

  if (step.name === 'setup_call_confirmation') {
    return (
      <dl>
        <dt>Locked fact version</dt>
        <dd>{renderScalar(r.factVersion)}</dd>
        <dt>Setup call confirmed at</dt>
        <dd>{formatTime(r.setupCallConfirmedAt as string)}</dd>
      </dl>
    )
  }

  if (step.name === 'derive_lookup_seeds') {
    return (
      <dl>
        <dt>Place</dt>
        <dd>{renderScalar(r.place)}</dd>
        <dt>Language</dt>
        <dd>{renderScalar(r.language)}</dd>
        <dt>Seeds</dt>
        <dd>
          {Array.isArray(r.seeds) ? (r.seeds as unknown[]).join(', ') : renderScalar(r.seeds)}
        </dd>
        <dt>Fact version</dt>
        <dd>{renderScalar(r.factVersion)}</dd>
      </dl>
    )
  }

  if (step.name === 'keyword_lookup') {
    if (step.status === 'failed' || r.code === 'keyword_lookup_failed') {
      return (
        <dl>
          <dt>Failure code</dt>
          <dd>{renderScalar(r.code ?? step.code)}</dd>
          <GoogleLookupDiagnostics payload={r as Record<string, unknown>} />
        </dl>
      )
    }
    if (r.refused === true || lookupRefused) {
      const code = step.code ?? renderScalar(r.code)
      const lookup = (r.lookup ?? null) as Record<string, unknown> | null
      return (
        <dl>
          <dt>Refusal code</dt>
          <dd>{code}</dd>
          <dt>Budget</dt>
          <dd>{LOOKUP_REFUSED_BUDGET_LABEL}</dd>
          <GoogleLookupDiagnostics payload={lookup} />
        </dl>
      )
    }
    return (
      <dl>
        <dt>Account customer id</dt>
        <dd>{renderScalar(r.accountCustomerId)}</dd>
        <dt>Account currency</dt>
        <dd>{renderScalar(r.accountCurrencyCode)}</dd>
        <dt>Geo target</dt>
        <dd>{renderScalar(r.geoTargetResourceName)}</dd>
        <dt>Language</dt>
        <dd>{renderScalar(r.languageResourceName)}</dd>
        <dt>Sent seeds</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.sentSeeds)}</pre>
        </dd>
        <dt>Phrases</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.phrases)}</pre>
        </dd>
        <dt>Service medians</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.serviceMedians)}</pre>
        </dd>
        <dt>Flags</dt>
        <dd>{Array.isArray(r.flags) ? (r.flags as unknown[]).join(', ') : renderScalar(r.flags)}</dd>
      </dl>
    )
  }

  if (step.name === 'generate_immutable_plan') {
    const recommended = (r.recommended ?? null) as Record<string, unknown> | null
    const showBudget = !lookupRefused
    return (
      <dl>
        <dt>Plan id</dt>
        <dd>{renderScalar(r.planId)}</dd>
        <dt>Status</dt>
        <dd>{renderScalar(r.status)}</dd>
        <dt>Plan tier</dt>
        <dd>{renderScalar(r.planTier)}</dd>
        {showBudget ? (
          <>
            <dt>Combined ceiling</dt>
            <dd>{formatMicros(r.combinedCeilingMicros, currency)}</dd>
            {recommended ? (
              <>
                <dt>Recommendation</dt>
                <dd>{formatMicros(recommended.recommendationMicros, currency)}</dd>
                <dt>Created budget</dt>
                <dd>{formatMicros(recommended.createdBudgetMicros, currency)}</dd>
                <dt>Learning minimum</dt>
                <dd>
                  {recommended.learningMinimumMicros == null
                    ? '—'
                    : formatMicros(recommended.learningMinimumMicros, currency)}
                </dd>
              </>
            ) : null}
          </>
        ) : (
          <>
            <dt>Budget</dt>
            <dd>{LOOKUP_REFUSED_BUDGET_LABEL}</dd>
          </>
        )}
        <dt>Flags</dt>
        <dd>{Array.isArray(r.flags) ? (r.flags as unknown[]).join(', ') : renderScalar(r.flags)}</dd>
        <dt>Blockers</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.blockers)}</pre>
        </dd>
        <dt>Plan refused</dt>
        <dd>{renderScalar(r.refusal)}</dd>
        <dt>Ads provider ids created</dt>
        <dd>{renderScalar(r.adsProviderIdsCreated)}</dd>
      </dl>
    )
  }

  return (
    <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{renderScalar(step.result)}</pre>
  )
}

type IntelligenceTestRunResultsProps = {
  detail: IntelligenceTestRunDetail
}

export function IntelligenceTestRunResults({ detail }: IntelligenceTestRunResultsProps): ReactElement {
  const { run, steps, observability } = detail
  const lookupRefused = run.lookupOutcome === 'refused'
  const currency =
    typeof detail.run.formInputs?.country === 'string' && detail.run.formInputs.country === 'IN' ? 'INR' : 'USD'

  return (
    <section>
      <h2>Run {run.id}</h2>
      <p>
        Status: <strong>{run.state}</strong>
        {run.state === 'stopped' || run.state === 'interrupted' ? (
          <>
            {' '}
            — stopped at <strong>{run.stopStep ?? '—'}</strong> ({run.stopCode ?? '—'})
          </>
        ) : null}
      </p>
      <p>
        Started {formatTime(run.startedAt)}
        {run.endedAt ? <> · Ended {formatTime(run.endedAt)}</> : null}
      </p>

      <ObservabilityNotes observability={observability} />

      <ol style={{ listStyle: 'none', padding: 0 }}>
        {steps.map((step) => (
          <li
            key={`${step.ordinal}-${step.name}`}
            style={{
              border: '1px solid #ddd',
              borderRadius: 4,
              padding: '0.75rem',
              marginBottom: '0.75rem',
            }}
          >
            <header>
              <strong>
                {step.ordinal}. {step.name}
              </strong>{' '}
              — {step.status}
              {step.code ? <> ({step.code})</> : null}
              <StepTimes step={step} />
            </header>
            <StepResultBody step={step} lookupRefused={lookupRefused} currency={currency} />
          </li>
        ))}
      </ol>
    </section>
  )
}

function StepTimes({ step }: { step: IntelligenceTestRunStep }): ReactElement {
  return (
    <div style={{ fontSize: '0.875rem', color: '#555' }}>
      {formatTime(step.startedAt)}
      {step.endedAt ? ` → ${formatTime(step.endedAt)}` : null}
    </div>
  )
}