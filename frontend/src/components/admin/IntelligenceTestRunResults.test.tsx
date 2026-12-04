import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { IntelligenceTestRunDetail } from '../../api/intelligenceTestRuns'
import {
  buildIntelligenceTestStrategySummaries,
  IntelligenceTestRunResults,
} from './IntelligenceTestRunResults'

const readyPlanDetail: IntelligenceTestRunDetail = {
  run: {
    id: 'run-ready',
    state: 'finished',
    startedAt: '2026-12-01T09:43:48.344Z',
    endedAt: '2026-12-01T09:45:03.686Z',
    planLevel: 'starter',
    testBusinessId: 'biz',
    stopStep: null,
    stopCode: null,
    lookupOutcome: 'succeeded',
    lookupRefusalCode: null,
    formInputs: {
      businessName: 'MioSalon',
      website: 'https://www.miosalon.com/',
      country: 'US',
      offer: 'Salon and Spa Software',
      buyer: 'Salon and spa owners',
      serviceArea: 'Round Rock, Texas',
      buyerContactMethod: 'Website form',
      nextBuyerStep: 'quote',
      planLevel: 'starter',
      jobValue: 'not_sure',
      grossProfit: 'not_sure',
      weeklyCapacity: 'not_sure',
    },
    googleAdsConnectionId: null,
    googleAdsConnectionBusinessId: null,
    connectionContextCleanupError: null,
  },
  steps: [
    {
      ordinal: 5,
      name: 'signup_scrape',
      status: 'succeeded',
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: '2026-01-01T00:01:00.000Z',
      code: null,
      result: { pageCount: 15, status: 'SUCCEEDED' },
    },
    {
      ordinal: 11,
      name: 'generate_immutable_plan',
      status: 'succeeded',
      startedAt: '2026-01-01T00:04:00.000Z',
      endedAt: '2026-01-01T00:05:00.000Z',
      code: null,
      result: {
        planId: 'plan-1',
        status: 'ready',
        planTier: 'starter',
        combinedCeilingMicros: 10_000_000,
        flags: [],
        blockers: [{ code: 'order_value_missing', owner: 'operator', message: 'Order value missing' }],
        refusal: false,
        recommended: {
          action: 'forms',
          offer: 'Salon and Spa Software',
          place: 'Round Rock, Texas',
          finalUrl: 'https://www.miosalon.com/',
          keywords: [{ text: 'salon and spa software round rock texas' }],
          headlines: [{ text: 'Get a quote' }],
          descriptions: [{ text: 'Trusted software' }],
          recommendationMicros: 42_000_000,
          createdBudgetMicros: 42_000_000,
          learningMinimumMicros: 42_000_000,
          campaignMode: 'learning',
          jobValue: 350,
          grossProfitStatus: 'not_sure',
          grossProfitAssumptionLabel: 'half_of_job_value',
          assumedGrossMargin: 0.5,
          estimatedGrossProfit: 175,
          targetCostPerJob: 70,
          targetCostPerJobGrossProfitShareApplied: false,
          maxCpcMicros: 14_000_000,
          bidCapMicros: 14_000_000,
          clicksPerDay: 3,
          learningClickDivisor: 5,
          learningClicksPerDay: 3,
        },
        alternative: null,
        campaignPreview: {
          campaign: {
            name: 'MioSalon — Salon and Spa Software [recommended]',
            budget: {
              name: 'MioSalon budget recommended plan-1',
              amountMicros: 42_000_000,
            },
          },
          adGroup: { name: 'MioSalon — Salon and Spa Software' },
          ad: {
            finalUrl: 'https://www.miosalon.com/',
            headlines: ['Get a quote'],
            descriptions: ['Trusted software'],
          },
          keywords: [{ text: 'salon and spa software round rock texas', matchType: 'PHRASE', index: 0 }],
          geoTargetConstant: '',
          languageResourceName: '',
          negatives: [],
          action: 'forms',
        },
      },
    },
  ],
  observability: {
    missingMedianRecommendationEqualsFloor: true,
    jobValueLoweredWithoutFlag: false,
    orderValueMissingFlagPresent: true,
  },
}

