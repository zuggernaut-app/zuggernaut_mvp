import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RequireAuth } from '../../app/RequireAuth'
import { RequirePlatformAdmin } from '../../app/RequirePlatformAdmin'
import { AuthProvider } from '../../hooks/useAuth'
import { OnboardingProvider } from '../../hooks/useOnboardingState'
import { ApiError } from '../../api/client'
import { AdminIntelligenceTestsPage } from './AdminIntelligenceTestsPage'
import { LOOKUP_REFUSED_BUDGET_LABEL } from '../../components/admin/IntelligenceTestRunResults'

const hoisted = vi.hoisted(() => ({
  mockAuthMe: vi.fn(),
  mockStart: vi.fn(),
  mockGetDetail: vi.fn(),
}))

vi.mock('../../api/auth', () => ({
  authMe: hoisted.mockAuthMe,
  authRegister: vi.fn(),
  authLogin: vi.fn(),
  authLogout: vi.fn().mockResolvedValue({ ok: true }),
}))

vi.mock('../../api/intelligenceTestRuns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intelligenceTestRuns')>()
  return {
    ...actual,
    startIntelligenceTestRun: hoisted.mockStart,
    getIntelligenceTestRunDetail: hoisted.mockGetDetail,
  }
})

function renderPage(platformAdmin = true, entry = '/admin/intelligence-tests') {
  hoisted.mockAuthMe.mockResolvedValue({
    user: {
      id: 'admin-1',
      email: 'admin@example.com',
      name: 'Admin',
      platformAdmin,
    },
  })

  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/" element={<div>Home page</div>} />
        <Route
          path="/admin/intelligence-tests"
          element={
            <AuthProvider>
              <OnboardingProvider>
                <RequireAuth>
                  <RequirePlatformAdmin>
                    <AdminIntelligenceTestsPage />
                  </RequirePlatformAdmin>
                </RequireAuth>
              </OnboardingProvider>
            </AuthProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

const finishedDetail = {
  run: {
    id: 'run-finished',
    state: 'finished' as const,
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: '2026-01-01T00:05:00.000Z',
    planLevel: 'starter' as const,
    testBusinessId: 'biz-1',
    stopStep: null,
    stopCode: null,
    lookupOutcome: 'succeeded' as const,
    lookupRefusalCode: null,
    formInputs: {
      businessName: 'MioSalon',
      website: 'https://www.miosalon.com/',
      country: 'US' as const,
      offer: 'Salon and Spa Software',
      buyer: 'Salon and spa owners',
      serviceArea: 'Round Rock, Texas',
      buyerContactMethod: 'Website form',
      nextBuyerStep: 'quote',
      planLevel: 'starter' as const,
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
      ordinal: 11,
      name: 'generate_immutable_plan',
      status: 'succeeded' as const,
      startedAt: '2026-01-01T00:04:00.000Z',
      endedAt: '2026-01-01T00:05:00.000Z',
      code: null,
      result: { planId: 'plan-1', status: 'ready', planTier: 'starter' },
    },
  ],
  observability: {
    missingMedianRecommendationEqualsFloor: false,
    jobValueLoweredWithoutFlag: false,
    orderValueMissingFlagPresent: false,
  },
}

describe('AdminIntelligenceTestsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    hoisted.mockStart.mockResolvedValue({ runId: 'run-1' })
    hoisted.mockGetDetail.mockResolvedValue(finishedDetail)
  })

  it('redirects non-admin users away', async () => {
    renderPage(false)
    expect(await screen.findByText('Home page')).toBeInTheDocument()
  })

  it('shows the safety notice', async () => {
    renderPage()
    expect(await screen.findByText(/Private intelligence test/i)).toBeInTheDocument()
  })

  it('rejects non-digit job value before submit', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Start intelligence test run/i })
    const jobValueNotSure = document.getElementById('intel-job-value-not-sure') as HTMLInputElement
    expect(jobValueNotSure?.checked).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: /Job value/i }), {
      target: { value: 'abc' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Start intelligence test run/i }))
    expect(await screen.findByText(/Job value must be digits only/i)).toBeInTheDocument()
    expect(hoisted.mockStart).not.toHaveBeenCalled()
  })

  it('surfaces API refusal codes verbatim', async () => {
    hoisted.mockStart.mockRejectedValue(
      new ApiError(400, 'Bad', 'test_config_missing'),
    )
    renderPage()
    await screen.findByRole('button', { name: /Start intelligence test run/i })
    fireEvent.click(screen.getByRole('button', { name: /Start intelligence test run/i }))
    expect(await screen.findByText(/API refusal: test_config_missing/)).toBeInTheDocument()
  })

  it('shows completed run steps ending at plan', async () => {
    hoisted.mockStart.mockResolvedValue({ runId: 'run-finished' })
    hoisted.mockGetDetail.mockResolvedValue(finishedDetail)
    renderPage()
    await screen.findByRole('button', { name: /Start intelligence test run/i })
    fireEvent.click(screen.getByRole('button', { name: /Start intelligence test run/i }))
    expect(await screen.findByText(/generate_immutable_plan/i)).toBeInTheDocument()
    await waitFor(() => {
      expect(hoisted.mockGetDetail).toHaveBeenCalled()
    })
  })

  it('shows refused lookup code and No budget without budget figures', async () => {
    const refusedDetail = {
      ...finishedDetail,
      run: {
        ...finishedDetail.run,
        id: 'run-refused',
        lookupOutcome: 'refused' as const,
        lookupRefusalCode: 'no_place',
      },
      steps: [
        {
          ordinal: 9,
          name: 'keyword_lookup',
          status: 'succeeded' as const,
          startedAt: '2026-01-01T00:03:00.000Z',
          endedAt: '2026-01-01T00:03:30.000Z',
          code: 'no_place',
          result: { refused: true, code: 'no_place' },
        },
        {
          ordinal: 11,
          name: 'generate_immutable_plan',
          status: 'succeeded' as const,
          startedAt: '2026-01-01T00:04:00.000Z',
          endedAt: '2026-01-01T00:05:00.000Z',
          code: null,
          result: {
            planId: 'plan-1',
            status: 'draft',
            planTier: 'starter',
            combinedCeilingMicros: 99_000_000,
          },
        },
      ],
    }
    hoisted.mockGetDetail.mockResolvedValue(refusedDetail)
    renderPage()
    await screen.findByRole('button', { name: /Start intelligence test run/i })
    hoisted.mockStart.mockResolvedValue({ runId: 'run-refused' })
    fireEvent.click(screen.getByRole('button', { name: /Start intelligence test run/i }))
    expect(await screen.findByText('no_place')).toBeInTheDocument()
    expect(screen.getAllByText(LOOKUP_REFUSED_BUDGET_LABEL).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Combined ceiling/i)).not.toBeInTheDocument()
  })
})