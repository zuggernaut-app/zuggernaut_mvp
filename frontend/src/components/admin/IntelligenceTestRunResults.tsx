import type { ReactElement } from 'react'

import type {
  IntelligenceTestObservability,
  IntelligenceTestRunDetail,
  IntelligenceTestRunState,
  IntelligenceTestRunStep,
} from '../../api/intelligenceTestRuns'

function isIntelligenceTestRunTerminal(state: IntelligenceTestRunState): boolean {
  return state === 'finished' || state === 'stopped' || state === 'interrupted'
}

export const MISSING_MEDIAN_NOTE =
  'When Google returned no service-and-place median cost per click, the recommendation equals the created budget at the floor. A missing median does not refuse the plan; there is no learning minimum.'

export const JOB_VALUE_LOWERED_NOTE =
  'The recommendation is below the median cost per click, but the plan does not include the job_value_lowered flag.'

export const LOOKUP_REFUSED_BUDGET_LABEL = 'No budget.'

export type IntelligenceTestStrategySummaries = {
  business: string[]
  marketing: string[]
}

function nextBuyerStepLabel(step: string): string {
  const labels: Record<string, string> = {
    call_back: 'Call back',
    quote: 'Get a quote',
    visit: 'Visit',
    booking: 'Booking',
    not_sure: 'Not sure',
  }
  return labels[step] ?? step
}

function campaignActionLabel(action: unknown): string {
  if (action === 'forms') return 'Website form leads'
  if (action === 'calls') return 'Phone calls'
  if (action === 'both') return 'Calls and forms'
  return typeof action === 'string' ? action : '—'
}

function copyTextItems(items: unknown): string[] {
  if (!Array.isArray(items)) return []
  return items
    .map((row) => {
      if (row && typeof row === 'object' && row !== null && 'text' in row) {
        return String((row as { text: unknown }).text ?? '').trim()
      }
      return typeof row === 'string' ? row.trim() : ''
    })
    .filter((text) => text.length > 0)
}

function findStep(steps: IntelligenceTestRunStep[], name: string): IntelligenceTestRunStep | undefined {
  return steps.find((s) => s.name === name)
}

