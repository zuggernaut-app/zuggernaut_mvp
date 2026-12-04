import { apiRequest } from './client'

export type LeadCampaignSlotName = 'recommended' | 'alternative'

export type AdminLeadCampaignSlot = {
  slot?: LeadCampaignSlotName
  action?: 'calls' | 'forms'
  offer?: string
  places?: string[]
  page?: string
  proofLine?: string
  reviewStatus?: string
  reservedAt?: string
}

export type MarketingAiPlanReviewPlan = {
  planId: string
  status?: string
  factVersion?: number
  accountCurrencyCode?: string | null
  flags?: string[]
  blockers?: Array<{ code: string; owner?: string; message?: string }>
  sendBackReason?: string | null
  recommended?: Record<string, unknown> | null
  alternative?: Record<string, unknown> | null
  strategyTrace?: {
    candidates?: {
      recommended?: {
        headlines?: Array<{ itemId: string; text: string; field: string }>
        descriptions?: Array<{ itemId: string; text: string; field: string }>
        keywords?: Array<{ itemId: string; text: string; field: string }>
        proofLine?: Array<{ itemId: string; text: string; field: string }>
      }
    }
  } | null
  readBackBySlot?: Record<string, unknown> | null
  staleReasons?: string[]
  pageCheckedAt?: string | null
}

export type MarketingAiPlanReviewResponse = {
  plan: MarketingAiPlanReviewPlan | null
  stale?: boolean
  notCurrent?: boolean
  operatorOutcomes?: Record<
    string,
    { planId: string; reason: string; code: string; recordedAt: string }
  >
  readySendBackReasons: string[]
  internalReviewSendBackReasons: string[]
}

export type MarketingAiPlanBuildSlot = {
  slot?: string
  status?: string
  attemptCount?: number
  campaignResourceName?: string
  budgetResourceName?: string
  readBack?: { ok?: boolean; mismatches?: Record<string, unknown> }
  active?: boolean
  lastError?: string
}

export type MarketingAiPlanBuildRecord = {
  planId: string
  status?: string
  attemptCount?: number
  escalatedAt?: string
  refusalCode?: string
  refusalMessage?: string
  slots?: Record<string, MarketingAiPlanBuildSlot>
  startGate?: {
    planId?: string
    slots?: Array<{
      slot: string
      campaignResourceName: string
      budgetResourceName: string
      createdBudgetMicros: number
      recommendationMicros?: number
      learningMinimumMicros?: number
      planCeilingMicros?: number
    }>
    recordedAt?: string
  } | null
  lastOutcome?: string
  updatedAt?: string
}

export type MarketingAiPlanBuildResponse = {
  build: MarketingAiPlanBuildRecord | null
}

export type MarketingAiPlanStartGateResponse = {
  startGate: MarketingAiPlanBuildRecord['startGate']
  planId?: string
}

export type AdminLeadCampaignWorkspaceResponse = {
  leadCampaignSet: {
    recommended?: AdminLeadCampaignSlot | null
    alternative?: AdminLeadCampaignSlot | null
    operatorNotifications?: Array<{
      type: string
      slot: string
      dedupeKey?: string
      policyTopic?: string
      adResourceName?: string
      createdAt?: string
    }>
  } | null
  tracking?: unknown
  sendBackReasons: string[]
}

export type AdminFactCheckBody = {
  businessName?: string
  websiteUrl?: string
  phone?: string
  email?: string
  services?: string[]
  whoBuysToday?: string
  serviceAreas?: string[]
  orderValueHint?: string
  howBuyersContact?: string
  businessCountry?: string
}

export async function adminApplyFactCheck(
  businessId: string,
  corrections: AdminFactCheckBody,
): Promise<{ businessId: string; saved: boolean }> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/fact-check`, {
    method: 'PATCH',
    body: JSON.stringify(corrections),
  })
}

export async function adminGetLeadCampaignWorkspace(
  businessId: string,
): Promise<AdminLeadCampaignWorkspaceResponse> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/lead-campaigns`, {
    method: 'GET',
  })
}

export async function adminGetMarketingAiPlanReview(
  businessId: string,
): Promise<MarketingAiPlanReviewResponse> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/marketing-ai-plan/review`, {
    method: 'GET',
  })
}

export async function adminAcceptMarketingAiPlan(
  businessId: string,
  planId: string,
): Promise<{ outcome: string; plan?: MarketingAiPlanReviewPlan | null; idempotent?: boolean }> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/marketing-ai-plan/${planId}/accept`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function adminGetMarketingAiPlanBuild(
  businessId: string,
  planId: string,
): Promise<MarketingAiPlanBuildResponse> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/marketing-ai-plan/${planId}/build`, {
    method: 'GET',
  })
}

export async function adminRetryMarketingAiPlanBuild(
  businessId: string,
  planId: string,
): Promise<{ outcome: string }> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/marketing-ai-plan/${planId}/build/retry`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function adminGetMarketingAiPlanStartGate(
  businessId: string,
): Promise<MarketingAiPlanStartGateResponse> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/marketing-ai-plan/start-gate`, {
    method: 'GET',
  })
}

export async function adminSendBackMarketingAiPlan(
  businessId: string,
  planId: string,
  reason: string,
  removeItemIds?: string[],
): Promise<{ outcome: string; plan?: MarketingAiPlanReviewPlan | null; idempotent?: boolean }> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/marketing-ai-plan/${planId}/send-back`, {
    method: 'POST',
    body: JSON.stringify({ reason, removeItemIds: removeItemIds ?? [] }),
  })
}

export async function adminRecordSetupCall(
  businessId: string,
  body: {
    phone?: string
    email?: string
    orderValueHint?: string
    confirmedFields?: string[]
  },
): Promise<{ businessId: string; setupCallConfirmedAt: string }> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/setup-call`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function adminStartOnboardingScrape(
  businessId: string,
): Promise<{ scrapeRunId: string; workflowId: string; status: string }> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/scrape`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function adminApproveCampaignSlot(
  businessId: string,
  slot: string,
  note?: string,
): Promise<unknown> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/lead-campaigns/${slot}/approve`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  })
}

export async function adminRegenerateCampaignSlot(
  businessId: string,
  slot: string,
): Promise<unknown> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/lead-campaigns/${slot}/regenerate`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function adminSendBackCampaignSlot(
  businessId: string,
  slot: string,
  reasonCode: string,
  note?: string,
): Promise<unknown> {
  return apiRequest(`/api/v1/admin/businesses/${businessId}/lead-campaigns/${slot}/send-back`, {
    method: 'POST',
    body: JSON.stringify({ reasonCode, note }),
  })
}
