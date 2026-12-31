import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi, beforeEach } from 'vitest'

import type { OperatorCallContext } from '../../api/adminOperatorCall'
import { AdminOperatorBusinessPage, intakeSourceLabel } from './AdminOperatorBusinessPage'

vi.mock('../../components/layout/PageLayout', () => ({
  PageLayout: ({
    children,
    title,
  }: {
    children: ReactNode
    title?: string
  }) => (
    <div>
      {title ? <h1>{title}</h1> : null}
      {children}
    </div>
  ),
}))

vi.mock('../../api/adminOperatorCall', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/adminOperatorCall')>()
  return {
    ...actual,
    adminGetOperatorCallContext: vi.fn(),
    adminOperatorCallApi: {
      ...actual.adminOperatorCallApi,
      startCall: vi.fn(),
    },
  }
})

vi.mock('../../api/integrations', () => ({
  fetchIntegrationStatus: vi.fn().mockResolvedValue({ connections: {} }),
  createGtmBusinessSetupContainer: vi.fn(),
}))

import { adminGetOperatorCallContext } from '../../api/adminOperatorCall'

const businessId = '507f1f77bcf86cd799439011'

function baseContext(overrides: Partial<OperatorCallContext> = {}): OperatorCallContext {
  return {
    businessId,
    userId: '507f1f77bcf86cd799439012',
    customerEmail: 'owner@example.com',
    operatorListStatus: 'signup_complete',
    signupCompletedAt: '2026-01-01T00:00:00.000Z',
    businessName: 'Acme Plumbing',
    businessCountry: null,
    accountCurrencyCode: null,
    accountTimeZone: null,
    websiteUrl: 'https://acme.example',
    services: ['Plumbing'],
    serviceAreas: ['Austin'],
    previewCities: ['Austin', 'Dallas'],
    intakeFieldSources: {
      businessName: 'ai_guess',
      services: 'customer',
    },
    whoBuysToday: null,
    howBuyersContact: '',
    orderValueHint: '500',
    goals: null,
    managedAdsAccountConsentAt: null,
    operatorCallWorkflow: { stepSavedAt: {} },
    signupScrape: {
      fetched: false,
      pages: [],
      fetchedAt: null,
      homepageGtmPublicId: null,
      status: null,
      websiteUrl: null,
    },
    callsAllowed: true,
    contactMethods: null,
    businessHours: '',
    typicalOrderValue: null,
    weeklyCapacity: null,
    weeklyCapacityStatus: null,
    grossProfitPerJob: null,
    grossProfitStatus: null,
    nextBuyerStep: null,
    ...overrides,
  }
}

function renderPage(initialPath = `/admin/businesses/${businessId}/operator`): void {
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/admin/businesses/:businessId/operator" element={<AdminOperatorBusinessPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('intakeSourceLabel', () => {
  it('maps customer and ai_guess', () => {
    expect(intakeSourceLabel({ businessName: 'customer' }, 'businessName', 'Acme')).toBe(
      'Confirmed by owner',
    )
    expect(intakeSourceLabel({ businessName: 'ai_guess' }, 'businessName', 'Acme')).toBe(
      'Site guess',
    )
  })

  it('returns null for blank answers or missing sources', () => {
    expect(intakeSourceLabel({ businessName: 'ai_guess' }, 'businessName', '  ')).toBeNull()
    expect(intakeSourceLabel({}, 'businessName', 'Acme')).toBeNull()
  })
})

describe('AdminOperatorBusinessPage guest intake display', () => {
  beforeEach(() => {
    vi.mocked(adminGetOperatorCallContext).mockReset()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('shows preview cities and intake labels on before-call review', async () => {
    vi.mocked(adminGetOperatorCallContext).mockResolvedValue({
      context: baseContext(),
    })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'Cities from the preview (not confirmed places)' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Dallas')).toBeInTheDocument()
    expect(screen.getByText(/Site guess/)).toBeInTheDocument()
    expect(screen.getByText(/Confirmed by owner/)).toBeInTheDocument()
  })

  it('shows none were saved when preview cities empty', async () => {
    vi.mocked(adminGetOperatorCallContext).mockResolvedValue({
      context: baseContext({ previewCities: [], intakeFieldSources: {} }),
    })
    renderPage()
    expect(await screen.findByText('None were saved.')).toBeInTheDocument()
  })

  it('shows preview cities beside places on business answers step', async () => {
    vi.mocked(adminGetOperatorCallContext).mockResolvedValue({
      context: baseContext({
        operatorCallWorkflow: {
          stepSavedAt: {
            start_call: '2026-01-01T00:00:00.000Z',
            call_account_settings: '2026-01-01T00:00:00.000Z',
          },
        },
      }),
    })
    renderPage()
    await screen.findByText('On the call — step 2 of 7')
    const businessAnswersStep = await screen.findByRole('button', { name: /^business answers/i })
    businessAnswersStep.click()
    expect(
      await screen.findByRole('heading', { name: 'Cities from the preview (not confirmed places)' }),
    ).toBeInTheDocument()
    const placesInput = document.querySelector(
      'input[name="serviceAreas"]',
    ) as HTMLInputElement
    expect(placesInput?.value).toBe('Austin')
  })
})