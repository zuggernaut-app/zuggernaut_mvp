'use strict';

/**
 * Phase 4 MVP contract — canonical BusinessContext fields confirmed by the user.
 * Raw scrape output must never populate these without an explicit PUT.
 * @see mvp_implementation_plan.md → Phase 4 / Block 1
 */
const BUSINESS_CONTEXT_MVP_FIELDS = Object.freeze([
  'websiteUrl',
  'businessName',
  'industry',
  'services',
  'serviceAreas',
  'contactMethods',
  'goals',
  'differentiators',
  'orderValueHint',
]);

/** Minimum user-confirmed fields before setup may start. */
const BUSINESS_CONTEXT_CONFIRM_REQUIRED = Object.freeze(['businessName']);

const SCRAPE_TERMINAL_STATUSES = Object.freeze([
  'SUCCEEDED',
  'PARTIAL',
  'BLOCKED',
  'FAILED',
]);

const SCRAPE_QUALITY = Object.freeze({
  STRONG: 'strong',
  WEAK: 'weak',
  NONE: 'none',
});

/** Gate for guest confirm city suggestions — whole-word match on lowercased place text. */
const GUEST_PREVIEW_CITY_REJECT_WORDS = Object.freeze([
  'consultancy',
  'software',
  'services',
  'implementations',
  'onboarding',
  'countries',
  'worldwide',
  'global',
  'international',
  'nationwide',
  'remote',
  'online',
  'solutions',
  'platform',
  'salon',
  'salons',
  'spa',
  'spas',
  'clinic',
  'clinics',
  'aesthetic',
  'aesthetics',
  'customer',
  'customers',
  'client',
  'clients',
  'business',
  'businesses',
  'company',
  'companies',
  'industry',
  'industries',
]);

/**
 * Non-empty guest suggestion when scrape/model cannot produce hints.
 * @param {{ scrapeFailed?: boolean }} [options]
 */
function buildGuestPreviewManualFallback(options = {}) {
  return {
    businessName: '',
    services: [],
    serviceAreas: [],
    howBuyersContact: '',
    orderValueHint: '',
    manualFallback: true,
    ...(options.scrapeFailed ? { scrapeFailed: true } : {}),
  };
}

/**
 * Empty suggestion when no pages were read (guest) or as normalize fallback base.
 * @param {string} _websiteUrl
 * @param {{ scrapeFailed?: boolean }} [options]
 */
function buildEmptyScrapeSuggestion(_websiteUrl, options = {}) {
  return buildGuestPreviewManualFallback(options);
}

module.exports = {
  BUSINESS_CONTEXT_MVP_FIELDS,
  BUSINESS_CONTEXT_CONFIRM_REQUIRED,
  SCRAPE_TERMINAL_STATUSES,
  SCRAPE_QUALITY,
  GUEST_PREVIEW_CITY_REJECT_WORDS,
  buildGuestPreviewManualFallback,
  buildEmptyScrapeSuggestion,
};