export function buildIntelligenceTestStrategySummaries(
  detail: IntelligenceTestRunDetail,
  currency: string,
): IntelligenceTestStrategySummaries {
  const { run, steps } = detail
  const form = run.formInputs
  const business: string[] = []
  const marketing: string[] = []

  business.push(
    `${form.businessName} sells “${form.offer}” to ${form.buyer.toLowerCase()}.`,
  )
  business.push(`Service area for ads: ${form.serviceArea} (${form.country}).`)
  business.push(`Buyers typically reach them via ${form.buyerContactMethod.toLowerCase()}.`)
  business.push(`What usually happens next: ${nextBuyerStepLabel(form.nextBuyerStep)}.`)
  if (form.jobValue === 'not_sure' || form.jobValue === '') {
    business.push('Typical job value was not confirmed on the call.')
  } else {
    business.push(`Typical job value from the call: ${form.jobValue} (${currency}).`)
  }
  if (form.grossProfit === 'not_sure' || form.grossProfit === '' || form.grossProfit == null) {
    business.push(
      'Gross profit after parts and labor was not confirmed; the plan assumes half the job value.',
    )
  } else {
    business.push(
      `Dollars kept after parts and labor from the call: ${form.grossProfit} (${currency}).`,
    )
  }
  if (form.weeklyCapacity === 'not_sure') {
    business.push('Weekly capacity was not confirmed on the call.')
  } else {
    business.push(`Weekly capacity from the call: ${form.weeklyCapacity}.`)
  }

  const scrapeStep = findStep(steps, 'signup_scrape')
  const pageCount = scrapeStep?.result?.pageCount
  if (typeof pageCount === 'number' && pageCount > 0) {
    business.push(`Website scrape stored ${pageCount} pages from ${form.website}.`)
  }

  const planStep = findStep(steps, 'generate_immutable_plan')
  const plan = planStep?.result ?? null
  const blockers = Array.isArray(plan?.blockers) ? (plan.blockers as { code?: string; message?: string }[]) : []

  if (run.lookupOutcome === 'refused' && run.lookupRefusalCode) {
    marketing.push(
      `Keyword research was refused (${run.lookupRefusalCode}). No campaign budget or keywords were finalized.`,
    )
    return { business, marketing }
  }

  if (!plan) {
    if (run.state !== 'finished') {
      marketing.push('Marketing strategy was not written because the run did not finish.')
    } else {
      marketing.push('Marketing strategy was not written (plan step missing).')
    }
    return { business, marketing }
  }

  const planStatus = typeof plan.status === 'string' ? plan.status : '—'
  const refused = plan.refusal === true
  if (refused || planStatus === 'refused') {
    business.push('Business viability: plan refused.')
    for (const b of blockers) {
      if (b.message) business.push(`Blocker: ${b.message}`)
      else if (b.code) business.push(`Blocker: ${b.code}.`)
    }
  } else {
    business.push(`Business viability: plan ${planStatus} (tier ${String(plan.planTier ?? run.planLevel)}).`)
  }

  const recommended = (plan.recommended ?? null) as Record<string, unknown> | null
  if (!recommended) {
    marketing.push('No recommended campaign slot was built on this plan.')
    return { business, marketing }
  }

  marketing.push(
    `Recommended campaign: ${campaignActionLabel(recommended.action)} for “${String(recommended.offer ?? form.offer)}” in ${String(recommended.place ?? form.serviceArea)}.`,
  )
  const finalUrl = typeof recommended.finalUrl === 'string' ? recommended.finalUrl : form.website
  marketing.push(`Landing page: ${finalUrl}.`)

  const keywords = copyTextItems(recommended.keywords)
  if (keywords.length > 0) {
    marketing.push(`Keywords (${keywords.length}): ${keywords.join('; ')}.`)
  } else {
    marketing.push('No keywords were attached to the recommended slot.')
  }

  const headlines = copyTextItems(recommended.headlines)
  if (headlines.length > 0) {
    marketing.push(`Headlines: ${headlines.join(' | ')}.`)
  }
  const descriptions = copyTextItems(recommended.descriptions)
  if (descriptions.length > 0) {
    marketing.push(`Descriptions: ${descriptions.join(' | ')}.`)
  }

  const proof =
    recommended.proofLine && typeof recommended.proofLine === 'object' && recommended.proofLine !== null
      ? String((recommended.proofLine as { text?: unknown }).text ?? '').trim()
      : ''
  if (proof) {
    marketing.push(`Proof line from scrape: “${proof}”.`)
  }

  const recMicros = recommended.recommendationMicros
  const createdMicros = recommended.createdBudgetMicros
  const learningMicros = recommended.learningMinimumMicros
  const ceilingMicros = plan.combinedCeilingMicros
  const campaignMode = recommended.campaignMode
  const maxCpcMicros = recommended.maxCpcMicros
  const clicksPerDay = recommended.clicksPerDay

  if (campaignMode === 'learning') {
    marketing.push(
      'This is a learning campaign because no clicks per booked job are known yet.',
    )
    const divisor = recommended.learningClickDivisor
    const clicksAssumption = recommended.learningClicksPerDay
    if (divisor != null || clicksAssumption != null) {
      marketing.push(
        `Learning assumptions: bid divisor ${String(divisor ?? '—')}, ${String(clicksAssumption ?? '—')} clicks per day at the learning budget (not a measured close rate).`,
      )
    }
    marketing.push(
      `Learning max CPC bid ${formatMicros(maxCpcMicros, currency)}; learning daily budget ${formatMicros(recMicros, currency)}${typeof clicksPerDay === 'number' ? ` (about ${clicksPerDay.toFixed(0)} clicks per day at that bid)` : ''}.`,
    )
    marketing.push(
      'The low top-of-page bid from keyword research is market context only; it is not the campaign bid.',
    )
  }

  marketing.push(
    `Daily budget recommendation ${formatMicros(recMicros, currency)}; created budget ${formatMicros(createdMicros, currency)}; plan ceiling ${formatMicros(ceilingMicros, currency)}.`,
  )
  if (campaignMode === 'learning') {
    if (learningMicros != null) {
      marketing.push(`Learning minimum (same as learning daily budget): ${formatMicros(learningMicros, currency)} per day.`)
    }
  } else if (learningMicros == null || learningMicros === undefined) {
    marketing.push('Learning minimum: not set (Google did not return a measured cost per click).')
  } else {
    marketing.push(`Learning minimum: ${formatMicros(learningMicros, currency)} per day.`)
  }

  const flags = Array.isArray(plan.flags) ? (plan.flags as string[]) : []
  if (flags.length > 0) {
    marketing.push(`Plan notes: ${flags.join(', ').replace(/_/g, ' ')}.`)
  }

  const alt = plan.alternative as Record<string, unknown> | null | undefined
  if (alt && Object.keys(alt).length > 0) {
    marketing.push('An alternative campaign slot was also built.')
  } else {
    marketing.push('No second (alternative) campaign on this plan.')
  }

  return { business, marketing }
}

