import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react'

import type { NextBuyerStep } from '../../api/adminOperatorCall'
import { ApiError } from '../../api/client'
import {
  getIntelligenceTestRunDetail,
  startIntelligenceTestRun,
  type IntelligenceTestCountry,
  type IntelligenceTestPlanLevel,
  type IntelligenceTestRunDetail,
  type IntelligenceTestStartBody,
} from '../../api/intelligenceTestRuns'
import { IntelligenceTestRunResults } from '../../components/admin/IntelligenceTestRunResults'
import { IntelligenceTestSafetyNotice } from '../../components/admin/IntelligenceTestSafetyNotice'
import { ErrorAlert } from '../../components/feedback/ErrorAlert'
import { PageLayout } from '../../components/layout/PageLayout'

const POLL_MS = 2500

const NEXT_BUYER_STEPS: { value: NextBuyerStep; label: string }[] = [
  { value: 'call_back', label: 'Call back' },
  { value: 'quote', label: 'Quote' },
  { value: 'visit', label: 'Visit' },
  { value: 'booking', label: 'Booking' },
  { value: 'not_sure', label: 'Not sure' },
]

const PLAN_LEVELS: IntelligenceTestPlanLevel[] = ['starter', 'middle', 'top']
const COUNTRIES: IntelligenceTestCountry[] = ['US', 'IN']

/** Default fixture for repeat intelligence-test runs (US home services). */
const DEFAULT_INTELLIGENCE_TEST_FORM = {
  businessName: 'Roto-Rooter',
  website: 'https://www.rotorooter.com/austin/drain-cleaning/',
  country: 'US' as IntelligenceTestCountry,
  offer: 'drain cleaning',
  buyer: 'Homeowners',
  serviceArea: 'Austin, Texas',
  buyerContactMethod: 'Phone',
  nextBuyerStep: 'call_back' as NextBuyerStep,
  planLevel: 'starter' as IntelligenceTestPlanLevel,
  jobValueNotSure: false,
  grossProfitNotSure: false,
  weeklyCapacityNotSure: false,
  jobValue: '350',
  grossProfit: '175',
  weeklyCapacity: 10,
  phone: '512-258-3008',
  businessHours: 'Open 24/7',
}

