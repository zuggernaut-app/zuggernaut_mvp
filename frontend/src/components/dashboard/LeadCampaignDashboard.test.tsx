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

vi.mock('../../api/adsPerformance', () => ({
  getAdsCampaignPerformance: vi.fn().mockRejectedValue(new Error('skip')),
}))

describe('LeadCampaignDashboard', () => {
  it('shows working on it when the start gate is unavailable', async () => {
    render(<LeadCampaignDashboard businessId="507f1f77bcf86cd799439011" />)
    expect(await screen.findByText(/We're working on it/i)).toBeInTheDocument()
  })
})