type CampaignPreviewIntent = {
  campaign?: { name?: string; budget?: { amountMicros?: number } }
  adGroup?: { name?: string }
  ad?: { finalUrl?: string; headlines?: string[]; descriptions?: string[] }
  keywords?: { text?: string; maxCpcMicros?: number }[]
  geoTargetConstant?: string
  languageResourceName?: string
  negatives?: unknown[]
  action?: unknown
}

function CampaignPreviewSection({
  detail,
  currency,
}: {
  detail: IntelligenceTestRunDetail
  currency: string
}): ReactElement | null {
  if (!isIntelligenceTestRunTerminal(detail.run.state)) return null

  const planStep = findStep(detail.steps, 'generate_immutable_plan')
  const planResult = planStep?.result ?? null
  if (!planResult || typeof planResult !== 'object') return null

  const planStatus = typeof planResult.status === 'string' ? planResult.status : ''
  const blockers = Array.isArray(planResult.blockers) ? planResult.blockers : []

  if (planStatus === 'refused') {
    return (
      <section style={{ marginTop: '2rem', paddingTop: '1rem', borderTop: '1px solid #ddd' }}>
        <h3>Campaign preview (as of this test run)</h3>
        <p>The plan was refused. No campaign can be created from this plan.</p>
        <h4>Blockers</h4>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(blockers)}</pre>
      </section>
    )
  }

  const preview = planResult.campaignPreview as CampaignPreviewIntent | null | undefined
  if (!preview) return null

  const keywords = Array.isArray(preview.keywords) ? preview.keywords : []
  const headlines = Array.isArray(preview.ad?.headlines) ? preview.ad.headlines : []
  const descriptions = Array.isArray(preview.ad?.descriptions) ? preview.ad.descriptions : []
  const negatives = Array.isArray(preview.negatives) ? preview.negatives : []
  const geo = String(preview.geoTargetConstant ?? '').trim()
  const language = String(preview.languageResourceName ?? '').trim()

  return (
    <section style={{ marginTop: '2rem', paddingTop: '1rem', borderTop: '1px solid #ddd' }}>
      <h3>Campaign preview (as of this test run)</h3>
      <p>This campaign is reviewable from the marketing strategy above. It has not been sent to Google Ads.</p>
      <p>
        <strong>Paused. Search only.</strong>
      </p>
      <dl>
        <dt>Campaign name</dt>
        <dd>{renderScalar(preview.campaign?.name)}</dd>
        <dt>Daily budget</dt>
        <dd>{formatMicros(preview.campaign?.budget?.amountMicros, currency)}</dd>
        <dt>Keywords</dt>
        <dd>
          {keywords.length < 1 ? (
            '—'
          ) : (
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {keywords.map((row, index) => (
                <li key={`${String(row.text ?? index)}-${index}`}>
                  {renderScalar(row.text)}
                  {row.maxCpcMicros != null ? <> — max CPC {formatMicros(row.maxCpcMicros, currency)}</> : null}
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Headlines</dt>
        <dd>{headlines.length > 0 ? headlines.join(' | ') : '—'}</dd>
        <dt>Descriptions</dt>
        <dd>{descriptions.length > 0 ? descriptions.join(' | ') : '—'}</dd>
        <dt>Final URL</dt>
        <dd>{renderScalar(preview.ad?.finalUrl)}</dd>
        {geo ? (
          <>
            <dt>Location</dt>
            <dd>{geo}</dd>
          </>
        ) : null}
        {language ? (
          <>
            <dt>Language</dt>
            <dd>{language}</dd>
          </>
        ) : null}
        <dt>Negatives</dt>
        <dd>{negatives.length > 0 ? negatives.map((n) => String(n)).join(', ') : '—'}</dd>
      </dl>
    </section>
  )
}

function StrategySummarySection({
  summaries,
}: {
  summaries: IntelligenceTestStrategySummaries
}): ReactElement | null {
  if (summaries.business.length < 1 && summaries.marketing.length < 1) {
    return null
  }
  return (
    <section style={{ marginTop: '2rem', paddingTop: '1rem', borderTop: '1px solid #ddd' }}>
      <h3>Business strategy (readable)</h3>
      <ul>
        {summaries.business.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <h3>Marketing strategy (readable)</h3>
      <ul>
        {summaries.marketing.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  )
}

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

function formatCurrencyAmount(amount: unknown, currency = 'USD'): string {
  const n = Number(amount)
  if (!Number.isFinite(n)) return '—'
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(n)
  } catch {
    return String(n)
  }
}

export function buildPlanReviewScreenLines(
  recommended: Record<string, unknown>,
  currency: string,
): string[] {
  const lines: string[] = []
  const jobValue = recommended.jobValue
  const status = recommended.grossProfitStatus
  const estimatedGrossProfit = recommended.estimatedGrossProfit
  const targetCostPerJob = recommended.targetCostPerJob
  const campaignMode = recommended.campaignMode
  const recMicros = recommended.recommendationMicros
  const clicksPerBookedJob = recommended.clicksPerBookedJob
  const learningClickDivisor = recommended.learningClickDivisor

  if (Number.isFinite(Number(jobValue))) {
    lines.push(`Typical job value: ${formatCurrencyAmount(jobValue, currency)} (${currency}).`)
  }
  if (status === 'known' && Number.isFinite(Number(estimatedGrossProfit))) {
    lines.push(
      `After parts and labor, you keep ${formatCurrencyAmount(estimatedGrossProfit, currency)} (${currency}) on a typical job.`,
    )
  } else if (Number.isFinite(Number(estimatedGrossProfit))) {
    lines.push(
      `Assumed gross profit after parts and labor: ${formatCurrencyAmount(estimatedGrossProfit, currency)} (${currency}) — this is an assumption (half the job value).`,
    )
  }
  if (Number.isFinite(Number(targetCostPerJob))) {
    lines.push(
      `Target cost per booked job: ${formatCurrencyAmount(targetCostPerJob, currency)} (20% of job value). The gross-profit share is not applied yet.`,
    )
  }
  if (campaignMode === 'learning') {
    lines.push('No booked jobs yet; the campaign is in learning mode.')
    lines.push('The low top-of-page bid from keyword research is not the campaign bid.')
    lines.push(`Daily budget: ${formatMicros(recMicros, currency)}.`)
    if (Number.isFinite(Number(recMicros))) {
      lines.push(`About ${formatMicros(Number(recMicros) * 30, currency)} per month at that daily amount.`)
    }
    lines.push('Google may spend up to 2 times the daily budget on a single day.')
    if (clicksPerBookedJob == null || clicksPerBookedJob === '') {
      const divisor = learningClickDivisor ?? 5
      lines.push(
        `Learning assumption: ${String(divisor)} clicks per booked job (not a measured close rate).`,
      )
    }
  }
  return lines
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

function renderSeedList(value: unknown): string {
  if (!Array.isArray(value)) return renderScalar(value)
  return value.map((entry) => String(entry ?? '').trim()).filter(Boolean).join('\n') || '—'
}

function renderRejectedSeeds(value: unknown): string {
  if (!Array.isArray(value)) return renderScalar(value)
  const lines = value
    .map((row) => {
      if (row && typeof row === 'object' && row !== null) {
        const seed = String((row as { seed?: unknown }).seed ?? '').trim()
        const reason = String((row as { reason?: unknown }).reason ?? '').trim()
        return seed ? `${seed} (${reason || 'rejected'})` : ''
      }
      return String(row ?? '').trim()
    })
    .filter((line) => line.length > 0)
  return lines.join('\n') || '—'
}

function renderKeywordLookupPhrases(phrases: unknown): string {
  if (!Array.isArray(phrases)) return renderScalar(phrases)
  const lines = phrases.map((row) => {
    if (!row || typeof row !== 'object') return String(row ?? '')
    const p = row as Record<string, unknown>
    const text = String(p.text ?? '').trim()
    const parts = [
      text,
      p.monthlySearches != null ? `searches=${p.monthlySearches}` : null,
      p.averageCpc != null ? `avgCpc=${p.averageCpc}` : null,
      p.lowTopOfPageBid != null ? `lowBid=${p.lowTopOfPageBid}` : null,
      p.highTopOfPageBid != null ? `highBid=${p.highTopOfPageBid}` : null,
      p.competition != null ? `competition=${p.competition}` : null,
    ].filter(Boolean)
    return parts.join(' · ')
  })
  return lines.join('\n') || '—'
}

function renderKeptKeywords(kept: unknown): string {
  if (!Array.isArray(kept)) return renderScalar(kept)
  const lines = kept.map((row) => {
    if (!row || typeof row !== 'object') return String(row ?? '')
    const p = row as Record<string, unknown>
    const text = String(p.text ?? '').trim()
    const bid =
      p.maxCpcMicros != null && Number.isFinite(Number(p.maxCpcMicros))
        ? `maxCpcMicros=${p.maxCpcMicros}`
        : null
    const flag = p.high_bid_above_job_share === true ? 'high_bid_above_job_share' : null
    return [text, bid, flag].filter(Boolean).join(' · ')
  })
  return lines.join('\n') || '—'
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
    notes.push('The plan was refused with order_value_missing because order value was not confirmed on the call.')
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
        <dt>Gross profit not sure</dt>
        <dd>{renderScalar(r.grossProfitNotSure)}</dd>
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
        <dt>Service</dt>
        <dd>{renderScalar(r.service)}</dd>
        <dt>Primary seed</dt>
        <dd>{renderScalar(r.primarySeed)}</dd>
        <dt>Fact version</dt>
        <dd>{renderScalar(r.factVersion)}</dd>
      </dl>
    )
  }

  if (step.name === 'expand_short_seeds') {
    return (
      <dl>
        <dt>Place</dt>
        <dd>{renderScalar(r.place)}</dd>
        <dt>Language</dt>
        <dd>{renderScalar(r.language)}</dd>
        <dt>Service</dt>
        <dd>{renderScalar(r.service)}</dd>
        <dt>Prompt candidate phrases</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderSeedList(r.candidatePhrases ?? r.sentSeeds)}</pre>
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
        <dt>Place</dt>
        <dd>{renderScalar(r.place)}</dd>
        <dt>Geo id</dt>
        <dd>{renderScalar(r.geoTargetResourceName)}</dd>
        <dt>Account currency</dt>
        <dd>{renderScalar(r.accountCurrencyCode)}</dd>
        <dt>Model id</dt>
        <dd>{renderScalar(r.modelId)}</dd>
        <dt>Prompt version</dt>
        <dd>{renderScalar(r.promptVersion)}</dd>
        <dt>Accepted seeds</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>
            {renderSeedList(r.acceptedSeeds ?? r.sentSeeds)}
          </pre>
        </dd>
        <dt>Rejected seeds</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderRejectedSeeds(r.rejectedSeeds)}</pre>
        </dd>
        <dt>Later offers</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderSeedList(r.laterOffers)}</pre>
        </dd>
        <dt>Phrases</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderKeywordLookupPhrases(r.phrases)}</pre>
        </dd>
        <dt>Kept</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderKeptKeywords(r.kept)}</pre>
        </dd>
        <dt>Negatives</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderSeedList(r.negatives)}</pre>
        </dd>
        <dt>Flagged</dt>
        <dd>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{renderScalar(r.flagged)}</pre>
        </dd>
        <dt>Kept monthly searches vs weekly capacity</dt>
        <dd>
          {renderScalar(r.keptMonthlySearches)} / {renderScalar(r.weeklyCapacity)} weekly jobs
        </dd>
        {typeof r.cityCapacityNote === 'string' && r.cityCapacityNote ? (
          <>
            <dt>City capacity note</dt>
            <dd>{r.cityCapacityNote}</dd>
          </>
        ) : null}
        {r.clicksPerBookedJob != null && r.clicksPerBookedJob !== '' ? (
          <>
            <dt>Clicks per booked job (assumption)</dt>
            <dd>{renderScalar(r.clicksPerBookedJob)}</dd>
          </>
        ) : null}
        <dt>Budget median</dt>
        <dd>{renderScalar(r.budgetMedian ?? r.serviceMedians)}</dd>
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
                <dt>Campaign mode</dt>
                <dd>{renderScalar(recommended.campaignMode)}</dd>
                <dt>Assumed gross margin</dt>
                <dd>{renderScalar(recommended.assumedGrossMargin)}</dd>
                <dt>Estimated gross profit</dt>
                <dd>{renderScalar(recommended.estimatedGrossProfit)}</dd>
                <dt>Target cost per job</dt>
                <dd>{renderScalar(recommended.targetCostPerJob)}</dd>
                <dt>Max CPC (micros)</dt>
                <dd>{renderScalar(recommended.maxCpcMicros)}</dd>
                <dt>Bid cap (micros)</dt>
                <dd>{renderScalar(recommended.bidCapMicros)}</dd>
                <dt>Clicks per day</dt>
                <dd>{renderScalar(recommended.clicksPerDay)}</dd>
                <dt>Learning click divisor</dt>
                <dd>{renderScalar(recommended.learningClickDivisor)}</dd>
                <dt>Learning clicks per day (assumption)</dt>
                <dd>{renderScalar(recommended.learningClicksPerDay)}</dd>
                <dt>Review screen</dt>
                <dd>
                  <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                    {buildPlanReviewScreenLines(recommended, currency).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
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
  const showStrategySummaries = isIntelligenceTestRunTerminal(run.state)
  const strategySummaries = showStrategySummaries
    ? buildIntelligenceTestStrategySummaries(detail, currency)
    : null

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

      {strategySummaries ? <StrategySummarySection summaries={strategySummaries} /> : null}
      <CampaignPreviewSection detail={detail} currency={currency} />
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