export function AdminIntelligenceTestsPage(): ReactElement {
  const [jobValueNotSure, setJobValueNotSure] = useState(DEFAULT_INTELLIGENCE_TEST_FORM.jobValueNotSure)
  const [grossProfitNotSure, setGrossProfitNotSure] = useState(
    DEFAULT_INTELLIGENCE_TEST_FORM.grossProfitNotSure,
  )
  const [weeklyNotSure, setWeeklyNotSure] = useState(DEFAULT_INTELLIGENCE_TEST_FORM.weeklyCapacityNotSure)
  const [submitting, setSubmitting] = useState(false)
  const [refusalCode, setRefusalCode] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [detail, setDetail] = useState<IntelligenceTestRunDetail | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const refreshDetail = useCallback(async (runId: string) => {
    try {
      const next = await getIntelligenceTestRunDetail(runId)
      setDetail(next)
      setLoadError(null)
      return next
    } catch (err) {
      if (err instanceof ApiError) setLoadError(err.message)
      else setLoadError('Could not load run.')
      return null
    }
  }, [])

  const shouldPoll =
    Boolean(activeRunId) &&
    (detail == null || detail.run.id !== activeRunId || detail.run.state === 'running')

  useEffect(() => {
    if (!activeRunId) return undefined
    void refreshDetail(activeRunId)
    if (!shouldPoll) return undefined
    const interval = window.setInterval(() => {
      void refreshDetail(activeRunId)
    }, POLL_MS)
    return () => window.clearInterval(interval)
  }, [activeRunId, shouldPoll, refreshDetail])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setRefusalCode(null)
    setValidationError(null)
    setLoadError(null)

    const fd = new FormData(event.currentTarget)
    const jobValueRaw = String(fd.get('jobValue') ?? '').trim()
    if (!jobValueNotSure) {
      if (jobValueRaw !== '' && !/^\d+$/.test(jobValueRaw)) {
        setValidationError('Job value must be digits only, or select Not sure.')
        return
      }
    }

    const grossProfitRaw = String(fd.get('grossProfit') ?? '').trim()
    if (!grossProfitNotSure) {
      if (grossProfitRaw !== '' && !/^\d+$/.test(grossProfitRaw)) {
        setValidationError(
          'Gross profit must be digits only, or select Not sure (half the job value is assumed on the plan).',
        )
        return
      }
    }

    const weeklyRaw = weeklyNotSure ? 'not_sure' : String(fd.get('weeklyCapacity') ?? '').trim()
    if (!weeklyNotSure) {
      const n = Number(weeklyRaw)
      if (!Number.isInteger(n) || n <= 0) {
        setValidationError('Weekly capacity must be a positive whole number, or select Not sure.')
        return
      }
    }

    const body: IntelligenceTestStartBody = {
      businessName: String(fd.get('businessName') ?? '').trim(),
      website: String(fd.get('website') ?? '').trim(),
      country: String(fd.get('country') ?? '').trim().toUpperCase() as IntelligenceTestCountry,
      offer: String(fd.get('offer') ?? '').trim(),
      buyer: String(fd.get('buyer') ?? '').trim(),
      serviceArea: String(fd.get('serviceArea') ?? '').trim(),
      buyerContactMethod: String(fd.get('buyerContactMethod') ?? '').trim(),
      nextBuyerStep: String(fd.get('nextBuyerStep') ?? '').trim(),
      planLevel: String(fd.get('planLevel') ?? '').trim().toLowerCase() as IntelligenceTestPlanLevel,
      jobValue: jobValueNotSure ? 'not_sure' : jobValueRaw,
      grossProfit: grossProfitNotSure ? 'not_sure' : grossProfitRaw || 'not_sure',
      weeklyCapacity: weeklyRaw,
      phone: String(fd.get('phone') ?? '').trim() || undefined,
      email: String(fd.get('email') ?? '').trim() || undefined,
      businessHours: String(fd.get('businessHours') ?? '').trim() || undefined,
    }

    setSubmitting(true)
    try {
      const res = await startIntelligenceTestRun(body)
      setActiveRunId(res.runId)
      await refreshDetail(res.runId)
    } catch (err) {
      if (err instanceof ApiError) {
        setRefusalCode(err.code)
        const runId =
          err.body && typeof err.body === 'object' && err.body !== null && 'runId' in err.body
            ? String((err.body as { runId?: string }).runId ?? '')
            : ''
        if (err.code === 'run_in_progress' && runId) {
          setActiveRunId(runId)
          await refreshDetail(runId)
        }
      } else {
        setRefusalCode('request_failed')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PageLayout title="Intelligence tests">
      <IntelligenceTestSafetyNotice />
      {validationError ? <ErrorAlert message={validationError} /> : null}
      {refusalCode ? <ErrorAlert message={`API refusal: ${refusalCode}`} /> : null}
      {loadError ? <ErrorAlert message={loadError} /> : null}

      <form className="form" style={{ maxWidth: '40rem', marginBottom: '2rem' }} onSubmit={(e) => void handleSubmit(e)}>
        <fieldset
          disabled={submitting}
          style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '1rem' }}
        >
          <div className="field">
            <label htmlFor="intel-business-name">Business name</label>
            <input
              id="intel-business-name"
              name="businessName"
              required
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.businessName}
            />
          </div>
          <div className="field">
            <label htmlFor="intel-website">Website</label>
            <input
              id="intel-website"
              name="website"
              required
              type="url"
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.website}
            />
          </div>
          <div className="field">
            <label htmlFor="intel-country">Country</label>
            <select id="intel-country" name="country" required defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.country}>
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="intel-offer">Offer</label>
            <input id="intel-offer" name="offer" required defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.offer} />
          </div>
          <div className="field">
            <label htmlFor="intel-buyer">Buyer</label>
            <input id="intel-buyer" name="buyer" required defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.buyer} />
          </div>
          <div className="field">
            <label htmlFor="intel-service-area">Service area</label>
            <input
              id="intel-service-area"
              name="serviceArea"
              required
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.serviceArea}
            />
          </div>
          <div className="field">
            <label htmlFor="intel-buyer-contact">Buyer contact method</label>
            <input
              id="intel-buyer-contact"
              name="buyerContactMethod"
              required
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.buyerContactMethod}
            />
          </div>
          <div className="field">
            <label htmlFor="intel-next-step">Next buyer step</label>
            <select
              id="intel-next-step"
              name="nextBuyerStep"
              required
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.nextBuyerStep}
            >
              {NEXT_BUYER_STEPS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="intel-plan-level">Plan level</label>
            <select
              id="intel-plan-level"
              name="planLevel"
              required
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.planLevel}
            >
              {PLAN_LEVELS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="intel-job-value">Job value (account currency)</label>
            <input
              id="intel-job-value"
              name="jobValue"
              type="text"
              inputMode="numeric"
              disabled={jobValueNotSure}
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.jobValue}
            />
            <label
              htmlFor="intel-job-value-not-sure"
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 400, cursor: 'pointer' }}
            >
              <input
                id="intel-job-value-not-sure"
                type="checkbox"
                checked={jobValueNotSure}
                onChange={(e) => setJobValueNotSure(e.target.checked)}
              />
              Not sure
            </label>
          </div>
          <div className="field">
            <label htmlFor="intel-gross-profit">
              After parts and labor, how many dollars do you keep on a typical job? (account currency)
            </label>
            <input
              id="intel-gross-profit"
              name="grossProfit"
              type="text"
              inputMode="numeric"
              disabled={grossProfitNotSure}
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.grossProfit}
            />
            <label
              htmlFor="intel-gross-profit-not-sure"
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 400, cursor: 'pointer' }}
            >
              <input
                id="intel-gross-profit-not-sure"
                type="checkbox"
                checked={grossProfitNotSure}
                onChange={(e) => setGrossProfitNotSure(e.target.checked)}
              />
              Not sure (plan uses half the job value as an assumption)
            </label>
          </div>
          <div className="field">
            <label htmlFor="intel-weekly-capacity">Weekly capacity</label>
            <input
              id="intel-weekly-capacity"
              name="weeklyCapacity"
              type="number"
              min={1}
              step={1}
              disabled={weeklyNotSure}
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.weeklyCapacity}
            />
            <label
              htmlFor="intel-weekly-not-sure"
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 400, cursor: 'pointer' }}
            >
              <input
                id="intel-weekly-not-sure"
                type="checkbox"
                checked={weeklyNotSure}
                onChange={(e) => setWeeklyNotSure(e.target.checked)}
              />
              Not sure
            </label>
          </div>
          <div className="field">
            <label htmlFor="intel-phone">Phone (optional)</label>
            <input
              id="intel-phone"
              name="phone"
              type="tel"
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.phone}
            />
          </div>
          <div className="field">
            <label htmlFor="intel-email">Email (optional)</label>
            <input id="intel-email" name="email" type="email" />
          </div>
          <div className="field">
            <label htmlFor="intel-business-hours">Business hours (optional)</label>
            <input
              id="intel-business-hours"
              name="businessHours"
              placeholder="Mon-Fri 9-5"
              defaultValue={DEFAULT_INTELLIGENCE_TEST_FORM.businessHours}
            />
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Starting…' : 'Start intelligence test run'}
            </button>
          </div>
        </fieldset>
      </form>

      {detail ? <IntelligenceTestRunResults detail={detail} /> : null}
    </PageLayout>
  )
}