import { apiRequest } from './client'

export type GuestSuggested = {
  businessName?: string
  services?: string[] | string
  serviceAreas?: string[] | string
  howBuyersContact?: string
  orderValueHint?: string
  manualFallback?: boolean
  scrapeFailed?: boolean
}

export type GuestStartSessionDto = {
  sessionToken: string
  websiteUrl: string
  scrapeStatus: string
  suggested: GuestSuggested | null
  clientSnapshot: Record<string, unknown> | null
  ready: boolean
}

export type ClientSnapshot = {
  businessName?: string
  primaryOffer?: string
  serviceArea?: string
  howBuyersContact?: string
  orderValueHint?: string
  keepFraction?: string
  jobsPerWeek?: string
  jobPriceSkipped?: boolean
}

export async function createGuestStartSession(websiteUrl: string): Promise<GuestStartSessionDto> {
  return apiRequest<GuestStartSessionDto>('/public/guest-start', {
    method: 'POST',
    body: { websiteUrl },
    skipAuth: true,
  })
}

export async function getGuestStartSession(sessionToken: string): Promise<GuestStartSessionDto> {
  return apiRequest<GuestStartSessionDto>(`/public/guest-start/${encodeURIComponent(sessionToken)}`, {
    skipAuth: true,
  })
}

export async function saveGuestStartSnapshot(
  sessionToken: string,
  clientSnapshot: ClientSnapshot
): Promise<GuestStartSessionDto> {
  return apiRequest<GuestStartSessionDto>(
    `/public/guest-start/${encodeURIComponent(sessionToken)}/snapshot`,
    {
      method: 'PUT',
      body: { clientSnapshot },
      skipAuth: true,
    }
  )
}