import { useCallback, useEffect, useMemo, useState, type ReactElement, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'

import {
  adminGetOperatorCallContext,
  adminOperatorCallApi,
  type OperatorCallContext,
} from '../../api/adminOperatorCall'
import { createGtmBusinessSetupContainer, fetchIntegrationStatus } from '../../api/integrations'
import { ApiError } from '../../api/client'
import { ErrorAlert } from '../../components/feedback/ErrorAlert'
import { InlineLoading } from '../../components/feedback/InlineLoading'
import { PageLayout } from '../../components/layout/PageLayout'
import {
  CALL_STEPS,
  CALL_STEP_LABELS,
  type CallStep,
  type OperatorPhase,
  allCallStepsSaved,
  allRequiredStepsSaved,
  callStepMark,
  clearOperatorNavState,
  deriveInitialPhase,
  firstUnsavedCallStep,
  formatCallStepMarkLabel,
  formatOperatorStatus,
  readOperatorNavState,
  resolvePhaseAndCallStep,
  writeOperatorNavState,
  hasWebsiteOnRecord,
  isAfterWorkComplete,
  isCallStepSaved,
  liveCheckResult,
  needsAfterFormFlow,
  needsAfterPageSource,
  operatorHeaderPhaseLabel,
  signupScrapeMessage,
  stepSaved,
} from '../../lib/operatorCallProgress'
import { readContactFromMethods } from '../../components/admin/adminWorkspaceUtils'
import {
  SIGNUP_ACCOUNT_CURRENCIES,
  formatTimeZoneSelectLabel,
  listCountryOptions,
  listTimeZoneOptions,
} from '../../lib/signupAccount'

function displayLine(value: string | null | undefined, empty = 'Not entered yet'): string {
  const t = typeof value === 'string' ? value.trim() : ''
  return t || empty
}

/** Labels guest intake provenance for operator review (five answers only). */
export function intakeSourceLabel(
  sources: OperatorCallContext['intakeFieldSources'],
  fieldKey: string,
  displayValue: string,
): string | null {
  if (!displayValue.trim()) return null
  const src = sources[fieldKey]
  if (src === 'customer') return 'Confirmed by owner'
  if (src === 'ai_guess') return 'Site guess'
  return null
}

function IntakeSourceSuffix({ label }: { label: string | null }): ReactElement | null {
  if (!label) return null
  return <span className="text-muted"> ({label})</span>
}

function PreviewCitiesFromSignup({ cities }: { cities: string[] }): ReactElement {
  return (
  <div style={{ marginTop: '0.75rem' }}>
    <h3 style={{ marginTop: 0, fontSize: '1rem' }}>
      Cities from the preview (not confirmed places)
    </h3>
    {cities.length > 0 ? (
      <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
        {cities.map((city) => (
          <li key={city}>{city}</li>
        ))}
      </ul>
    ) : (
      <p style={{ margin: 0 }}>None were saved.</p>
    )}
  </div>
  )
}

export function AdminOperatorBusinessPage(): ReactElement {
  const { businessId = '' } = useParams()
  const [context, setContext] = useState<OperatorCallContext | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<OperatorPhase>('before')
  const [callStep, setCallStep] = useState<CallStep>('account_settings')
  const [followUpNote, setFollowUpNote] = useState('')
  const [gtmError, setGtmError] = useState<string | null>(null)
  const [gtmContainerExists, setGtmContainerExists] = useState(false)
  const [phaseInitialized, setPhaseInitialized] = useState(false)

  const refresh = useCallback(async () => {
    if (!businessId) return
    setLoading(true)
    setError(null)
    try {
      const res = await adminGetOperatorCallContext(businessId)
      setContext(res.context)
      if (!phaseInitialized) {
        const stored = readOperatorNavState(businessId)
        const { phase: initial, callStep: initialStep } = resolvePhaseAndCallStep(
          res.context,
          stored,
        )
        if (stored && stored.phase !== deriveInitialPhase(res.context)) {
          clearOperatorNavState(businessId)
        }
        setPhase(initial)
        if (initial === 'call') {
          setCallStep(initialStep)
        }
        setPhaseInitialized(true)
      }
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not load operator workflow.')
    } finally {
      setLoading(false)
    }
  }, [businessId, phaseInitialized])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!businessId || !phaseInitialized) return
    writeOperatorNavState(businessId, { phase, callStep })
  }, [businessId, phase, callStep, phaseInitialized])

  useEffect(() => {
    if (phase === 'success' && businessId) {
      clearOperatorNavState(businessId)
    }
  }, [phase, businessId])

  useEffect(() => {
    if (!businessId) return
    void fetchIntegrationStatus(businessId)
      .then((res) => {
        const containerId = res.connections.gtm?.providerIdentifiers?.containerId
        setGtmContainerExists(typeof containerId === 'string' && containerId.trim().length > 0)
      })
      .catch(() => {
        setGtmContainerExists(false)
      })
  }, [businessId])

  const countryOptions = useMemo(() => listCountryOptions(), [])
  const timeZoneOptions = useMemo(() => listTimeZoneOptions(), [])

  const callStepIndex = CALL_STEPS.indexOf(callStep)
  const currentStepSaved = context != null ? isCallStepSaved(context, callStep) : false
  const allComplete = context != null && allRequiredStepsSaved(context)
  const maxReachableCallIndex =
    context != null ? CALL_STEPS.indexOf(firstUnsavedCallStep(context)) : 0

  const liveCheck = context ? liveCheckResult(context) : null
  const websiteOnCall = context ? hasWebsiteOnRecord(context) : false

  async function saveAndRefresh(
    fn: () => Promise<{ context: OperatorCallContext }>,
  ): Promise<OperatorCallContext | null> {
    setError(null)
    try {
      const res = await fn()
      setContext(res.context)
      if (allRequiredStepsSaved(res.context)) {
        setPhase('success')
        clearOperatorNavState(businessId)
      }
      return res.context
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Save failed.')
      return null
    }
  }

  function goToPhase(next: OperatorPhase): void {
    setPhase(next)
    if (next === 'call' && context) {
      setCallStep(firstUnsavedCallStep(context))
    }
  }

  if (!businessId) {
    return (
      <PageLayout title="Operator call">
        <p>Missing business id.</p>
      </PageLayout>
    )
  }

  const headerPhone = context
    ? readContactFromMethods(context.contactMethods).phone || 'No phone on file'
    : ''

  function handleBackToListClick(): void {
    if (businessId) clearOperatorNavState(businessId)
  }

  return (
    <PageLayout
      title={context?.businessName ?? 'Operator call'}
      lead={
        context
          ? `${context.customerEmail ?? 'no email'} · status ${formatOperatorStatus(context.operatorListStatus)}`
          : undefined
      }
    >
      <ErrorAlert message={error} />
      {loading || !context ? (
        <InlineLoading label="Loading…" />
      ) : (
        <>
          <header>
            <p className="lead">
              {context.businessName ?? businessId}
              {' · '}
              {context.customerEmail ?? 'no email'}
              {' · '}
              {headerPhone}
            </p>
            <p>{operatorHeaderPhaseLabel(phase, callStep)}</p>
            <nav className="actions">
              <Link className="btn btn-secondary" to="/admin" onClick={handleBackToListClick}>
                Back to list
              </Link>
              <Link className="btn btn-secondary" to={`/admin/businesses/${businessId}`}>
                Workspace
              </Link>
              <Link className="btn btn-secondary" to={`/admin/businesses/${businessId}/strategy`}>
                Strategy
              </Link>
            </nav>
          </header>

          {allComplete ? (
            <nav className="actions">
              <button type="button" className="btn btn-secondary" onClick={() => setPhase('before')}>
                Review before the call
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setPhase('call')}>
                Review on the call
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setPhase('after')}>
                Review after the call
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setPhase('success')}>
                Success summary
              </button>
            </nav>
          ) : null}

          {context.marketingPlanOperatorOutcomes &&
          Object.keys(context.marketingPlanOperatorOutcomes).length > 0 ? (
            <section className="alert alert-info" style={{ marginBottom: '1rem' }}>
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Marketing plan operator outcomes</h2>
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {Object.values(context.marketingPlanOperatorOutcomes).map((row) => (
                  <li key={`${row.planId}-${row.reason}`}>
                    <strong>{row.code}</strong> ({row.reason}) — plan {row.planId.slice(-8)}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {context.operatorListStatus === 'needs_operator_follow_up' ? (
            <section>
              <h2>Clear needs operator follow-up</h2>
              <label>
                One-line note
                <input
                  type="text"
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  style={{ display: 'block', width: '100%', marginTop: '0.25rem' }}
                />
              </label>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: '0.5rem' }}
                onClick={() =>
                  void saveAndRefresh(() =>
                    adminOperatorCallApi.clearFollowUp(businessId, followUpNote),
                  )
                }
              >
                Clear follow-up
              </button>
            </section>
          ) : null}

          {phase === 'success' ? (
            <section>
              <h2>Everything is captured</h2>
              <p>All required operator steps for this business are saved. The product does not create ads or publish tags from this screen.</p>
            </section>
          ) : null}

          {phase === 'before' ? (
            <section>
              <h2>Customer answers</h2>
              <dl style={{ margin: 0 }}>
                <dt>Business name</dt>
                <dd>
                  {displayLine(context.businessName)}
                  <IntakeSourceSuffix
                    label={intakeSourceLabel(
                      context.intakeFieldSources,
                      'businessName',
                      context.businessName ?? '',
                    )}
                  />
                </dd>
                <dt>Country</dt>
                <dd>{displayLine(context.businessCountry)}</dd>
                <dt>Currency</dt>
                <dd>{displayLine(context.accountCurrencyCode)}</dd>
                <dt>Time zone</dt>
                <dd>{displayLine(context.accountTimeZone)}</dd>
                <dt>Website</dt>
                <dd>{context.websiteUrl?.trim() ? context.websiteUrl : 'No website'}</dd>
                <dt>What they sell</dt>
                <dd>
                  {context.services.length ? context.services.join(', ') : 'Not entered yet'}
                  <IntakeSourceSuffix
                    label={intakeSourceLabel(
                      context.intakeFieldSources,
                      'services',
                      context.services.join(', '),
                    )}
                  />
                </dd>
                <dt>Who buys today</dt>
                <dd>{displayLine(context.whoBuysToday)}</dd>
                <dt>Where they serve</dt>
                <dd>
                  {context.serviceAreas.length ? context.serviceAreas.join(', ') : 'Not entered yet'}
                  <IntakeSourceSuffix
                    label={intakeSourceLabel(
                      context.intakeFieldSources,
                      'serviceAreas',
                      context.serviceAreas.join(', '),
                    )}
                  />
                </dd>
                <dt>How buyers get in touch</dt>
                <dd>
                  {displayLine(context.howBuyersContact)}
                  <IntakeSourceSuffix
                    label={intakeSourceLabel(
                      context.intakeFieldSources,
                      'howBuyersContact',
                      context.howBuyersContact ?? '',
                    )}
                  />
                </dd>
                <dt>Typical order value</dt>
                <dd>
                  {context.typicalOrderValue != null
                    ? String(context.typicalOrderValue)
                    : displayLine(context.orderValueHint)}
                  <IntakeSourceSuffix
                    label={intakeSourceLabel(
                      context.intakeFieldSources,
                      'orderValueHint',
                      context.typicalOrderValue != null
                        ? String(context.typicalOrderValue)
                        : (context.orderValueHint ?? ''),
                    )}
                  />
                </dd>
                <dt>Business hours</dt>
                <dd>
                  {context.businessHours.trim() ? context.businessHours : 'Not entered yet'}
                </dd>
              </dl>

              <PreviewCitiesFromSignup cities={context.previewCities} />

              <h3 style={{ marginTop: '1.25rem' }}>Fetched website</h3>
              {context.signupScrape.fetched ? (
                <>
                  <p>Fetched at: {String(context.signupScrape.fetchedAt)}</p>
                  <p>Homepage Tag Manager: {context.signupScrape.homepageGtmPublicId ?? 'none'}</p>
                  <ul>
                    {context.signupScrape.pages.map((p, i) => (
                      <li key={i}>{p.url}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p>{signupScrapeMessage(context) ?? 'Nothing fetched.'}</p>
              )}

              {context.signupScrape.fetched ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    void saveAndRefresh(() =>
                      adminOperatorCallApi.beforePageSource(businessId, {
                        pageSourceHome: String(fd.get('pageSourceHome') ?? ''),
                        pageSourceOther: String(fd.get('pageSourceOther') ?? ''),
                      }),
                    )
                  }}
                >
                  <h3>Upload page source (optional)</h3>
                  <label>
                    Homepage HTML
                    <textarea name="pageSourceHome" rows={4} style={{ width: '100%' }} />
                  </label>
                  <label>
                    Other pages HTML
                    <textarea name="pageSourceOther" rows={4} style={{ width: '100%' }} />
                  </label>
                  <button type="submit" className="btn btn-secondary">Save page source</button>
                  {stepSaved(context, 'before_page_source') ? <span> Saved.</span> : null}
                </form>
              ) : null}

              {stepSaved(context, 'start_call') ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: '1rem' }}
                  onClick={() => goToPhase('call')}
                >
                  Continue on the call
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: '1rem' }}
                  onClick={() =>
                    void saveAndRefresh(() => adminOperatorCallApi.startCall(businessId)).then(
                      (ctx) => {
                        if (ctx) goToPhase('call')
                      },
                    )
                  }
                >
                  Start the call
                </button>
              )}
            </section>
          ) : null}

          {phase === 'call' ? (
            <section>
              <ol>
                {CALL_STEPS.map((step, index) => {
                  const mark = callStepMark(context, step, callStep)
                  const stepSavedNow = isCallStepSaved(context, step)
                  const canOpen = allComplete || index <= maxReachableCallIndex
                  return (
                    <li key={step}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!canOpen}
                        onClick={() => {
                          if (canOpen) setCallStep(step)
                        }}
                      >
                        {CALL_STEP_LABELS[step]} —{' '}
                        {formatCallStepMarkLabel(mark, stepSavedNow)}
                      </button>
                    </li>
                  )
                })}
              </ol>

              <div className="actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={callStepIndex <= 0 && !allComplete}
                  onClick={() => {
                    if (callStepIndex > 0) setCallStep(CALL_STEPS[callStepIndex - 1])
                    else setPhase('before')
                  }}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={
                    !allComplete &&
                    (!currentStepSaved ||
                      callStepIndex >= CALL_STEPS.length - 1 ||
                      callStepIndex >= maxReachableCallIndex)
                  }
                  onClick={() => {
                    if (callStepIndex < CALL_STEPS.length - 1) {
                      setCallStep(CALL_STEPS[callStepIndex + 1])
                    }
                  }}
                >
                  Next
                </button>
                {allCallStepsSaved(context) ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setPhase('after')}
                  >
                    Continue after the call
                  </button>
                ) : null}
              </div>

              {callStep === 'account_settings' ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    void saveAndRefresh(() =>
                      adminOperatorCallApi.callAccountSettings(businessId, {
                        accountCurrencyCode: fd.get('accountCurrencyCode'),
                        accountTimeZone: fd.get('accountTimeZone'),
                        businessCountry: fd.get('businessCountry'),
                      }),
                    )
                  }}
                >
                  <p className="say-this">Say: confirm currency, time zone, and country.</p>
                  <label>
                    Currency
                    <select name="accountCurrencyCode" defaultValue={context.accountCurrencyCode ?? 'USD'}>
                      {SIGNUP_ACCOUNT_CURRENCIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Time zone
                    <select name="accountTimeZone" defaultValue={context.accountTimeZone ?? ''}>
                      <option value="">Select time zone</option>
                      {timeZoneOptions.map((tz) => (
                        <option key={tz} value={tz}>{formatTimeZoneSelectLabel(tz)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Country
                    <select name="businessCountry" defaultValue={context.businessCountry ?? ''}>
                      <option value="">Select country</option>
                      {countryOptions.map((opt) => (
                        <option key={opt.code} value={opt.code}>{opt.name}</option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="btn btn-primary">Save</button>
                  {currentStepSaved ? <span> Saved.</span> : null}
                </form>
              ) : null}

              {callStep === 'business_answers' ? (
                <form
                  onSubmit={(e: FormEvent<HTMLFormElement>) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    const weeklyCapacityNotSure = fd.get('weeklyCapacityNotSure') === 'on'
                    const weeklyCapacityRaw = fd.get('weeklyCapacity')
                    void saveAndRefresh(() =>
                      adminOperatorCallApi.callBusinessAnswers(businessId, {
                        services: fd.get('services') ?? undefined,
                        serviceAreas: fd.get('serviceAreas') ?? undefined,
                        whoBuysToday: fd.get('whoBuysToday') ?? undefined,
                        howBuyersContact: fd.get('howBuyersContact') ?? undefined,
                        businessHours: fd.get('businessHours') ?? undefined,
                        orderValueHint: fd.get('orderValueHint') ?? undefined,
                        orderValueUnknown: fd.get('orderValueUnknown') === 'on',
                        ...(weeklyCapacityNotSure
                          ? { weeklyCapacityNotSure: true }
                          : weeklyCapacityRaw != null && String(weeklyCapacityRaw).trim() !== ''
                            ? { weeklyCapacity: weeklyCapacityRaw }
                            : {}),
                        ...(fd.get('grossProfitNotSure') === 'on'
                          ? { grossProfitNotSure: true }
                          : { grossProfitPerJob: fd.get('grossProfitPerJob') ?? undefined }),
                        nextBuyerStep: fd.get('nextBuyerStep') ?? undefined,
                      }),
                    )
                  }}
                >
                  <p className="say-this">Say: read back answers; ask only blanks.</p>
                  <label>
                    What they sell (comma-separated)
                    <input name="services" defaultValue={context.services.join(', ')} />
                  </label>
                  <label>
                    Where they serve (comma-separated)
                    <input name="serviceAreas" defaultValue={context.serviceAreas.join(', ')} />
                  </label>
                  <PreviewCitiesFromSignup cities={context.previewCities} />
                  <label>Who buys <input name="whoBuysToday" defaultValue={context.whoBuysToday ?? ''} /></label>
                  <label>How contact <input name="howBuyersContact" defaultValue={context.howBuyersContact ?? ''} /></label>
                  <label>
                    Business hours
                    <input name="businessHours" defaultValue={context.businessHours} />
                  </label>
                  <label>
                    Weekly new-customer capacity (whole number)
                    <input
                      name="weeklyCapacity"
                      inputMode="numeric"
                      defaultValue={
                        context.weeklyCapacityStatus === 'known' && context.weeklyCapacity != null
                          ? String(context.weeklyCapacity)
                          : ''
                      }
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      name="weeklyCapacityNotSure"
                      defaultChecked={context.weeklyCapacityStatus === 'not_sure'}
                    />{' '}
                    Weekly capacity not sure
                  </label>
                  <label>
                    Usual next buyer step
                    <select name="nextBuyerStep" defaultValue={context.nextBuyerStep ?? ''}>
                      <option value="">Select next step</option>
                      <option value="call_back">Call back</option>
                      <option value="quote">Quote</option>
                      <option value="visit">Visit</option>
                      <option value="booking">Booking</option>
                      <option value="not_sure">Not sure</option>
                    </select>
                  </label>
                  <label>
                    Order value (number)
                    <input
                      name="orderValueHint"
                      defaultValue={
                        context.typicalOrderValue != null
                          ? String(context.typicalOrderValue)
                          : (context.orderValueHint ?? '')
                      }
                    />
                  </label>
                  <label>
                    After parts and labor, about how many dollars do you keep on a typical job?
                    <input
                      name="grossProfitPerJob"
                      defaultValue={
                        context.grossProfitStatus === 'known' && context.grossProfitPerJob != null
                          ? String(context.grossProfitPerJob)
                          : ''
                      }
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      name="grossProfitNotSure"
                      defaultChecked={context.grossProfitStatus === 'not_sure'}
                    />{' '}
                    Not sure (gross profit after parts and labor)
                  </label>
                  <label><input type="checkbox" name="orderValueUnknown" /> Unknown order value (needs follow-up)</label>
                  <button type="submit" className="btn btn-primary">Save</button>
                  {currentStepSaved ? <span> Saved.</span> : null}
                </form>
              ) : null}

              {callStep === 'website' ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    void saveAndRefresh(() =>
                      adminOperatorCallApi.callWebsite(businessId, {
                        noWebsite: fd.get('noWebsite') === 'on',
                        websiteUrl: fd.get('websiteUrl'),
                        ctaNote: fd.get('ctaNote'),
                        triggerFetch: false,
                      }),
                    )
                  }}
                >
                  <p className="say-this">Say: confirm website or no website.</p>
                  <label><input type="checkbox" name="noWebsite" /> No website</label>
                  <label>Website <input name="websiteUrl" defaultValue={context.websiteUrl ?? ''} /></label>
                  <label>CTA note (not final) <input name="ctaNote" /></label>
                  <button type="submit" className="btn btn-primary">Save (no fetch)</button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ marginLeft: '0.5rem' }}
                    onClick={() => {
                      const url = document.querySelector<HTMLInputElement>('input[name="websiteUrl"]')?.value
                      void saveAndRefresh(() =>
                        adminOperatorCallApi.callWebsite(businessId, {
                          websiteUrl: url,
                          triggerFetch: true,
                        }),
                      )
                    }}
                  >
                    Save and fetch
                  </button>
                  {currentStepSaved ? <span> Saved.</span> : null}
                </form>
              ) : null}

              {callStep === 'goal_choice' ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    void saveAndRefresh(() =>
                      adminOperatorCallApi.callGoalChoice(businessId, {
                        primary: fd.get('primary'),
                        noFormAd: fd.get('noFormAd') === 'on',
                      }),
                    )
                  }}
                >
                  <p className="say-this">Say: choose calls, form, or both.</p>
                  {!context.callsAllowed ? <p>Calls not on forwarding-number list for this country.</p> : null}
                  <label>
                    Primary
                    <select name="primary" defaultValue={context.goals?.primary ?? 'forms'}>
                      <option value="forms">forms</option>
                      {context.callsAllowed ? <option value="calls">calls</option> : null}
                      {context.callsAllowed ? <option value="both">both</option> : null}
                    </select>
                  </label>
                  <label><input type="checkbox" name="noFormAd" /> No form ad</label>
                  <button type="submit" className="btn btn-primary">Save</button>
                  {currentStepSaved ? <span> Saved.</span> : null}
                </form>
              ) : null}

              {callStep === 'permission' ? (
                <div>
                  <p className="say-this">Say: confirm Zuggernaut creates account, MCC link, billing.</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      void saveAndRefresh(() =>
                        adminOperatorCallApi.callPermission(businessId, { managedConsent: true }),
                      )
                    }
                  >
                    Save managed yes
                  </button>
                  <form
                    style={{ marginTop: '0.75rem' }}
                    onSubmit={(e) => {
                      e.preventDefault()
                      const fd = new FormData(e.currentTarget)
                      void saveAndRefresh(() =>
                        adminOperatorCallApi.callPermission(businessId, {
                          useOwnAccount: true,
                          managerLinkAccepted: fd.get('managerLinkAccepted') === 'on',
                          ownAccountBillingOk: fd.get('ownAccountBillingOk') === 'on',
                          ownAccountCurrencyMatch: fd.get('ownAccountCurrencyMatch') === 'on',
                        }),
                      )
                    }}
                  >
                    <p>Own Google Ads account</p>
                    <label>
                      <input type="checkbox" name="managerLinkAccepted" /> Manager link accepted on the call
                    </label>
                    <label>
                      <input type="checkbox" name="ownAccountBillingOk" /> Google billing already set
                    </label>
                    <label>
                      <input type="checkbox" name="ownAccountCurrencyMatch" /> Currency matches that account
                    </label>
                    <button type="submit" className="btn btn-secondary">Save own account</button>
                  </form>
                  {currentStepSaved ? <span> Saved.</span> : null}
                </div>
              ) : null}

              {callStep === 'snippet' ? (
                <div>
                  <p className="say-this">Say: check live page for GTM, gtag, hard-coded conversion.</p>
                  {!websiteOnCall ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() =>
                        void saveAndRefresh(() =>
                          adminOperatorCallApi.callSnippetNew(businessId, { notApplicable: true }),
                        )
                      }
                    >
                      No website / not applicable
                    </button>
                  ) : (
                    <>
                      <p>Live check result</p>
                      <div className="actions" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() =>
                            void saveAndRefresh(() =>
                              adminOperatorCallApi.callLiveCheck(businessId, {
                                liveCheckResult: 'existing_gtm',
                              }),
                            )
                          }
                        >
                          Existing Tag Manager box
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() =>
                            void saveAndRefresh(() =>
                              adminOperatorCallApi.callLiveCheck(businessId, {
                                liveCheckResult: 'no_google_tag',
                              }),
                            )
                          }
                        >
                          No Google tag
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() =>
                            void saveAndRefresh(() =>
                              adminOperatorCallApi.callLiveCheck(businessId, {
                                liveCheckResult: 'hard_coded_no_gtm',
                              }),
                            )
                          }
                        >
                          Hard-coded conversion, no box
                        </button>
                      </div>

                      {liveCheck === 'existing_gtm' || liveCheck === 'no_google_tag' ? (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ marginTop: '0.75rem' }}
                          onClick={() =>
                            void saveAndRefresh(() =>
                              adminOperatorCallApi.callSnippetNew(businessId, { snippetPending: true }),
                            )
                          }
                        >
                          Snippet pending (reschedule)
                        </button>
                      ) : null}

                      {liveCheck === 'existing_gtm' ? (
                        <div style={{ marginTop: '0.75rem' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() =>
                              void saveAndRefresh(() =>
                                adminOperatorCallApi.callSnippetExistingGtm(businessId, {
                                  publishAccessGranted: true,
                                }),
                              )
                            }
                          >
                            Publish access granted (zuggernaut.work@gmail.com)
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ marginLeft: '0.5rem' }}
                            onClick={() =>
                              void saveAndRefresh(() =>
                                adminOperatorCallApi.callSnippetExistingGtm(businessId, {
                                  publishAccessGranted: false,
                                }),
                              )
                            }
                          >
                            No publish access (no form ad)
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ marginTop: '0.75rem', display: 'block' }}
                            onClick={() => {
                              const call = (context.operatorCallWorkflow as { call?: { publishAccessGranted?: boolean } })
                                ?.call
                              void saveAndRefresh(() =>
                                adminOperatorCallApi.callSnippetExistingGtm(businessId, {
                                  publishAccessGranted: call?.publishAccessGranted === true,
                                  snippetInstalled: true,
                                }),
                              )
                            }}
                          >
                            Mark snippet installed on live site
                          </button>
                        </div>
                      ) : null}

                      {liveCheck === 'no_google_tag' ? (
                        <div style={{ marginTop: '0.75rem' }}>
                          {gtmContainerExists ? (
                            <p>Tag Manager container already exists for this business.</p>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={async () => {
                                setGtmError(null)
                                try {
                                  await createGtmBusinessSetupContainer(businessId)
                                  setGtmContainerExists(true)
                                } catch (err) {
                                  if (err instanceof ApiError) {
                                    setGtmError(
                                      err.message.includes('GTM') || err.message.includes('account')
                                        ? 'Connect Tag Manager manually for this business, then retry.'
                                        : err.message,
                                    )
                                  } else setGtmError('Container create failed.')
                                }
                              }}
                            >
                              Create container (product)
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ marginLeft: '0.5rem' }}
                            onClick={() =>
                              void saveAndRefresh(() =>
                                adminOperatorCallApi.callSnippetNew(businessId, { snippetInstalled: true }),
                              )
                            }
                          >
                            Mark snippet installed on live site
                          </button>
                          {gtmError ? <p style={{ color: 'crimson' }}>{gtmError}</p> : null}
                        </div>
                      ) : null}

                      {liveCheck === 'hard_coded_no_gtm' ? (
                        <form
                          style={{ marginTop: '0.75rem' }}
                          onSubmit={(e) => {
                            e.preventDefault()
                            const fd = new FormData(e.currentTarget)
                            void saveAndRefresh(() =>
                              adminOperatorCallApi.callSnippetPasted(businessId, {
                                noFormAd: fd.get('noFormAd') === 'on',
                                pastedCodeRemoved: fd.get('pastedCodeRemoved'),
                                existingConversionId: fd.get('existingConversionId'),
                                existingConversionLabel: fd.get('existingConversionLabel'),
                              }),
                            )
                          }}
                        >
                          <label>
                            <input type="checkbox" name="noFormAd" defaultChecked /> No form ad
                          </label>
                          <label>
                            What was removed (if replaced)
                            <input name="pastedCodeRemoved" />
                          </label>
                          <label>
                            Existing conversion ID
                            <input name="existingConversionId" />
                          </label>
                          <label>
                            Existing conversion label
                            <input name="existingConversionLabel" />
                          </label>
                          <button type="submit" className="btn btn-primary">Save pasted code</button>
                        </form>
                      ) : null}
                    </>
                  )}
                  {currentStepSaved ? <p style={{ marginTop: '0.75rem' }}>Saved.</p> : null}
                </div>
              ) : null}

              {callStep === 'close' ? (
                <div>
                  <p className="say-this">
                    Say: a test lead marked TEST — Zuggernaut will be sent later; do not send on the call.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      void saveAndRefresh(() => adminOperatorCallApi.callClose(businessId)).then((ctx) => {
                        if (!ctx) return
                        if (allRequiredStepsSaved(ctx)) return
                        if (allCallStepsSaved(ctx) && !isAfterWorkComplete(ctx)) {
                          setPhase('after')
                        }
                      })
                    }
                  >
                    Save close statement
                  </button>
                  {currentStepSaved ? <span> Saved.</span> : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {phase === 'after' ? (
            <section>
              {needsAfterPageSource(context) ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    void saveAndRefresh(() =>
                      adminOperatorCallApi.afterPageSource(businessId, {
                        pageSourceHome: fd.get('pageSourceHome'),
                        pageSourceOther: fd.get('pageSourceOther'),
                      }),
                    )
                  }}
                >
                  <h3>New page source (website changed on call)</h3>
                  <label>Homepage HTML <textarea name="pageSourceHome" rows={3} style={{ width: '100%' }} /></label>
                  <label>Other pages HTML <textarea name="pageSourceOther" rows={3} style={{ width: '100%' }} /></label>
                  <button type="submit" className="btn btn-primary">Save page source</button>
                  {stepSaved(context, 'after_page_source') ? <span> Saved.</span> : null}
                </form>
              ) : null}

              {needsAfterFormFlow(context) ? (
                <>
                  <form
                    style={{ marginTop: '0.75rem' }}
                    onSubmit={(e) => {
                      e.preventDefault()
                      const fd = new FormData(e.currentTarget)
                      void saveAndRefresh(() =>
                        adminOperatorCallApi.afterFormResult(businessId, {
                          formAfterSubmit: fd.get('formAfterSubmit'),
                          tagTrigger: fd.get('tagTrigger'),
                          noFormAd: fd.get('noFormAd') === 'on',
                        }),
                      )
                    }}
                  >
                    <h3>Form result</h3>
                    <label>After submit <input name="formAfterSubmit" /></label>
                    <label>Tag trigger <input name="tagTrigger" /></label>
                    <label><input type="checkbox" name="noFormAd" /> No form ad</label>
                    <button type="submit" className="btn btn-primary">Save form result</button>
                    {stepSaved(context, 'after_form_result') ? <span> Saved.</span> : null}
                  </form>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ marginTop: '0.75rem' }}
                    disabled={!stepSaved(context, 'after_form_result')}
                    onClick={() => void saveAndRefresh(() => adminOperatorCallApi.afterTestLeadPassed(businessId))}
                  >
                    Mark test lead passed
                  </button>
                  {stepSaved(context, 'after_test_lead_passed') ? <span> Saved.</span> : null}
                </>
              ) : null}

              {!needsAfterPageSource(context) && !needsAfterFormFlow(context) ? (
                <p>No after-call entries are required for this business.</p>
              ) : null}

              <button
                type="button"
                className="btn btn-secondary"
                style={{ marginTop: '1rem' }}
                onClick={() => setPhase('call')}
              >
                Back to on the call
              </button>
            </section>
          ) : null}
        </>
      )}
    </PageLayout>
  )
}
