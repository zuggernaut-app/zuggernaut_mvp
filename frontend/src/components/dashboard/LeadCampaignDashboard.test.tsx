import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import { LeadCampaignDashboard } from './LeadCampaignDashboard'

vi.mock('../../api/leadCampaigns', () => ({
  getLeadCampaignDashboard: vi.fn().mockResolvedValue({
    businessId: '507f1f77bcf86cd799439011',
    currency: 'USD',
    slots: { recommended: null, alternative: null },
    marketingPlanCustomerBlocked: {
      owner: 'operator',
      customerMessage: 'working_on_it',
      title: 'Working on it',
    },
    marketingAiPlanStartGateAvailable: false,
    stale: false,
  }),
  evaluateLeadCampaignStartGate: vi.fn(),
  confirmLeadCampaignBudget: vi.fn(),
  pauseLeadCampaignSlot: vi.fn(),
}))

describe('LeadCampaignDashboard', () => {
  it('shows working on it when the start gate is unavailable', async () => {
    render(<LeadCampaignDashboard businessId="507f1f77bcf86cd799439011" />)
    expect(await screen.findByText(/We're working on it/i)).toBeInTheDocument()
  })

  it('shows spend and zero counted calls without cost per counted call', async () => {
    const { getLeadCampaignDashboard } = await import('../../api/leadCampaigns')
    vi.mocked(getLeadCampaignDashboard).mockResolvedValueOnce({
      businessId: '507f1f77bcf86cd799439011',
      currency: 'USD',
      slots: {
        recommended: {
          slot: 'recommended',
          reservedAt: '2026-01-01T00:00:00.000Z',
          reviewStatus: 'approved',
          liveStatus: 'ENABLED',
          action: 'calls',
          budgetConfirmedAt: '2026-01-01T00:00:00.000Z',
          committedBudgetMicros: 10_000_000,
          amountMicros: 10_000_000,
          offer: 'Plumbing',
        },
        alternative: null,
      },
      marketingPlanCustomerBlocked: null,
      marketingAiPlanStartGateAvailable: false,
      stale: false,
      leadCampaignPerformance: {
        lastCheckedAt: '2026-01-02T12:00:00.000Z',
        spendAmount: 42.5,
        countedCallCount: 0,
        costPerCountedCall: null,
        liveStatus: 'ENABLED',
      },
    } as Awaited<ReturnType<typeof getLeadCampaignDashboard>>)

    render(<LeadCampaignDashboard businessId="507f1f77bcf86cd799439011" />)

    expect(await screen.findByText(/Spend: \$42\.50/)).toBeInTheDocument()
    expect(screen.getByText(/Counted calls: 0/)).toBeInTheDocument()
    expect(screen.queryByText(/Cost per counted call/)).not.toBeInTheDocument()
  })
})