describe('buildIntelligenceTestStrategySummaries', () => {
  it('builds business and marketing lines from a ready plan', () => {
    const summaries = buildIntelligenceTestStrategySummaries(readyPlanDetail, 'USD')
    expect(summaries.business.some((l) => l.includes('MioSalon'))).toBe(true)
    expect(summaries.business.some((l) => l.includes('15 pages'))).toBe(true)
    expect(summaries.marketing.some((l) => l.includes('Website form leads'))).toBe(true)
    expect(summaries.marketing.some((l) => l.includes('salon and spa software round rock texas'))).toBe(true)
  })

  it('states learning campaign bid assumptions and that top-of-page is not the bid', () => {
    const learningDetail: IntelligenceTestRunDetail = {
      ...readyPlanDetail,
      run: {
        ...readyPlanDetail.run,
        formInputs: { ...readyPlanDetail.run.formInputs, jobValue: '350' },
      },
      steps: [
        readyPlanDetail.steps[0],
        {
          ...readyPlanDetail.steps[1],
          result: {
            ...readyPlanDetail.steps[1].result,
            blockers: [],
            recommended: {
              ...(readyPlanDetail.steps[1].result as { recommended: Record<string, unknown> }).recommended,
            },
          },
        },
      ],
    }
    const summaries = buildIntelligenceTestStrategySummaries(learningDetail, 'USD')
    expect(
      summaries.marketing.some((l) =>
        l.includes('learning campaign because no clicks per booked job are known'),
      ),
    ).toBe(true)
    expect(summaries.marketing.some((l) => l.includes('bid divisor 5'))).toBe(true)
    expect(summaries.marketing.some((l) => l.includes('not the campaign bid'))).toBe(true)
    expect(summaries.marketing.some((l) => l.includes('Learning max CPC bid'))).toBe(true)
  })
})

