import { apiRequest } from './client'

export type LeadCampaignSlotName = 'recommended' | 'alternative'

export type LeadCampaignSlotState = {
  slot: LeadCampaignSlotName
  action?: 'calls' | 'forms'
  offer?: string
  places?: string[]
  page?: string
  proofLine?: string
  reviewStatus?: string
  committedBudgetMicros?: number
  budgetConfirmedAt?: string | null
  liveStatus?: string | null
  amountMicros?: number | null
  blocked?: {
    owner: 'customer' | 'operator'
    customerMessage: 'waiting_on_you' | 'working_on_it'
    title: string
  } | null
}

export type MarketingAiPlanSummary = {
  _id?: string
  status?: string
  factVersion?: number
  accountCurrencyCode?: string
  flags?: string[]
  blockers?: Array<{ code: string; owner?: string; message?: string }>
  staleReasons?: string[]
}

export type MarketingAiPlanStartGateSlot = {
  slot: LeadCampaignSlotName
  campaignResourceName: string
  budgetResourceName: string
  recommendationMicros?: number
  recommendationDisplayAmount?: string | null
  displayedRecommendationMicros?: number
  cappedByPlanCeiling?: boolean
  learningMinimumMicros?: number | null
  learningMinimumDisplayAmount?: string | null
  floorMicros: number
  createdBudgetMicros?: number
}

export type MarketingAiPlanStartGate = {
  planId: string
  accountCurrencyCode: string
  combinedCeilingMicros?: number
  floorMicros?: number
  slots: MarketingAiPlanStartGateSlot[]
}

export type StartGateSlotEvaluation = {
  slot: LeadCampaignSlotName
  proposedBudgetMicros: number | null
  allowed: boolean
  reasons: string[]
  displayedRecommendationMicros?: number
  learningMinimumMicros?: number | null
  floorMicros?: number
}

export type StartGateCombinedEvaluation = {
  allowed: boolean
  reasons: string[]
  proposedCombinedMicros: number
  combinedCeilingMicros?: number
}

export type StartGateEvaluateHandoff = {
  planId: string
  accountCurrencyCode: string
  slots: Array<{
    slot: LeadCampaignSlotName
    campaignResourceName: string
    budgetResourceName: string
  }>
  proposedBudgetMicrosBySlot: Partial<Record<LeadCampaignSlotName, number>>
  slotResults: Record<string, StartGateSlotEvaluation>
  combined: StartGateCombinedEvaluation
  startAllowed: boolean
}

export type StartGateEvaluateResponse = {
  startAllowed: boolean
  accountCurrencyCode: string
  slotResults: Record<string, StartGateSlotEvaluation>
  combined: StartGateCombinedEvaluation
  handoff: StartGateEvaluateHandoff
  startGate: MarketingAiPlanStartGate
}

export type LeadCampaignDashboardResponse = {
  businessId: string
  currency?: string
  budgetFloorMicros?: number
  budgetCeilingMicros?: number
  recommendedBudgetLabel?: string | null
  recommendedBudgetMicros?: number | null
  subscriptionActive?: boolean
  gbpSkippedAt?: string | null
  marketingAiPlan?: MarketingAiPlanSummary | null
  marketingPlanCustomerBlocked?: {
    owner: 'customer' | 'operator'
    customerMessage: 'waiting_on_you' | 'working_on_it'
    title: string
  } | null
  marketingAiPlanBuild?: {
    planId: string
    status?: string
    slots?: Record<string, { status?: string; campaignResourceName?: string; active?: boolean }>
    startGate?: unknown
  } | null
  marketingAiPlanStartGate?: MarketingAiPlanStartGate | null
  marketingAiPlanStartGateAvailable?: boolean
  stale?: boolean
  slots: {
    recommended: LeadCampaignSlotState | null
    alternative: LeadCampaignSlotState | null
  }
}

export function getLeadCampaignDashboard(
  businessId: string,
): Promise<LeadCampaignDashboardResponse> {
  const params = new URLSearchParams({ businessId })
  return apiRequest<LeadCampaignDashboardResponse>(
    `/integrations/google_ads/lead-campaigns?${params.toString()}`,
    { method: 'GET' },
  )
}

export function evaluateLeadCampaignStartGate(
  businessId: string,
  planId: string,
  proposedBudgetMicrosBySlot: Partial<Record<LeadCampaignSlotName, number>>,
): Promise<StartGateEvaluateResponse> {
  return apiRequest<StartGateEvaluateResponse>(
    '/integrations/google_ads/lead-campaigns/start-gate/evaluate',
    {
      method: 'POST',
      body: { businessId, planId, proposedBudgetMicrosBySlot },
    },
  )
}

export function enableLeadCampaignSlot(
  businessId: string,
  slot: LeadCampaignSlotName,
): Promise<{ outcome: string; status?: string; slot: string }> {
  return apiRequest(`/integrations/google_ads/lead-campaigns/${slot}/enable`, {
    method: 'POST',
    body: { businessId },
  })
}

export function pauseLeadCampaignSlot(
  businessId: string,
  slot: LeadCampaignSlotName,
): Promise<{ outcome: string; status?: string; slot: string }> {
  return apiRequest(`/integrations/google_ads/lead-campaigns/${slot}/pause`, {
    method: 'POST',
    body: { businessId },
  })
}

export function confirmLeadCampaignBudget(
  businessId: string,
  slot: LeadCampaignSlotName,
  amountMicros: number,
): Promise<{ outcome: string; slot: string; budgetConfirmedAt?: string }> {
  return apiRequest(`/integrations/google_ads/lead-campaigns/${slot}/confirm-budget`, {
    method: 'POST',
    body: { businessId, amountMicros },
  })
}