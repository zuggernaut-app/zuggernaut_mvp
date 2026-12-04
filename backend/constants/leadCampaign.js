'use strict';

/** Answer provenance for intake and operator-confirmed facts. */
const INTAKE_FIELD_SOURCES = Object.freeze(['customer', 'operator', 'ai_guess']);

/** Managed MVP campaign slots (cap applies to these only). */
const LEAD_CAMPAIGN_SLOTS = Object.freeze(['recommended', 'alternative']);

const SUPPORTED_ACCOUNT_CURRENCIES = Object.freeze(['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD']);

/** Daily floor per campaign in account currency minor units (micros for USD; paise-equivalent scale for INR). */
const FLOOR_DAILY_MICROS = Object.freeze({
  USD: 5_000_000,
  EUR: 4_500_000,
  GBP: 4_000_000,
  INR: 400_000_000,
  AUD: 7_500_000,
  CAD: 6_500_000,
});

/** Combined daily ceiling per plan tier in account currency micros. */
const PLAN_CEILING_DAILY_MICROS = Object.freeze({
  starter: {
    USD: 10_000_000,
    EUR: 9_000_000,
    GBP: 8_000_000,
    INR: 800_000_000,
    AUD: 15_000_000,
    CAD: 13_000_000,
  },
  middle: {
    USD: 25_000_000,
    EUR: 22_500_000,
    GBP: 20_000_000,
    INR: 2_000_000_000,
    AUD: 37_000_000,
    CAD: 33_000_000,
  },
  top: {
    USD: 50_000_000,
    EUR: 45_000_000,
    GBP: 40_000_000,
    INR: 4_000_000_000,
    AUD: 75_000_000,
    CAD: 67_000_000,
  },
});

/** Operator send-back reason codes for campaign review. */
const CAMPAIGN_SEND_BACK_REASONS = Object.freeze([
  'offer_not_clear',
  'place_not_clear',
  'wrong_action',
  'page_mismatch',
  'proof_line_weak',
  'ad_copy_off_brand',
  'other',
]);

const DEFAULT_FORWARDING_COUNTRIES = Object.freeze(['US', 'IN']);

function parseForwardingCountries() {
  const raw = process.env.LEAD_CAMPAIGN_FORWARDING_COUNTRIES;
  if (!raw || !String(raw).trim()) {
    return [...DEFAULT_FORWARDING_COUNTRIES];
  }
  return String(raw)
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
}

/** Bounded whole-site crawl page cap (homepage + additional same-origin pages). */
function resolveScrapeMaxPages() {
  const parsed = Number(process.env.SCRAPE_MAX_PAGES);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
    return Math.floor(parsed);
  }
  return 15;
}

const SCRAPE_MAX_PAGES = resolveScrapeMaxPages();

/** Signup scrape statuses treated as a successful bind at setup-call confirmation. */
const SCRAPE_SUCCESS_STATUSES = Object.freeze(['SUCCEEDED', 'SUCCESS', 'COMPLETE']);

/** Immutable marketing AI-plan lifecycle (Phase 4 `write-plan`). */
const MARKETING_AI_PLAN_STATUS = Object.freeze([
  'refused',
  'ready',
  'sent_back',
  'accepted',
  'built',
  'internal_review',
  'stale',
]);

/** Statuses the reviewer may open (newest plan only; `refused` is excluded). */
const MARKETING_AI_PLAN_REVIEWABLE_STATUS = Object.freeze(['ready', 'internal_review']);

/** Send-back from `ready` — excludes `readback_mismatch` (internal-review only). */
const MARKETING_AI_PLAN_READY_SEND_BACK_REASONS = Object.freeze([
  'offer_not_clear',
  'place_not_clear',
  'wrong_action',
  'page_mismatch',
  'proof_line_weak',
  'ad_copy_off_brand',
  'other',
]);

const MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS = Object.freeze([
  'readback_mismatch',
  ...MARKETING_AI_PLAN_READY_SEND_BACK_REASONS,
]);

/** Reviewer correction: reason → eligible candidate field keys in `strategyTrace.candidates`. */
const MARKETING_AI_PLAN_SEND_BACK_ITEM_FIELDS = Object.freeze({
  ad_copy_off_brand: ['headlines', 'descriptions'],
  other: ['headlines', 'descriptions', 'keywords'],
  proof_line_weak: ['proofLine'],
});