describe('IntelligenceTestRunResults', () => {
  it('renders readable strategy sections at the bottom', () => {
    render(<IntelligenceTestRunResults detail={readyPlanDetail} />)
    expect(screen.getByRole('heading', { name: /Business strategy \(readable\)/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Marketing strategy \(readable\)/i })).toBeInTheDocument()
    expect(screen.getByText(/MioSalon sells/)).toBeInTheDocument()
    expect(screen.getByText(/Landing page: https:\/\/www.miosalon.com\//)).toBeInTheDocument()
  })

  it('renders measured keyword_lookup fields including kept and negatives', () => {
    const detail: IntelligenceTestRunDetail = {
      ...readyPlanDetail,
      steps: [
        {
          ordinal: 9,
          name: 'keyword_lookup',
          status: 'succeeded',
          startedAt: '2026-01-01T00:03:00.000Z',
          endedAt: '2026-01-01T00:03:30.000Z',
          code: null,
          result: {
            place: 'Round Rock, Texas',
            geoTargetResourceName: 'geoTargetConstants/2001',
            accountCurrencyCode: 'USD',
            modelId: 'gpt-4o-mini',
            promptVersion: 'seeds-v3',
            acceptedSeeds: ['salon software'],
            laterOffers: ['nail salon booking'],
            rejectedSeeds: [{ seed: 'solo', reason: 'word_count' }],
            phrases: [
              {
                text: 'salon software near me',
                monthlySearches: 100,
                averageCpc: 2.5,
                lowTopOfPageBid: 1.8,
                highTopOfPageBid: 4,
                competition: 'MEDIUM',
              },
            ],
            kept: [{ text: 'salon software near me', maxCpcMicros: 1_800_000 }],
            negatives: ['jobs'],
            flagged: [],
          },
        },
        ...readyPlanDetail.steps,
      ],
    }
    render(<IntelligenceTestRunResults detail={detail} />)
    expect(screen.getByText('Kept')).toBeInTheDocument()
    expect(screen.getAllByText('Negatives').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Flagged')).toBeInTheDocument()
    expect(screen.getByText('Geo id')).toBeInTheDocument()
    expect(screen.getByText('Accepted seeds')).toBeInTheDocument()
    expect(screen.getByText('Rejected seeds')).toBeInTheDocument()
    expect(screen.getByText('Model id')).toBeInTheDocument()
    expect(screen.getByText('Prompt version')).toBeInTheDocument()
    expect(screen.getByText('Later offers')).toBeInTheDocument()
    expect(screen.getByText(/nail salon booking/)).toBeInTheDocument()
    expect(screen.getByText(/solo \(word_count\)/)).toBeInTheDocument()
  })

  it('renders learning plan bid fields on generate_immutable_plan', () => {
    render(<IntelligenceTestRunResults detail={readyPlanDetail} />)
    expect(screen.getByText('Campaign mode')).toBeInTheDocument()
    expect(screen.getByText('learning')).toBeInTheDocument()
    expect(screen.getByText('Target cost per job')).toBeInTheDocument()
    expect(screen.getByText('Clicks per day')).toBeInTheDocument()
    expect(screen.getByText('Learning click divisor')).toBeInTheDocument()
    expect(screen.getByText('Learning clicks per day (assumption)')).toBeInTheDocument()
    expect(screen.getByText('Review screen')).toBeInTheDocument()
    expect(screen.getByText(/this is an assumption/i)).toBeInTheDocument()
    expect(screen.getByText(/gross-profit share is not applied yet/i)).toBeInTheDocument()
    expect(screen.getByText(/Learning assumption: 5 clicks per booked job/i)).toBeInTheDocument()
  })

  it('shows known gross profit on the plan review screen without calling it an assumption', () => {
    const knownGrossDetail: IntelligenceTestRunDetail = {
      ...readyPlanDetail,
      steps: [
        readyPlanDetail.steps[0],
        {
          ...readyPlanDetail.steps[1],
          result: {
            ...readyPlanDetail.steps[1].result,
            blockers: [],
            recommended: {
              ...(readyPlanDetail.steps[1].result as { recommended: Record<string, unknown> }).recommended,
              grossProfitStatus: 'known',
              grossProfitAssumptionLabel: null,
              estimatedGrossProfit: 120,
              assumedGrossMargin: 120 / 350,
            },
          },
        },
      ],
    }
    render(<IntelligenceTestRunResults detail={knownGrossDetail} />)
    expect(screen.getByText(/you keep \$120.00/i)).toBeInTheDocument()
    expect(screen.queryByText(/this is an assumption \(half the job value\)/i)).not.toBeInTheDocument()
  })

  it('renders campaign preview aligned with recommended slot for a ready plan', () => {
    render(<IntelligenceTestRunResults detail={readyPlanDetail} />)
    const planResult = readyPlanDetail.steps.find((s) => s.name === 'generate_immutable_plan')?.result as {
      recommended: Record<string, unknown>
      campaignPreview: {
        campaign: { budget: { amountMicros: number } }
        ad: { headlines: string[]; descriptions: string[] }
        keywords: { text: string; maxCpcMicros?: number }[]
      }
    }
    const recommended = planResult.recommended
    const preview = planResult.campaignPreview
    expect(preview.campaign.budget.amountMicros).toBe(recommended.createdBudgetMicros)
    expect(preview.keywords.map((k) => ({ text: k.text, maxCpcMicros: k.maxCpcMicros }))).toEqual(
      (recommended.keywords as { text: string; maxCpcMicros?: number }[]).map((k) => ({
        text: k.text,
        maxCpcMicros: k.maxCpcMicros,
      })),
    )
    expect(preview.ad.headlines).toEqual(
      (recommended.headlines as { text: string }[]).map((row) => row.text),
    )
    expect(preview.ad.descriptions).toEqual(
      (recommended.descriptions as { text: string }[]).map((row) => row.text),
    )
    expect(screen.getByRole('heading', { name: /Campaign preview \(as of this test run\)/i })).toBeInTheDocument()
    expect(screen.getByText(/This campaign is reviewable/i)).toBeInTheDocument()
    expect(screen.getByText('Paused. Search only.')).toBeInTheDocument()
    expect(screen.getByText('MioSalon — Salon and Spa Software [recommended]')).toBeInTheDocument()
    const previewSection = screen
      .getByRole('heading', { name: /Campaign preview \(as of this test run\)/i })
      .closest('section')
    expect(previewSection).toBeTruthy()
    expect(within(previewSection as HTMLElement).getByText(/salon and spa software round rock texas/)).toBeInTheDocument()
    expect(screen.queryByText(/approve/i)).not.toBeInTheDocument()
  })

  it('shows blockers only for a refused plan campaign preview', () => {
    const refused: IntelligenceTestRunDetail = {
      ...readyPlanDetail,
      steps: [
        readyPlanDetail.steps[0],
        {
          ...readyPlanDetail.steps[1],
          result: {
            planId: 'plan-refused',
            status: 'refused',
            planTier: 'starter',
            blockers: [{ code: 'not_viable', message: 'Business not viable' }],
            refusal: true,
            flags: [],
            adsProviderIdsCreated: 0,
            recommended: null,
            campaignPreview: null,
          },
        },
      ],
    }
    render(<IntelligenceTestRunResults detail={refused} />)
    const previewSection = screen
      .getByRole('heading', { name: /Campaign preview \(as of this test run\)/i })
      .closest('section')
    expect(previewSection).toBeTruthy()
    expect(within(previewSection as HTMLElement).getByText(/No campaign can be created from this plan/i)).toBeInTheDocument()
    expect(within(previewSection as HTMLElement).getByText(/Business not viable/)).toBeInTheDocument()
    expect(screen.queryByText('Paused. Search only.')).not.toBeInTheDocument()
    expect(screen.queryByText('Daily budget')).not.toBeInTheDocument()
  })

  it('hides readable strategy sections while the run is still running', () => {
    const running: IntelligenceTestRunDetail = {
      ...readyPlanDetail,
      run: { ...readyPlanDetail.run, state: 'running', endedAt: null },
      steps: readyPlanDetail.steps.slice(0, 1),
    }
    render(<IntelligenceTestRunResults detail={running} />)
    expect(screen.queryByRole('heading', { name: /Business strategy \(readable\)/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Marketing strategy \(readable\)/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Marketing strategy was not written because the run did not finish/)).not.toBeInTheDocument()
  })
})