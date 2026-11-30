import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RequireAuth } from '../../app/RequireAuth'
import { RequirePlatformAdmin } from '../../app/RequirePlatformAdmin'
import { AuthProvider } from '../../hooks/useAuth'
import { OnboardingProvider } from '../../hooks/useOnboardingState'
import { AdminIntelligenceTestRunsPage } from './AdminIntelligenceTestRunsPage'

const hoisted = vi.hoisted(() => ({
  mockAuthMe: vi.fn(),
  mockList: vi.fn(),
  mockGetDetail: vi.fn(),
}))

vi.mock('../../api/auth', () => ({
  authMe: hoisted.mockAuthMe,
  authRegister: vi.fn(),
  authLogin: vi.fn(),
  authLogout: vi.fn().mockResolvedValue({ ok: true }),
}))

vi.mock('../../api/intelligenceTestRuns', () => ({
  listIntelligenceTestRuns: hoisted.mockList,
  getIntelligenceTestRunDetail: hoisted.mockGetDetail,
}))

const sampleDetail = {
  run: {
    id: 'run-2',
    state: 'finished' as const,
    startedAt: '2026-01-02T12:00:00.000Z',
    endedAt: '2026-01-02T12:10:00.000Z',
    planLevel: 'middle' as const,
    testBusinessId: 'biz-2',
    stopStep: null,
    stopCode: null,
    lookupOutcome: 'succeeded' as const,
    lookupRefusalCode: null,
    formInputs: {
      businessName: 'Saved Biz',
      website: 'https://saved.example',
      country: 'IN' as const,
      offer: 'Roofing',
      buyer: 'Owners',
      serviceArea: 'Mumbai',
      buyerContactMethod: 'Phone',
      nextBuyerStep: 'quote',
      planLevel: 'middle' as const,
      jobValue: '1000',
      weeklyCapacity: '3',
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
      startedAt: '2026-01-02T12:09:00.000Z',
      endedAt: '2026-01-02T12:10:00.000Z',
      code: null,
      result: { planId: 'saved-plan', status: 'ready', planTier: 'middle' },
    },
  ],
  observability: {
    missingMedianRecommendationEqualsFloor: false,
    jobValueLoweredWithoutFlag: false,
    orderValueMissingFlagPresent: false,
  },
}

function renderPage(platformAdmin = true) {
  hoisted.mockAuthMe.mockResolvedValue({
    user: {
      id: 'admin-1',
      email: 'admin@example.com',
      name: 'Admin',
      platformAdmin,
    },
  })

  return render(
    <MemoryRouter initialEntries={['/admin/intelligence-tests/runs']}>
      <Routes>
        <Route path="/" element={<div>Home page</div>} />
        <Route
          path="/admin/intelligence-tests/runs"
          element={
            <AuthProvider>
              <OnboardingProvider>
                <RequireAuth>
                  <RequirePlatformAdmin>
                    <AdminIntelligenceTestRunsPage />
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

describe('AdminIntelligenceTestRunsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    hoisted.mockList.mockResolvedValue({
      runs: [
        {
          id: 'run-new',
          state: 'finished',
          startedAt: '2026-01-03T00:00:00.000Z',
          endedAt: '2026-01-03T00:05:00.000Z',
          planLevel: 'starter',
          testBusinessId: 'biz-a',
          stopStep: null,
          stopCode: null,
          lookupOutcome: 'succeeded',
          lookupRefusalCode: null,
          formInputs: {
            businessName: 'Newer Biz',
            country: 'US',
            planLevel: 'starter',
          },
        },
        {
          id: 'run-old',
          state: 'stopped',
          startedAt: '2026-01-01T00:00:00.000Z',
          endedAt: '2026-01-01T00:01:00.000Z',
          planLevel: 'top',
          testBusinessId: 'biz-b',
          stopStep: 'signup_scrape',
          stopCode: 'scrape_failed',
          lookupOutcome: null,
          lookupRefusalCode: null,
          formInputs: {
            businessName: 'Older Biz',
            country: 'US',
            planLevel: 'top',
          },
        },
      ],
    })
    hoisted.mockGetDetail.mockResolvedValue(sampleDetail)
  })

  it('redirects non-admin users', async () => {
    renderPage(false)
    expect(await screen.findByText('Home page')).toBeInTheDocument()
  })

  it('lists runs with summary fields in API order', async () => {
    renderPage()
    expect(await screen.findByText('Newer Biz')).toBeInTheDocument()
    expect(screen.getByText('Older Biz')).toBeInTheDocument()
    const rows = screen.getAllByRole('row')
    expect(rows[1]).toHaveTextContent('Newer Biz')
    expect(rows[2]).toHaveTextContent('Older Biz')
  })

  it('opens a saved run with matching read-only results', async () => {
    renderPage()
    await screen.findByText('Older Biz')
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0])
    expect(await screen.findByText(/saved-plan/i)).toBeInTheDocument()
    expect(hoisted.mockGetDetail).toHaveBeenCalledWith('run-new')
  })

  it('shows the safety notice', async () => {
    renderPage()
    expect(await screen.findByText(/Only the newest running test/i)).toBeInTheDocument()
  })
})