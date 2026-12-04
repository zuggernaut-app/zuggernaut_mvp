import { apiRequest, ApiError } from './client'

export type IntelligenceTestRunState = 'running' | 'finished' | 'stopped' | 'interrupted'

export type IntelligenceTestPlanLevel = 'starter' | 'middle' | 'top'

export type IntelligenceTestCountry = 'US' | 'IN'

export type IntelligenceTestFormInputs = {
  businessName: string
  website: string
  country: IntelligenceTestCountry
  offer: string
  buyer: string
  serviceArea: string
  buyerContactMethod: string
  nextBuyerStep: string
  planLevel: IntelligenceTestPlanLevel
  jobValue: string
  grossProfit: string
  weeklyCapacity: string
  phone?: string | null
  email?: string | null
  businessHours?: string
}

export type IntelligenceTestStartBody = IntelligenceTestFormInputs

export type IntelligenceTestRunSummary = {
  id: string
  state: IntelligenceTestRunState
  startedAt: string
  endedAt: string | null
  planLevel: IntelligenceTestPlanLevel
  testBusinessId: string | null
  stopStep: string | null
  stopCode: string | null
  lookupOutcome: 'succeeded' | 'refused' | null
  lookupRefusalCode: string | null
  formInputs: IntelligenceTestFormInputs
}

export type IntelligenceTestStepStatus = 'running' | 'succeeded' | 'failed' | 'skipped'

export type IntelligenceTestRunStep = {
  ordinal: number
  name: string
  status: IntelligenceTestStepStatus
  startedAt: string
  endedAt: string | null
  result: Record<string, unknown> | null
  code: string | null
}

export type IntelligenceTestObservability = {
  missingMedianRecommendationEqualsFloor: boolean
  jobValueLoweredWithoutFlag: boolean
  orderValueMissingFlagPresent: boolean
}

export type IntelligenceTestRunDetail = {
  run: IntelligenceTestRunSummary & {
    googleAdsConnectionId: string | null
    googleAdsConnectionBusinessId: string | null
    connectionContextCleanupError: string | null
  }
  steps: IntelligenceTestRunStep[]
  observability: IntelligenceTestObservability
}

export type IntelligenceTestStartResponse = { runId: string }

export type IntelligenceTestRunsListResponse = { runs: IntelligenceTestRunSummary[] }

export async function startIntelligenceTestRun(
  body: IntelligenceTestStartBody,
): Promise<IntelligenceTestStartResponse> {
  return apiRequest<IntelligenceTestStartResponse>('/admin/intelligence-tests', {
    method: 'POST',
    body,
  })
}

export async function listIntelligenceTestRuns(): Promise<IntelligenceTestRunsListResponse> {
  return apiRequest<IntelligenceTestRunsListResponse>('/admin/intelligence-tests/runs')
}

export async function getIntelligenceTestRunDetail(
  runId: string,
): Promise<IntelligenceTestRunDetail> {
  return apiRequest<IntelligenceTestRunDetail>(`/admin/intelligence-tests/runs/${runId}`)
}

export function intelligenceTestStartErrorCode(err: unknown): string | null {
  if (err instanceof ApiError) return err.code
  return null
}