/** Operator-owned lookup refusal codes persisted for plan generation. */
const KEYWORD_LOOKUP_REFUSAL_CODES = Object.freeze(['no_place', 'no_language', 'no_ads_account']);

/** Stored keyword lookup completions without this version are not reused. */
const KEYWORD_LOOKUP_COMPLETION_VERSION = 'measured-v4';

/** Strategy blockers from `product_strategy/product/ai-intelligence-layer.md`. */
const MARKETING_AI_PLAN_BLOCKERS = Object.freeze([
  'no_offer',
  'no_place',
  'no_language',
  'no_ads_account',
  'page_unreachable',
  'page_missing_offer',
  'form_without_website',
  'restricted_category',
  'insufficient_headlines',
  'insufficient_descriptions',
  'no_keywords',
  'insufficient_measured_keywords',
  'order_value_missing',
  'budget_below_ceiling',
]);

/** Non-blocking plan flags retained on `ready` plans. */
const MARKETING_AI_PLAN_FLAGS = Object.freeze([
  'keyword_research_unmeasured',
  'few_keywords',
  'alternative_budget_exceeds_ceiling',
  'alternative_keyword_overlap',
  'capacity_missing',
  'next_step_missing',
  'call_downgraded_to_form',
  'page_not_verified',
  'recommendation_capped_at_ceiling',
]);

/** Ordered strategy rule registry version for source metadata. */
const AI_INTELLIGENCE_LAYER_RULE_SOURCE = Object.freeze({
  ruleId: 'ai-intelligence-layer',
  version: 'build-spec',
});

/** Fixed call-to-action catalogue entries for ad assembly. */
const MARKETING_AI_PLAN_CTA_CATALOGUE = Object.freeze({
  catalogueId: 'ai-intelligence-layer-cta',
  version: 'build-spec',
  entries: Object.freeze({
    call_now: { entryId: 'call-now', text: 'Call now' },
    request_a_call: { entryId: 'request-a-call', text: 'Request a call' },
    get_a_quote: { entryId: 'get-a-quote', text: 'Get a quote' },
    book_today: { entryId: 'book-today', text: 'Book today' },
  }),
});

/** Send-back reason → fields a child plan may change. */
const MARKETING_AI_PLAN_SEND_BACK_SCOPES = Object.freeze({
  offer_not_clear: ['offer', 'keywords', 'headlines', 'descriptions', 'finalUrl'],
  place_not_clear: ['place', 'keywords', 'geo'],
  wrong_action: ['action', 'keywords', 'headlines', 'descriptions', 'callAsset'],
  page_mismatch: ['finalUrl', 'headlines', 'descriptions'],
  proof_line_weak: ['proofLine', 'headlines', 'descriptions'],
  ad_copy_off_brand: ['headlines', 'descriptions'],
  other: ['headlines', 'descriptions', 'keywords'],
  readback_mismatch: [],
});

const MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS = 14;

const RESTRICTED_OFFER_PATTERNS = Object.freeze([
  /\bcannabis\b/i,
  /\bfirearms?\b/i,
  /\bgambling\b/i,
  /\bcrypto(currency)?\b/i,
  /\badult\s+services?\b/i,
]);

const OFF_INTENT_KEYWORD_PATTERNS = Object.freeze([
  /\bhow[\s-]?to\b/i,
  /\bdiy\b/i,
  /\bjobs?\b/i,
  /\bhiring\b/i,
  /\bsalary\b/i,
  /\btraining\b/i,
  /\bcourses?\b/i,
  /\bwholesale\b/i,
  /\bwikipedia\b/i,
]);

const CALL_KEYWORD_MARKERS = Object.freeze(['call', 'phone', 'ring']);
const QUOTE_KEYWORD_MARKERS = Object.freeze(['quote', 'estimate', 'book']);

const DEFAULT_FORWARDING_COUNTRIES_SET = new Set(DEFAULT_FORWARDING_COUNTRIES);

/** Build lifecycle — independent from plan review status. */
const MARKETING_AI_PLAN_BUILD_STATUS = Object.freeze([
  'pending',
  'in_progress',
  'built',
  'escalated',
  'refused',
]);

/** Per-slot reconciliation / read-back outcome within a build attempt. */
const MARKETING_AI_PLAN_BUILD_SLOT_STATUS = Object.freeze([
  'pending',
  'reconciling',
  'readback_ok',
  'internal_review',
  'paused_detached',
  'skipped',
]);

