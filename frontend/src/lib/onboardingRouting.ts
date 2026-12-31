import type { BusinessContextDto } from '../types/api'

/** Legacy `confirmedAt` counts as questions complete for returning users. */
export function isQuestionsComplete(ctx: BusinessContextDto | null | undefined): boolean {
  return Boolean(ctx?.questionsCompletedAt || ctx?.confirmedAt)
}

export function isAccountLinksComplete(ctx: BusinessContextDto | null | undefined): boolean {
  return Boolean(ctx?.accountLinksCompletedAt)
}

export function isSignupComplete(ctx: BusinessContextDto | null | undefined): boolean {
  return Boolean(ctx?.signupCompletedAt)
}

/** Guest journey: marketing dashboard after operator setup-call confirmation. */
export function isGuestCampaignHomeReady(ctx: BusinessContextDto | null | undefined): boolean {
  return Boolean(ctx?.signupCompletedAt && ctx?.setupCallConfirmedAt)
}

export function shouldLoadLeadCampaignDashboard(ctx: BusinessContextDto | null | undefined): boolean {
  return isQuestionsComplete(ctx) || isGuestCampaignHomeReady(ctx)
}

export function hasSavedWebsite(ctx: BusinessContextDto | null | undefined): boolean {
  return typeof ctx?.websiteUrl === 'string' && ctx.websiteUrl.trim().length > 0
}

/**
 * Next onboarding step for a signed-in user with an active business context.
 * Returns null when onboarding is finished (home shows thank-you or dashboard).
 */
export function resolveOnboardingPath(ctx: BusinessContextDto | null | undefined): string | null {
  if (!ctx) return null
  if (isQuestionsComplete(ctx)) return null
  if (isSignupComplete(ctx)) return null
  if (!hasSavedWebsite(ctx)) return '/signup/website'
  return '/signup/business-details'
}