/** Non-retryable build refusal codes (no provider mutation). */
const MARKETING_AI_PLAN_BUILD_REFUSAL_CODES = Object.freeze([
  'stale',
  'blocked',
  'no_ads_account',
  'concurrent_claim',
  'not_accepted',
]);

/** Provider object types stored per plan slot. */
const MARKETING_AI_PLAN_PROVIDER_OBJECT_TYPES = Object.freeze([
  'conversion_action',
  'campaign_budget',
  'campaign',
  'campaign_geo',
  'campaign_language',
  'campaign_negative',
  'campaign_schedule',
  'ad_group',
  'keyword',
  'ad',
  'call_asset',
  'conversion_goal',
]);

const MARKETING_AI_PLAN_BUILD_MAX_ATTEMPTS = 3;
const MARKETING_AI_PLAN_BUILD_CLAIM_TTL_MS = 15 * 60 * 1000;

/** Stop-watch click threshold stored on the marketing AI plan build before turn-on (`campaign-stop-watch`). */
const CAMPAIGN_STOP_WATCH_CLICK_THRESHOLD = 25;
/** Spend stop threshold is this multiple of `targetCostPerJob` at lock time (`campaign-stop-watch`). */
const CAMPAIGN_STOP_WATCH_SPEND_MULTIPLIER = 2;
/** Counted calls on the call report use at least this many seconds (`campaign-stop-watch`). */
const CAMPAIGN_STOP_WATCH_COUNTED_CALL_SECONDS = 60;

/** Learning-plan bid divisor — not a measured close rate (`keyword-lookup-learning-bid`). */
const LEARNING_CLICK_DIVISOR = 5;
/** Assumed learning clicks per day at the learning daily budget (`keyword-lookup-learning-bid`). */
const LEARNING_CLICKS_PER_DAY = 3;

module.exports = {
  INTAKE_FIELD_SOURCES,
  LEAD_CAMPAIGN_SLOTS,
  SUPPORTED_ACCOUNT_CURRENCIES,
  FLOOR_DAILY_MICROS,
  PLAN_CEILING_DAILY_MICROS,
  CAMPAIGN_SEND_BACK_REASONS,
  DEFAULT_FORWARDING_COUNTRIES,
  parseForwardingCountries,
  SCRAPE_MAX_PAGES,
  SCRAPE_SUCCESS_STATUSES,
  MARKETING_AI_PLAN_STATUS,
  KEYWORD_LOOKUP_REFUSAL_CODES,
  KEYWORD_LOOKUP_COMPLETION_VERSION,
  MARKETING_AI_PLAN_BLOCKERS,
  MARKETING_AI_PLAN_FLAGS,
  AI_INTELLIGENCE_LAYER_RULE_SOURCE,
  MARKETING_AI_PLAN_CTA_CATALOGUE,
  MARKETING_AI_PLAN_SEND_BACK_SCOPES,
  MARKETING_AI_PLAN_REVIEWABLE_STATUS,
  MARKETING_AI_PLAN_READY_SEND_BACK_REASONS,
  MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS,
  MARKETING_AI_PLAN_SEND_BACK_ITEM_FIELDS,
  MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS,
  RESTRICTED_OFFER_PATTERNS,
  OFF_INTENT_KEYWORD_PATTERNS,
  CALL_KEYWORD_MARKERS,
  QUOTE_KEYWORD_MARKERS,
  DEFAULT_FORWARDING_COUNTRIES_SET,
  MARKETING_AI_PLAN_BUILD_STATUS,
  MARKETING_AI_PLAN_BUILD_SLOT_STATUS,
  MARKETING_AI_PLAN_BUILD_REFUSAL_CODES,
  MARKETING_AI_PLAN_PROVIDER_OBJECT_TYPES,
  MARKETING_AI_PLAN_BUILD_MAX_ATTEMPTS,
  MARKETING_AI_PLAN_BUILD_CLAIM_TTL_MS,
  CAMPAIGN_STOP_WATCH_CLICK_THRESHOLD,
  CAMPAIGN_STOP_WATCH_SPEND_MULTIPLIER,
  CAMPAIGN_STOP_WATCH_COUNTED_CALL_SECONDS,
  LEARNING_CLICK_DIVISOR,
  LEARNING_CLICKS_PER_DAY,
};
