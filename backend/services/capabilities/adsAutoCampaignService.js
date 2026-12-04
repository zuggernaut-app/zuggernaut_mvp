'use strict';

const mongoose = require('mongoose');
const { SETUP_STEP_NAMES } = require('../../constants/setupWorkflow');
const { adsCampaignIdempotencyKey, findReusableArtifact, businessScopedIdempotencyKey } = require('../../constants/idempotency');
const { computeBusinessIntentFingerprint } = require('../../lib/idempotency/businessIntentFingerprint');
const crypto = require('crypto');
const {
  createCampaignBudget,
  createCampaign,
  createCampaignGeoTarget,
  createAdGroup,
  createAdGroupKeyword,
  createCustomConversionGoal,
  createResponsiveSearchAd,
  linkCampaignToCustomConversionGoal,
  resolveConversionActionResourceName,
  pauseAdsCampaign,
  readMarketingAiPlanSlotConfiguration,
  normalizeUrlForMarketingAiPlanReadBack,
  mockResourceName,
} = require('../integrations/googleAdsCampaignClient');
const { GoogleAdsApiError } = require('../integrations/googleAdsConversionCatalogClient');
const { requireSetupReadyConnection } = require('./setupReadyConnectionService');
const {
  validateBusinessContextAdsReadiness,
  formatAdsReadinessSummary,
} = require('./businessContextAdsReadinessService');
const adsCampaignIntentService = require('./adsCampaignIntentService');
const googleAdsCampaignComplianceService = require('./googleAdsCampaignComplianceService');
const googleAdsGeoTargetClient = require('../integrations/googleAdsGeoTargetClient');
const {
  LEAD_CAMPAIGN_SLOTS,
  MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS,
  MARKETING_AI_PLAN_BUILD_MAX_ATTEMPTS,
  MARKETING_AI_PLAN_BUILD_CLAIM_TTL_MS,
  FLOOR_DAILY_MICROS,
  PLAN_CEILING_DAILY_MICROS,
  KEYWORD_LOOKUP_REFUSAL_CODES,
  KEYWORD_LOOKUP_COMPLETION_VERSION,
} = require('../../constants/leadCampaign');
const { marketingAiPlanFreshnessReasons } = require('./businessFactVersionService');
const BusinessContext = mongoose.model('BusinessContext');
const CampaignPlan = mongoose.model('CampaignPlan');
const MarketingAiPlan = mongoose.model('MarketingAiPlan');
const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild');
const MarketingAiPlanProviderId = mongoose.model('MarketingAiPlanProviderId');
const IntegrationArtifact = mongoose.model('IntegrationArtifact');
const IntegrationConnection = mongoose.model('IntegrationConnection');
const { createLogger } = require('../../lib/observability/logger');

const marketingAiPlanBuildLogger = createLogger({ name: 'marketingAiPlanBuild' });

const SUPPORTED_KEYWORD_LOOKUP_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD']);
const MICROS_PER_UNIT = 1_000_000;

const KEYWORD_NEGATIVE_TERMS = Object.freeze([
  'how to',
  'diy',
  'jobs',
  'hiring',
  'salary',
  'training',
  'courses',
  'parts',
  'wholesale',
  'wikipedia',
  'free',
]);

const KEYWORD_HIGH_INTENT_MARKERS = Object.freeze([
  'near me',
  'emergency',
  '24 hour',
  'repair',
  'replacement',
  'service',
]);

class AdsProviderPreconditionError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   * @param {import('../integrations/googleAdsApiConfig').GoogleAdsApiErrorDetails | undefined} [googleAdsDetails]
   * @param {{ issues?: object[], bucketValidation?: object, field?: string }} [meta]
   */
  constructor(message, code = 'ADS_PROVIDER_PRECONDITION', googleAdsDetails = undefined, meta = undefined) {
    super(message);
    this.name = 'AdsProviderPreconditionError';
    this.code = code;
    if (googleAdsDetails !== undefined) {
      this.googleAdsDetails = googleAdsDetails;
    }
    if (meta && typeof meta === 'object') {
      if (Array.isArray(meta.issues)) {
        this.issues = meta.issues;
      }
      if (meta.bucketValidation) {
        this.bucketValidation = meta.bucketValidation;
      }
      if (meta.field) {
        this.field = meta.field;
      }
    }
  }
}

/**
 * @param {object} firstIssue
 * @param {object[]} issues
 * @param {object} bucketValidation
 * @param {import('../integrations/googleAdsApiConfig').GoogleAdsApiErrorDetails | undefined} [googleAdsDetails]
 */
function throwCampaignPlanValidationError(firstIssue, issues, bucketValidation, googleAdsDetails = undefined) {
  throw new AdsProviderPreconditionError(firstIssue.message, firstIssue.code, googleAdsDetails, {
    issues,
    bucketValidation,
    field: firstIssue.field,
  });
}

/**
 * @param {import('mongoose').Types.ObjectId | string | undefined} setupRunId
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} intent
 * @param {object} bucketValidation
 * @param {string} status
 */
async function persistCampaignPlanValidation(
  setupRunId,
  businessId,
  intent,
  bucketValidation,
  status,
  slot = 'recommended'
) {
  if (!setupRunId) {
    return null;
  }

  return CampaignPlan.findOneAndUpdate(
    { setupRunId, slot },
    {
      $set: {
        businessId,
        slot,
        intent,
        bucketValidation,
        status,
      },
    },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: 'after' }
  ).lean();
}

/**
 * Single pre-mutate pipeline: build intent, resolve geo, validate, persist CampaignPlan.
 *
 * @param {{
 *   setupRunId?: import('mongoose').Types.ObjectId | string,
 *   businessId: import('mongoose').Types.ObjectId | string,
 *   customerId: string,
 *   normalized: import('./businessContextAdsReadinessService').AdsReadinessNormalized,
 *   conversionArtifacts: object[],
 *   budgetAmountMicros?: number,
 * }} ctx
 * @returns {Promise<{ intent: object, bucketValidation: object, plan: object | null }>}
 */
async function prepareCompliantCampaignPlan(ctx) {
  const {
    setupRunId,
    businessId,
    customerId,
    normalized,
    conversionArtifacts,
    budgetAmountMicros,
    slot = 'recommended',
  } = ctx;
  const intent = adsCampaignIntentService.buildCampaignIntentFromNormalized(
    normalized,
    conversionArtifacts,
    { budgetAmountMicros }
  );
  const primaryLabel = intent.geoTargetLabels[0];

  try {
    const geoTarget = await googleAdsGeoTargetClient.resolvePrimaryGeoTargetConstant({
      businessId,
      customerId,
      label: primaryLabel,
    });
    intent.geoTargets = [
      {
        resourceName: geoTarget.resourceName,
        label: geoTarget.label,
        canonicalName: geoTarget.canonicalName,
        targetType: geoTarget.targetType,
        countryCode: geoTarget.countryCode,
      },
    ];
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Geo target resolution failed.';
    const code =
      err instanceof googleAdsGeoTargetClient.GeoTargetResolutionError
        ? err.code
        : err instanceof GoogleAdsApiError
          ? err.code
          : 'ADS_INTENT_UNRESOLVED_GEO';
    const geoIssue = {
      code,
      field: 'geoTargetLabels',
      message,
      bucket: 'geo',
    };
    const bucketValidation = adsCampaignIntentService.buildBucketValidationFromIssues([geoIssue]);
    await persistCampaignPlanValidation(
      setupRunId,
      businessId,
      intent,
      bucketValidation,
      'failed_validation',
      slot
    );
    throwCampaignPlanValidationError(
      geoIssue,
      [geoIssue],
      bucketValidation,
      err instanceof GoogleAdsApiError ? err.details : undefined
    );
  }

  const intentValidation = adsCampaignIntentService.validateCampaignIntent(intent);
  if (!intentValidation.ok) {
    const bucketValidation = adsCampaignIntentService.buildBucketValidationFromIssues(
      intentValidation.issues
    );
    await persistCampaignPlanValidation(
      setupRunId,
      businessId,
      intent,
      bucketValidation,
      'failed_validation',
      slot
    );
    throwCampaignPlanValidationError(
      intentValidation.issues[0],
      intentValidation.issues,
      bucketValidation
    );
  }

  try {
    googleAdsCampaignComplianceService.assertGoogleAdsCampaignCompliance(intent);
  } catch (err) {
    const complianceIssues =
      err && typeof err === 'object' && Array.isArray(err.issues) && err.issues.length > 0
        ? err.issues
        : [
            {
              code:
                err && typeof err === 'object' && 'code' in err
                  ? String(err.code)
                  : 'ADS_INTENT_KEYWORD_INVALID_CHARS',
              field: 'keywords',
              message: err instanceof Error ? err.message : 'Keyword compliance check failed.',
              bucket: 'keywords',
            },
          ];
    const bucketValidation = adsCampaignIntentService.buildBucketValidationFromIssues(complianceIssues);
    await persistCampaignPlanValidation(
      setupRunId,
      businessId,
      intent,
      bucketValidation,
      'failed_compliance',
      slot
    );
    throwCampaignPlanValidationError(complianceIssues[0], complianceIssues, bucketValidation);
  }

  const bucketValidation = adsCampaignIntentService.buildBucketValidationFromIssues([]);
  const plan = await persistCampaignPlanValidation(
    setupRunId,
    businessId,
    intent,
    bucketValidation,
    'ready',
    slot
  );

  return { intent, bucketValidation, plan };
}

/**
 * @param {object} bc — lean BusinessContext (must pass Ads readiness validation)
 * @param {object[]} conversionArtifacts
 * @param {{ businessId?: import('mongoose').Types.ObjectId | string, customerId?: string }} [resolveCtx]
 */
async function buildCampaignIntent(bc, conversionArtifacts, resolveCtx = {}) {
  const readiness = await validateBusinessContextAdsReadiness(bc);
  if (!readiness.ok) {
    throw new AdsProviderPreconditionError(
      formatAdsReadinessSummary(readiness),
      readiness.issues[0]?.code ?? 'ADS_READINESS_INVALID'
    );
  }

  const businessId =
    resolveCtx.businessId ??
    bc.businessId ??
    new mongoose.Types.ObjectId('507f1f77bcf86cd799439011');
  const customerId = resolveCtx.customerId ?? '1234567890';

  const { intent } = await prepareCompliantCampaignPlan({
    businessId,
    customerId,
    normalized: readiness.normalized,
    conversionArtifacts,
  });

  return intent;
}

/**
 * @param {import('mongoose').Types.ObjectId} setupRunId
 * @param {string} logicalKey
 */
function adsIdempotencyKey(setupRunId, logicalKey) {
  return adsCampaignIdempotencyKey(setupRunId, logicalKey);
}

/**
 * @param {object} ctx
 */
async function findExistingAdsArtifact(ctx) {
  const { setupRunId, businessId, logicalKey, intentFingerprint, currentSusoVersion } = ctx;
  const keysToTry = [logicalKey];
  if (logicalKey.startsWith('recommended:')) {
    keysToTry.push(logicalKey.slice('recommended:'.length));
  }

  for (const key of keysToTry) {
    const currentRun = await IntegrationArtifact.findOne({
      setupRunId,
      businessId,
      provider: 'google_ads',
      idempotencyKey: adsIdempotencyKey(setupRunId, key),
    }).lean();
    if (currentRun) return currentRun;
  }

  if (intentFingerprint) {
    const candidate = await findReusableArtifact({
      businessId,
      provider: 'google_ads',
      logicalKey: keysToTry[0],
      fingerprint: intentFingerprint,
    });
    if (!candidate) return null;

    if (susoVersionBlocksCrossRunReuse(candidate.metadata?.susoVersion, currentSusoVersion)) {
      return null;
    }

    return candidate;
  }
  return null;
}

/**
 * @param {number | null | undefined} artifactVersion
 * @param {number} currentSusoVersion
 */
function susoVersionBlocksCrossRunReuse(artifactVersion, currentSusoVersion) {
  return (
    artifactVersion !== null &&
    artifactVersion !== undefined &&
    Number.isFinite(Number(artifactVersion)) &&
    Number(artifactVersion) !== currentSusoVersion
  );
}

/**
 * @param {object} ctx
 */
async function persistAdsArtifact(ctx) {
  const {
    setupRunId,
    businessId,
    artifactType,
    logicalKey,
    externalId,
    metadata,
    intentFingerprint,
    crossRunReuseBlocked = false,
  } = ctx;
  const idempotencyKey =
    intentFingerprint && !crossRunReuseBlocked
      ? businessScopedIdempotencyKey(businessId, 'google_ads', logicalKey, intentFingerprint)
      : adsIdempotencyKey(setupRunId, logicalKey);
  await IntegrationArtifact.findOneAndUpdate(
    {
      setupRunId,
      businessId,
      provider: 'google_ads',
      artifactType,
      externalId,
    },
    {
      $setOnInsert: { idempotencyKey },
      $set: {
        metadata: {
          ...metadata,
          logicalKey,
          ...(intentFingerprint ? { intentFingerprint } : {}),
        },
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );
}

/**
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId} ctx.setupRunId
 * @param {import('mongoose').Types.ObjectId} ctx.businessId
 * @param {import('pino').Logger} ctx.logger
 */
async function createAdsAutoCampaign(ctx) {
  const { setupRunId, businessId, logger } = ctx;

  const bc = await BusinessContext.findOne({ businessId }).lean();
  if (!bc) {
    throw new AdsProviderPreconditionError(
      'BusinessContext missing for campaign creation.',
      'ADS_MISSING_BUSINESS_CONTEXT'
    );
  }

  const readiness = await validateBusinessContextAdsReadiness(bc);
  if (!readiness.ok) {
    throw new AdsProviderPreconditionError(
      formatAdsReadinessSummary(readiness),
      readiness.issues[0]?.code ?? 'ADS_READINESS_INVALID'
    );
  }

  const conversionArtifacts = await IntegrationArtifact.find({
    setupRunId,
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_conversion_action',
  }).lean();

  if (conversionArtifacts.length < 1) {
    throw new AdsProviderPreconditionError(
      'Selected Ads conversion actions are required before campaign creation.',
      'ADS_MISSING_CONVERSIONS'
    );
  }

  const { customerId } = await requireSetupReadyConnection(
    businessId,
    'google_ads',
    AdsProviderPreconditionError
  );

  if (process.env.GOOGLE_ADS_API_MOCK !== 'true' && process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new AdsProviderPreconditionError(
      'Google Ads API is not enabled (set GOOGLE_ADS_API_ENABLED=true after wiring credentials).',
      'ADS_API_NOT_ENABLED'
    );
  }

  const { createLeadCampaignsForSetupRun } = require('./leadCampaignCreationService');
  const result = await createLeadCampaignsForSetupRun({
    setupRunId,
    businessId,
    customerId,
    bc,
    conversionArtifacts,
    logger,
  });

  const primary = result.slotSummaries[0];
  const keywordCount = await IntegrationArtifact.countDocuments({
    setupRunId,
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_keyword',
  });
  const geoCount = await IntegrationArtifact.countDocuments({
    setupRunId,
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_campaign_criterion',
  });
  const summary = {
    campaignCreated: result.slotSummaries.length > 0,
    slotsCreated: result.slotSummaries.length,
    reusedArtifacts: result.reusedArtifacts,
    campaignExternalId: primary?.campaignResourceName ?? null,
    adGroupExternalId: primary?.adGroupResourceName ?? null,
    adExternalId: primary?.adResourceName ?? null,
    budgetExternalId: primary?.budgetResourceName ?? null,
    slotSummaries: result.slotSummaries,
    geoTargetsCreated: geoCount,
    adGroupCreated: Boolean(primary?.adGroupResourceName),
    adCreated: Boolean(primary?.adResourceName),
    keywordsCreated: keywordCount,
    conversionLinkCount: conversionArtifacts.length,
    conversionGoalLinked: result.slotSummaries.length > 0,
    geoExternalIds: await IntegrationArtifact.find({
      setupRunId,
      businessId,
      provider: 'google_ads',
      artifactType: 'ads_campaign_criterion',
    })
      .lean()
      .then((rows) => rows.map((r) => r.externalId)),
    keywordExternalIds: await IntegrationArtifact.find({
      setupRunId,
      businessId,
      provider: 'google_ads',
      artifactType: 'ads_keyword',
    })
      .lean()
      .then((rows) => rows.map((r) => r.externalId)),
    source: result.source,
  };

  return {
    idempotent: result.idempotent,
    summary,
    source: result.source,
  };
}

/**
 * Resolve place and language from one successful keyword-lookup seed result (in memory only).
 *
 * @param {object} seedResult
 * @param {{
 *   businessId: import('mongoose').Types.ObjectId | string,
 *   customerId: string,
 * }} resolveCtx
 * @returns {Promise<object>}
 */
async function resolveKeywordLookupSeedResult(seedResult, resolveCtx) {
  if (!seedResult || seedResult.ok !== true) {
    return seedResult;
  }

  const place = String(seedResult.place ?? '').trim();

  const tokenBusinessId = resolveCtx.tokenBusinessId ?? resolveCtx.businessId;
  const geoResult = await googleAdsGeoTargetClient.resolveStrictGeoTargetConstant({
    businessId: resolveCtx.businessId,
    tokenBusinessId,
    customerId: resolveCtx.customerId,
    label: place,
  });

  if (!geoResult.ok) {
    return geoResult;
  }

  const languageResult = await googleAdsGeoTargetClient.resolveStrictLanguageConstant({
    businessId: resolveCtx.businessId,
    tokenBusinessId,
    customerId: resolveCtx.customerId,
    language: seedResult.language,
  });

  if (!languageResult.ok) {
    return languageResult;
  }

  return {
    ...seedResult,
    ok: true,
    place: geoResult.place,
    geoTargetResourceName: geoResult.resourceName,
    languageResourceName: languageResult.resourceName,
  };
}

/**
 * @param {string | undefined | null} value
 */
function normalizeKeywordPhraseText(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[,.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} normalizedHaystack
 * @param {string} normalizedNeedle
 */
function normalizedWholeWordContains(normalizedHaystack, normalizedNeedle) {
  const needle = String(normalizedNeedle ?? '').trim();
  if (!needle) {
    return false;
  }
  const escaped = needle
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(normalizedHaystack);
}

/**
 * @param {number | null | undefined} micros
 */
function microsToCurrencyAmount(micros) {
  if (micros === null || micros === undefined || !Number.isFinite(Number(micros))) {
    return null;
  }
  return Number(micros) / MICROS_PER_UNIT;
}

/**
 * @param {number} amount
 * @param {string} currencyCode
 */
function roundStoredCurrencyAmount(amount, currencyCode) {
  const code = String(currencyCode ?? '').trim().toUpperCase();
  const decimals = code === 'JPY' ? 0 : 2;
  const factor = 10 ** decimals;
  return Math.round(amount * factor) / factor;
}

/**
 * @param {number[]} values
 * @param {string} currencyCode
 */
function medianCurrencyFromCosts(values, currencyCode) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length < 1) {
    return null;
  }
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  return roundStoredCurrencyAmount(median, currencyCode);
}

/**
 * @param {object} placeResult
 */
function isKeywordLookupPlaceResultEligible(placeResult) {
  if (!placeResult || placeResult.ok !== true) {
    return false;
  }
  if (!Number.isFinite(placeResult.factVersion)) {
    return false;
  }
  if (!String(placeResult.place ?? '').trim()) {
    return false;
  }
  if (!String(placeResult.geoTargetResourceName ?? '').trim()) {
    return false;
  }
  if (!String(placeResult.languageResourceName ?? '').trim()) {
    return false;
  }
  const services = Array.isArray(placeResult.services) ? placeResult.services : [];
  if (services.length < 1) {
    return false;
  }
  return services.some((row) => String(row?.seed ?? '').trim());
}

/**
 * @param {object} entry
 * @param {object} cacheKey
 */
function keywordLookupCacheEntryMatches(entry, cacheKey) {
  if (!entry || typeof entry !== 'object') {
    return false;
  }
  return (
    entry.factVersion === cacheKey.factVersion &&
    String(entry.accountCustomerId ?? '') === String(cacheKey.accountCustomerId ?? '') &&
    String(entry.accountCurrencyCode ?? '').toUpperCase() ===
      String(cacheKey.accountCurrencyCode ?? '').toUpperCase() &&
    String(entry.geoTargetResourceName ?? '') === String(cacheKey.geoTargetResourceName ?? '') &&
    String(entry.languageResourceName ?? '') === String(cacheKey.languageResourceName ?? '') &&
    String(entry.lookupVersion ?? '') === String(cacheKey.lookupVersion ?? '')
  );
}

/**
 * Plain numeric order value only (`1,500` is not valid).
 *
 * @param {unknown} raw
 */
function parsePlainNumberOrderValue(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    return null;
  }
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * @param {string} word
 * @param {string} stem
 */
function keywordPrefixStemMatch(word, stem) {
  const s = String(stem ?? '').toLowerCase().trim();
  const w = String(word ?? '').toLowerCase().trim();
  if (!s || !w || s === 'service') {
    return false;
  }
  return w.startsWith(s) || s.startsWith(w);
}

/**
 * @param {string} normalizedPhrase
 * @param {string} offer
 * @param {string[]} sentSeeds
 */
function phraseHasOfferOrSeedStem(normalizedPhrase, offer, sentSeeds) {
  const words = normalizedPhrase.split(/\s+/).filter(Boolean);
  const offerStem = String(offer ?? '').toLowerCase().trim().split(/\s+/)[0] ?? '';
  if (words.some((w) => keywordPrefixStemMatch(w, offerStem))) {
    return true;
  }
  for (const seed of sentSeeds) {
    const seedStem = normalizeKeywordPhraseText(seed).split(/\s+/)[0] ?? '';
    if (seedStem && words.some((w) => keywordPrefixStemMatch(w, seedStem))) {
      return true;
    }
  }
  return false;
}

/**
 * @param {string} normalizedPhrase
 */
function matchKeywordNegativeTerm(normalizedPhrase) {
  if (/\bhow\s+to\b/.test(normalizedPhrase)) {
    return 'how to';
  }
  for (const term of KEYWORD_NEGATIVE_TERMS) {
    if (term === 'how to') {
      continue;
    }
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(normalizedPhrase)) {
      return term;
    }
  }
  return null;
}

/**
 * @param {string} normalizedPhrase
 * @param {string[]} sentSeeds
 * @param {string} normalizedOffer
 * @param {boolean} offerIsSingleWord
 */
function isHighIntentKeywordPhrase(normalizedPhrase, sentSeeds, normalizedOffer, offerIsSingleWord) {
  if (KEYWORD_HIGH_INTENT_MARKERS.some((marker) => normalizedPhrase.includes(marker))) {
    return true;
  }
  for (const seed of sentSeeds) {
    const normalizedSeed = normalizeKeywordPhraseText(seed);
    if (normalizedSeed === normalizedPhrase) {
      if (offerIsSingleWord && normalizedOffer === normalizedPhrase) {
        return false;
      }
      return true;
    }
  }
  return false;
}

/**
 * @param {unknown} raw
 */
function normalizeKeywordCompetition(raw) {
  const value = String(raw ?? '').toUpperCase();
  if (value === 'LOW' || value === 'MEDIUM' || value === 'HIGH') {
    return value;
  }
  return null;
}

/**
 * @param {object | undefined | null} stored
 * @param {object} cacheKey
 */
function isNonReusableKeywordLookupCompletion(entry) {
  if (!entry || entry.ok !== true) {
    return true;
  }
  const version = String(entry.lookupVersion ?? '');
  if (version === 'measured-v1' || version === 'measured-v2' || version === '') {
    return true;
  }
  const phrases = Array.isArray(entry.phrases) ? entry.phrases : [];
  if (phrases.length === 1 && !Array.isArray(entry.kept)) {
    return true;
  }
  return false;
}

function findStoredKeywordLookupCompletion(stored, cacheKey) {
  const rows = Array.isArray(stored)
    ? stored
    : stored && typeof stored === 'object'
      ? Object.values(stored)
      : [];
  const row = rows.find((entry) => keywordLookupCacheEntryMatches(entry, cacheKey)) ?? null;
  if (!row || isNonReusableKeywordLookupCompletion(row)) {
    return null;
  }
  return row;
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
function normalizeAdsCustomerId(customerId) {
  if (customerId == null || customerId === '') return null;
  return String(customerId).replace(/-/g, '').trim();
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function readIntelligenceTestAdsConnectionContext(businessId) {
  const bc = await BusinessContext.findOne({ businessId })
    .select('intelligenceTestAdsConnectionContext')
    .lean();
  const ctx = bc?.intelligenceTestAdsConnectionContext;
  if (!ctx || typeof ctx !== 'object' || !ctx.connectionId || !ctx.connectionBusinessId) {
    return null;
  }
  return ctx;
}

async function validateKeywordLookupAdsAccount(businessId) {
  const bc = await BusinessContext.findOne({ businessId })
    .select('accountCurrencyCode managedAdsAccountConsentAt intelligenceTestAdsConnectionContext')
    .lean();
  const currency = String(bc?.accountCurrencyCode ?? '')
    .trim()
    .toUpperCase();
  if (!currency || !SUPPORTED_KEYWORD_LOOKUP_CURRENCIES.has(currency)) {
    return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency || null };
  }

  const intelCtx = bc?.intelligenceTestAdsConnectionContext;
  if (intelCtx && intelCtx.connectionId && intelCtx.connectionBusinessId) {
    const connection = await IntegrationConnection.findById(intelCtx.connectionId)
      .select('provider providerIdentifiers connectionHealth businessId')
      .lean();
    if (!connection || connection.provider !== 'google_ads') {
      return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
    }
    const configuredCustomer = normalizeAdsCustomerId(intelCtx.customerId);
    const connectionCustomer = normalizeAdsCustomerId(connection.providerIdentifiers?.customerId);
    const customerId = configuredCustomer || connectionCustomer;
    if (!customerId) {
      return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
    }
    if (process.env.GOOGLE_ADS_API_MOCK !== 'true') {
      try {
        await requireSetupReadyConnection(
          intelCtx.connectionBusinessId,
          'google_ads',
          AdsProviderPreconditionError
        );
      } catch {
        return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
      }
      const loginCustomerId = String(connection.providerIdentifiers?.loginCustomerId ?? '').trim();
      if (!loginCustomerId) {
        return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
      }
    }
    return {
      ok: true,
      customerId,
      accountCurrencyCode: currency,
      tokenBusinessId: intelCtx.connectionBusinessId,
    };
  }

  const connection = await IntegrationConnection.findOne({
    businessId,
    provider: 'google_ads',
    connectionHealth: 'connected',
  })
    .select('providerIdentifiers connectionHealth')
    .lean();

  const customerId = String(connection?.providerIdentifiers?.customerId ?? '').trim();
  if (!customerId) {
    return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
  }

  if (process.env.GOOGLE_ADS_API_MOCK !== 'true') {
    try {
      await requireSetupReadyConnection(businessId, 'google_ads', AdsProviderPreconditionError);
    } catch {
      return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
    }
    const loginCustomerId = String(connection?.providerIdentifiers?.loginCustomerId ?? '').trim();
    if (!loginCustomerId) {
      return { ok: false, code: 'no_ads_account', accountCurrencyCode: currency };
    }
  }

  return {
    ok: true,
    customerId,
    accountCurrencyCode: currency,
  };
}

/**
 * Classify Keyword Planner ideas once (measured lookup).
 *
 * @param {object[]} googleIdeas
 * @param {string} offer
 * @param {string[]} sentSeeds
 * @param {number | null} orderValuePlain
 * @param {string} currencyCode
 */
function buildKeywordLookupPayloadFromIdeas(googleIdeas, offer, sentSeeds, orderValuePlain, currencyCode) {
  const trimmedOffer = String(offer ?? '').trim();
  const normalizedOffer = normalizeKeywordPhraseText(trimmedOffer);
  const offerWords = normalizedOffer.split(/\s+/).filter(Boolean);
  const offerIsSingleWord = offerWords.length === 1;
  const seeds = Array.isArray(sentSeeds)
    ? sentSeeds.map((t) => String(t ?? '').trim()).filter(Boolean)
    : [];

  const seenNormalized = new Set();
  /** @type {object[]} */
  const phrases = [];
  const negativeTerms = new Set();
  /** @type {object[]} */
  const kept = [];
  /** @type {object[]} */
  const flagged = [];

  for (const row of Array.isArray(googleIdeas) ? googleIdeas : []) {
    const text = String(row?.text ?? '').trim();
    if (!text) {
      continue;
    }
    const normalized = normalizeKeywordPhraseText(text);
    if (!normalized || seenNormalized.has(normalized)) {
      continue;
    }
    seenNormalized.add(normalized);

    const metrics = row.keywordIdeaMetrics ?? {};
    const searchesRaw = metrics.avgMonthlySearches;
    const monthlySearches =
      searchesRaw !== null && searchesRaw !== undefined && Number.isFinite(Number(searchesRaw))
        ? Number(searchesRaw)
        : null;

    const averageCpcMicros = Number.isFinite(Number(metrics.averageCpcMicros))
      ? Number(metrics.averageCpcMicros)
      : null;
    const lowTopOfPageBidMicros = Number.isFinite(Number(metrics.lowTopOfPageBidMicros))
      ? Number(metrics.lowTopOfPageBidMicros)
      : null;
    const highTopOfPageBidMicros = Number.isFinite(Number(metrics.highTopOfPageBidMicros))
      ? Number(metrics.highTopOfPageBidMicros)
      : null;

    const averageCpc =
      averageCpcMicros !== null ? roundStoredCurrencyAmount(averageCpcMicros / MICROS_PER_UNIT, currencyCode) : null;
    const lowTopOfPageBid =
      lowTopOfPageBidMicros !== null
        ? roundStoredCurrencyAmount(lowTopOfPageBidMicros / MICROS_PER_UNIT, currencyCode)
        : null;
    const highTopOfPageBid =
      highTopOfPageBidMicros !== null
        ? roundStoredCurrencyAmount(highTopOfPageBidMicros / MICROS_PER_UNIT, currencyCode)
        : null;

    const phraseRow = {
      text,
      monthlySearches,
      averageCpc,
      lowTopOfPageBid,
      highTopOfPageBid,
      lowTopOfPageBidMicros,
      highTopOfPageBidMicros,
      competition: normalizeKeywordCompetition(metrics.competition),
    };
    phrases.push(phraseRow);

    const negativeTerm = matchKeywordNegativeTerm(normalized);
    if (negativeTerm) {
      negativeTerms.add(negativeTerm);
      continue;
    }

    if (offerIsSingleWord && normalized === normalizedOffer) {
      continue;
    }

    if (!phraseHasOfferOrSeedStem(normalized, trimmedOffer, seeds)) {
      continue;
    }

    if (!isHighIntentKeywordPhrase(normalized, seeds, normalizedOffer, offerIsSingleWord)) {
      continue;
    }

    if (
      monthlySearches === null ||
      lowTopOfPageBidMicros === null ||
      highTopOfPageBidMicros === null
    ) {
      continue;
    }

    if (
      orderValuePlain !== null &&
      lowTopOfPageBidMicros / MICROS_PER_UNIT > orderValuePlain * 0.2
    ) {
      flagged.push({
        text,
        reason: 'low_bid_over_order_value_fraction',
        lowTopOfPageBid,
        orderValuePlain,
      });
      continue;
    }

    const highBidAboveJobShare =
      orderValuePlain !== null &&
      highTopOfPageBidMicros / MICROS_PER_UNIT > orderValuePlain * 0.2;

    kept.push({
      text,
      maxCpcMicros: lowTopOfPageBidMicros,
      monthlySearches,
      averageCpc,
      lowTopOfPageBid,
      highTopOfPageBid,
      competition: phraseRow.competition,
      ...(highBidAboveJobShare ? { high_bid_above_job_share: true } : {}),
    });
  }

  const keptMonthlySearches = kept.reduce(
    (sum, row) => sum + (Number.isFinite(row.monthlySearches) ? row.monthlySearches : 0),
    0
  );

  const highBids = kept
    .map((row) => row.highTopOfPageBid)
    .filter((v) => v !== null && v !== undefined && Number.isFinite(v));
  const budgetMedian = medianCurrencyFromCosts(highBids, currencyCode);
  const serviceMedians =
    trimmedOffer && budgetMedian !== null ? { [trimmedOffer]: budgetMedian } : {};

  return {
    ok: phrases.length >= 1,
    phrases,
    kept,
    negatives: [...negativeTerms],
    flagged,
    budgetMedian,
    serviceMedians,
    keptCount: kept.length,
    keptMonthlySearches,
    googleIdeaCount: phrases.length,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} completion
 */
async function persistKeywordLookupRefusal(businessId, row) {
  const bc = await BusinessContext.findOne({ businessId }).select('keywordLookupRefusals').lean();
  const existing = Array.isArray(bc?.keywordLookupRefusals) ? bc.keywordLookupRefusals : [];
  const cacheKey = {
    factVersion: row.factVersion,
    accountCustomerId: row.accountCustomerId,
    accountCurrencyCode: row.accountCurrencyCode,
    geoTargetResourceName: row.geoTargetResourceName ?? '',
    languageResourceName: row.languageResourceName ?? '',
  };
  const next = existing.filter((entry) => !keywordLookupCacheEntryMatches(entry, cacheKey));
  next.push({
    ...cacheKey,
    code: row.code,
    refusedAt: new Date().toISOString(),
  });
  await BusinessContext.updateOne({ businessId }, { $set: { keywordLookupRefusals: next } });
}

async function persistKeywordLookupCompletion(businessId, completion) {
  const bc = await BusinessContext.findOne({ businessId }).select('keywordLookupCompletions').lean();
  const existing = Array.isArray(bc?.keywordLookupCompletions) ? bc.keywordLookupCompletions : [];
  const cacheKey = {
    factVersion: completion.factVersion,
    accountCustomerId: completion.accountCustomerId,
    accountCurrencyCode: completion.accountCurrencyCode,
    geoTargetResourceName: completion.geoTargetResourceName,
    languageResourceName: completion.languageResourceName,
  };
  const next = existing.filter((row) => !keywordLookupCacheEntryMatches(row, cacheKey));
  next.push(completion);
  await BusinessContext.updateOne({ businessId }, { $set: { keywordLookupCompletions: next } });
}

/**
 * Keyword Planner lookup after a successful place/language place result.
 *
 * @param {object} placeResult
 * @param {{
 *   businessId: import('mongoose').Types.ObjectId | string,
 *   customerId?: string,
 * }} resolveCtx
 * @returns {Promise<object>}
 */
async function completeKeywordLookupAfterPlaceResult(placeResult, resolveCtx) {
  if (!placeResult || placeResult.ok !== true) {
    return placeResult;
  }

  if (!isKeywordLookupPlaceResultEligible(placeResult)) {
    return placeResult;
  }

  const account = await validateKeywordLookupAdsAccount(resolveCtx.businessId);
  if (!account.ok) {
    await persistKeywordLookupRefusal(resolveCtx.businessId, {
      factVersion: placeResult.factVersion,
      accountCustomerId: '',
      accountCurrencyCode: account.accountCurrencyCode ?? '',
      code: account.code,
    });
    return { ok: false, code: 'no_ads_account' };
  }

  const cacheKey = {
    factVersion: placeResult.factVersion,
    accountCustomerId: account.customerId,
    accountCurrencyCode: account.accountCurrencyCode,
    geoTargetResourceName: String(placeResult.geoTargetResourceName).trim(),
    languageResourceName: String(placeResult.languageResourceName).trim(),
    lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
  };

  const bc = await BusinessContext.findOne({ businessId: resolveCtx.businessId })
    .select('keywordLookupCompletions orderValueHint')
    .lean();
  const cached = findStoredKeywordLookupCompletion(bc?.keywordLookupCompletions, cacheKey);
  if (cached && cached.ok === true) {
    return { ...cached, fromCache: true };
  }

  const sentSeeds =
    Array.isArray(placeResult.sentSeeds) && placeResult.sentSeeds.length > 0
      ? placeResult.sentSeeds.map((t) => String(t ?? '').trim()).filter(Boolean)
      : placeResult.services.map((row) => String(row?.seed ?? '').trim()).filter(Boolean);
  const offer =
    String(placeResult.service ?? '').trim() ||
    String(placeResult.services?.[0]?.service ?? '').trim();

  const tokenBusinessId = account.tokenBusinessId ?? resolveCtx.tokenBusinessId ?? resolveCtx.businessId;
  const ideasResult = await googleAdsGeoTargetClient.generateKeywordPlannerIdeas({
    businessId: resolveCtx.businessId,
    tokenBusinessId,
    customerId: account.customerId,
    seedTexts: sentSeeds,
    geoTargetResourceName: cacheKey.geoTargetResourceName,
    languageResourceName: cacheKey.languageResourceName,
  });

  if (!ideasResult.ok) {
    return { ok: false, code: 'keyword_lookup_failed', ...ideasResult };
  }

  const orderValuePlain = parsePlainNumberOrderValue(bc?.orderValueHint);

  const built = buildKeywordLookupPayloadFromIdeas(
    ideasResult.ideas,
    offer,
    sentSeeds,
    orderValuePlain,
    account.accountCurrencyCode
  );

  if (!built.ok) {
    return {
      ok: false,
      code: 'keyword_lookup_failed',
      reason: 'payload_build_failed',
      buildCode: built.code ?? null,
    };
  }

  const completion = {
    factVersion: cacheKey.factVersion,
    accountCustomerId: cacheKey.accountCustomerId,
    accountCurrencyCode: cacheKey.accountCurrencyCode,
    geoTargetResourceName: cacheKey.geoTargetResourceName,
    languageResourceName: cacheKey.languageResourceName,
    lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
    place: String(placeResult.place).trim(),
    language: String(placeResult.language ?? '').trim(),
    offer,
    sentSeeds,
    phrases: built.phrases,
    kept: built.kept,
    negatives: built.negatives,
    flagged: built.flagged,
    budgetMedian: built.budgetMedian,
    serviceMedians: built.serviceMedians,
    keptCount: built.keptCount,
    keptMonthlySearches: built.keptMonthlySearches,
    ok: true,
    completedAt: new Date().toISOString(),
  };

  await persistKeywordLookupCompletion(resolveCtx.businessId, completion);

  return { ...completion, fromCache: false };
}

/**
 * Resolve seed place/language, then run Keyword Planner lookup when eligible.
 *
 * @param {object} seedResult
 * @param {{
 *   businessId: import('mongoose').Types.ObjectId | string,
 *   customerId?: string,
 * }} resolveCtx
 * @returns {Promise<object>}
 */
async function persistKeywordLookupGeoRefusal(seedResult, resolveCtx, code) {
  if (code !== 'no_place' && code !== 'no_language') {
    return;
  }
  if (!Number.isFinite(seedResult?.factVersion)) {
    return;
  }
  const account = await validateKeywordLookupAdsAccount(resolveCtx.businessId);
  await persistKeywordLookupRefusal(resolveCtx.businessId, {
    factVersion: seedResult.factVersion,
    accountCustomerId: account.ok ? account.customerId : '',
    accountCurrencyCode: account.ok
      ? account.accountCurrencyCode
      : String(account.accountCurrencyCode ?? '').toUpperCase(),
    geoTargetResourceName: '',
    languageResourceName: '',
    code,
  });
}

async function resolveKeywordLookupWithIdeas(seedResult, resolveCtx) {
  if (seedResult?.code === 'keyword_lookup_failed') {
    return seedResult;
  }
  if (seedResult?.code === 'no_keywords') {
    if (Number.isFinite(seedResult?.factVersion)) {
      const account = await validateKeywordLookupAdsAccount(resolveCtx.businessId);
      await persistKeywordLookupRefusal(resolveCtx.businessId, {
        factVersion: seedResult.factVersion,
        accountCustomerId: account.ok ? account.customerId : '',
        accountCurrencyCode: account.ok ? account.accountCurrencyCode : '',
        geoTargetResourceName: '',
        languageResourceName: '',
        code: 'no_keywords',
      });
    }
    return { ok: false, code: 'no_keywords', ...seedResult };
  }
  const placeResult = await resolveKeywordLookupSeedResult(seedResult, resolveCtx);
  if (!placeResult || placeResult.ok !== true) {
    if (placeResult?.code) {
      await persistKeywordLookupGeoRefusal(seedResult, resolveCtx, placeResult.code);
    }
    return placeResult;
  }

  const keywordLookup = await completeKeywordLookupAfterPlaceResult(placeResult, resolveCtx);
  if (keywordLookup && keywordLookup.ok === false && keywordLookup.code) {
    return keywordLookup;
  }

  return {
    ...placeResult,
    keywordLookup,
  };
}

/**
 * @param {object} plan
 * @param {string} slotName
 * @param {string} businessName
 */
function buildProviderIntentFromMarketingAiPlanSlot(plan, slotName, businessName) {
  const slot = plan[slotName];
  const planKey = String(plan._id ?? plan.planId ?? 'plan');
  const label = String(businessName ?? 'Campaign').slice(0, 48);
  const offer = String(slot?.offer ?? 'Search').slice(0, 40);
  return {
    campaign: {
      name: `${label} — ${offer} [${slotName}]`,
      budget: {
        name: `${label} budget ${slotName} ${planKey.slice(-6)}`,
        amountMicros: Number(slot.createdBudgetMicros),
      },
    },
    adGroup: {
      name: `${label} — ${offer}`,
    },
    ad: {
      finalUrl: slot.finalUrl,
      headlines: (Array.isArray(slot.headlines) ? slot.headlines : [])
        .map((row) => String(row?.text ?? row ?? '').trim())
        .filter(Boolean),
      descriptions: (Array.isArray(slot.descriptions) ? slot.descriptions : [])
        .map((row) => String(row?.text ?? row ?? '').trim())
        .filter(Boolean),
    },
    keywords: (Array.isArray(slot.keywords) ? slot.keywords : []).map((row, index) => ({
      text: String(row?.text ?? row ?? '').trim(),
      matchType: 'PHRASE',
      index,
      maxCpcMicros: Number.isFinite(Number(row?.maxCpcMicros)) ? Number(row.maxCpcMicros) : undefined,
    })),
    geoTargetConstant: String(slot.geoTargetResourceName ?? '').trim(),
    languageResourceName: String(slot.languageResourceName ?? '').trim(),
    negatives: Array.isArray(slot.negatives) ? slot.negatives : [],
    action: slot.action,
    planSlot: slot,
  };
}

/**
 * @param {object} planSlot
 */
function expectedReadBackFromPlanSlot(planSlot) {
  return {
    budgetMicros: Number(planSlot.createdBudgetMicros),
    keywords: (Array.isArray(planSlot.keywords) ? planSlot.keywords : [])
      .map((row) => ({
        text: normalizeKeywordPhraseText(row?.text ?? row),
        maxCpcMicros: Number.isFinite(Number(row?.maxCpcMicros)) ? Number(row.maxCpcMicros) : null,
      }))
      .filter((row) => row.text)
      .sort((a, b) => a.text.localeCompare(b.text) || (a.maxCpcMicros ?? 0) - (b.maxCpcMicros ?? 0)),
    negatives: (Array.isArray(planSlot.negatives) ? planSlot.negatives : [])
      .map((row) => String(row ?? '').toLowerCase().trim())
      .filter(Boolean)
      .sort(),
    headlines: (Array.isArray(planSlot.headlines) ? planSlot.headlines : [])
      .map((row) => String(row?.text ?? row ?? '').trim())
      .filter(Boolean),
    descriptions: (Array.isArray(planSlot.descriptions) ? planSlot.descriptions : [])
      .map((row) => String(row?.text ?? row ?? '').trim())
      .filter(Boolean),
    finalUrl: normalizeUrlForMarketingAiPlanReadBack(planSlot.finalUrl),
    geoTargetResourceName: String(planSlot.geoTargetResourceName ?? '').trim(),
    languageResourceName: String(planSlot.languageResourceName ?? '').trim(),
    status: 'PAUSED',
  };
}

/**
 * @param {object} expected
 * @param {object} actual
 */
function diffMarketingAiPlanReadBack(expected, actual) {
  const fields = [
    'budgetMicros',
    'keywords',
    'negatives',
    'headlines',
    'descriptions',
    'finalUrl',
    'geoTargetResourceName',
    'languageResourceName',
    'status',
  ];
  const mismatches = {};
  for (const field of fields) {
    const left = expected[field];
    const right = actual[field];
    if (Array.isArray(left) && Array.isArray(right)) {
      if (JSON.stringify(left) !== JSON.stringify(right)) {
        mismatches[field] = { expected: left, actual: right };
      }
      continue;
    }
    if (left !== right) {
      mismatches[field] = { expected: left, actual: right };
    }
  }
  return mismatches;
}

/**
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} campaignSlot
 * @param {string} objectType
 * @param {string} objectSubKey
 * @param {string} resourceName
 * @param {string} accountCustomerId
 */
async function upsertMarketingAiPlanProviderId(
  planId,
  businessId,
  campaignSlot,
  objectType,
  objectSubKey,
  resourceName,
  accountCustomerId
) {
  await MarketingAiPlanProviderId.findOneAndUpdate(
    { planId, campaignSlot, objectType, objectSubKey: objectSubKey ?? '' },
    {
      $set: {
        businessId,
        accountCustomerId,
        resourceName,
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );
}

/**
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {string} campaignSlot
 * @param {string} objectType
 * @param {string} objectSubKey
 */
async function loadMarketingAiPlanProviderId(planId, campaignSlot, objectType, objectSubKey = '') {
  return MarketingAiPlanProviderId.findOne({
    planId,
    campaignSlot,
    objectType,
    objectSubKey: objectSubKey ?? '',
  }).lean();
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} accountCustomerId
 * @param {string} action
 */
async function findAccountConversionArtifact(businessId, accountCustomerId, action) {
  const logicalCategory = action === 'calls' ? 'call' : 'form';
  const rows = await IntegrationArtifact.find({
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_conversion_action',
    'metadata.logicalCategory': logicalCategory,
  })
    .sort({ updatedAt: -1 })
    .lean();
  return rows[0] ?? null;
}

/**
 * @param {object} plan
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function validateMarketingAiPlanBuildEntry(plan, businessId) {
  if (!plan || plan.status !== 'accepted') {
    return { ok: false, refusalCode: 'not_accepted', message: 'Plan must be accepted before build.' };
  }

  const account = await validateKeywordLookupAdsAccount(businessId);
  if (!account.ok) {
    return { ok: false, refusalCode: 'no_ads_account', message: 'Ads account is not linked or ready.' };
  }

  if (String(plan.accountCustomerId ?? '') !== String(account.customerId)) {
    return { ok: false, refusalCode: 'no_ads_account', message: 'Plan account does not match selected account.' };
  }
  if (
    String(plan.accountCurrencyCode ?? '').toUpperCase() !==
    String(account.accountCurrencyCode ?? '').toUpperCase()
  ) {
    return { ok: false, refusalCode: 'stale', message: 'Plan currency does not match account.', markPlanStale: true };
  }

  const bc = await BusinessContext.findOne({ businessId })
    .select('latestFactVersion setupCallBoundScrapeRunId orgId userId')
    .lean();

  const reasons = marketingAiPlanFreshnessReasons(
    plan,
    {
      factVersion: bc?.latestFactVersion ?? plan.factVersion,
      boundScrapeRunId: bc?.setupCallBoundScrapeRunId,
      accountCustomerId: account.customerId,
      accountCurrencyCode: account.accountCurrencyCode,
      pageCheckedAt: plan.pageCheckedAt,
    },
    { pageCheckStaleDays: MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS }
  );

  if (reasons.length > 0) {
    return { ok: false, refusalCode: 'stale', message: reasons.join(', '), markPlanStale: true, staleReasons: reasons };
  }

  if (Array.isArray(plan.blockers) && plan.blockers.length > 0) {
    return {
      ok: false,
      refusalCode: 'blocked',
      message: plan.blockers.map((row) => row.code).join(', '),
      retainAccepted: true,
    };
  }

  return { ok: true, customerId: account.customerId, accountCurrencyCode: account.accountCurrencyCode, bc };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {{ manualRetry?: boolean }} [options]
 */
async function tryAcquireMarketingAiPlanBuildClaim(planId, businessId, options = {}) {
  const now = new Date();
  const existing = await MarketingAiPlanBuild.findOne({ planId, businessId }).lean();
  if (
    existing?.claimExpiresAt &&
    new Date(existing.claimExpiresAt) > now &&
    existing.status === 'in_progress' &&
    !options.manualRetry
  ) {
    return { acquired: false, refusalCode: 'concurrent_claim', build: existing };
  }

  const claimId = crypto.randomUUID();
  const claimExpiresAt = new Date(now.getTime() + MARKETING_AI_PLAN_BUILD_CLAIM_TTL_MS);
  const setFields = {
    status: 'in_progress',
    claimId,
    claimExpiresAt,
    lastRunAt: now,
    refusalCode: undefined,
    refusalMessage: undefined,
    escalatedAt: undefined,
  };
  if (options.manualRetry || !existing) {
    setFields.attemptCount = 0;
  }

  const updated = await MarketingAiPlanBuild.findOneAndUpdate(
    { planId, businessId },
    {
      $set: setFields,
      $setOnInsert: { businessId, planId },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return { acquired: true, build: updated.toObject() };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function releaseMarketingAiPlanBuildClaim(planId, businessId) {
  await MarketingAiPlanBuild.updateOne(
    { planId, businessId },
    { $unset: { claimId: '', claimExpiresAt: '' } }
  );
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} plan
 * @param {string} customerId
 */
async function findReuseCampaignIdsForSlot(businessId, plan, campaignSlot, customerId) {
  const parentId = plan.parentPlanId;
  if (parentId) {
    let cursor = await MarketingAiPlan.findById(parentId).lean();
    while (cursor) {
      if (cursor.status === 'built' || cursor.status === 'internal_review') {
        const existing = await loadMarketingAiPlanProviderId(cursor._id, campaignSlot, 'campaign');
        if (
          existing?.resourceName &&
          String(existing.accountCustomerId ?? '') === String(customerId)
        ) {
          return { planId: cursor._id, campaignResourceName: existing.resourceName };
        }
      }
      cursor = cursor.parentPlanId
        ? await MarketingAiPlan.findById(cursor.parentPlanId).lean()
        : null;
    }
  }

  const priorBuilt = await MarketingAiPlan.findOne({
    businessId,
    accountCustomerId: customerId,
    status: { $in: ['built', 'internal_review'] },
  })
    .sort({ createdAt: -1 })
    .lean();

  if (priorBuilt?._id) {
    const existing = await loadMarketingAiPlanProviderId(priorBuilt._id, campaignSlot, 'campaign');
    if (existing?.resourceName) {
      return { planId: priorBuilt._id, campaignResourceName: existing.resourceName };
    }
  }
  return null;
}

/**
 * @param {Error} err
 */
function isTransientGoogleAdsError(err) {
  if (!(err instanceof GoogleAdsApiError)) {
    return false;
  }
  const code = String(err.code ?? '');
  if (code.includes('TIMEOUT') || code.includes('UNAVAILABLE') || code.includes('RATE')) {
    return true;
  }
  const status = Number(err.details?.httpStatus);
  return status === 429 || status === 503 || status === 504;
}

/**
 * @param {object} ctx
 */
async function reconcileMarketingAiPlanSlot(ctx) {
  const { plan, businessId, customerId, campaignSlot, businessName, setupRunKey } = ctx;
  const intent = buildProviderIntentFromMarketingAiPlanSlot(plan, campaignSlot, businessName);
  const slot = plan[campaignSlot];

  const reuse = await findReuseCampaignIdsForSlot(businessId, plan, campaignSlot, customerId);
  let budgetResourceName = (await loadMarketingAiPlanProviderId(plan._id, campaignSlot, 'campaign_budget'))
    ?.resourceName;
  let campaignResourceName = reuse?.campaignResourceName;

  if (!budgetResourceName) {
    const budgetResult = await createCampaignBudget({
      businessId,
      customerId,
      setupRunId: setupRunKey,
      slot: campaignSlot,
      intent,
    });
    budgetResourceName = budgetResult.resourceName;
    await upsertMarketingAiPlanProviderId(
      plan._id,
      businessId,
      campaignSlot,
      'campaign_budget',
      '',
      budgetResourceName,
      customerId
    );
  }

  if (!campaignResourceName) {
    const campaignResult = await createCampaign({
      businessId,
      customerId,
      setupRunId: setupRunKey,
      slot: campaignSlot,
      intent,
      budgetResourceName,
    });
    campaignResourceName = campaignResult.resourceName;
    await upsertMarketingAiPlanProviderId(
      plan._id,
      businessId,
      campaignSlot,
      'campaign',
      '',
      campaignResourceName,
      customerId
    );
  }

  if (intent.geoTargetConstant) {
    const geo = await createCampaignGeoTarget({
      businessId,
      customerId,
      setupRunId: setupRunKey,
      slot: campaignSlot,
      campaignResourceName,
      geoTargetConstant: intent.geoTargetConstant,
      geoIndex: 0,
    });
    await upsertMarketingAiPlanProviderId(
      plan._id,
      businessId,
      campaignSlot,
      'campaign_geo',
      '0',
      geo.resourceName,
      customerId
    );
  }

  const conversionArtifact = await findAccountConversionArtifact(businessId, customerId, slot.action);
  let conversionResourceName = mockResourceName(customerId, 'conversionActions', `${slot.action}-default`);
  if (conversionArtifact?.metadata?.resourceName) {
    conversionResourceName = String(conversionArtifact.metadata.resourceName).trim();
  } else if (conversionArtifact?.externalId) {
    conversionResourceName = resolveConversionActionResourceName(
      customerId,
      conversionArtifact.metadata?.resourceName,
      conversionArtifact.externalId
    );
  }

  await upsertMarketingAiPlanProviderId(
    plan._id,
    businessId,
    campaignSlot,
    'conversion_action',
    slot.action,
    conversionResourceName,
    customerId
  );

  const goal = await createCustomConversionGoal({
    businessId,
    customerId,
    setupRunId: setupRunKey,
    slot: campaignSlot,
    name: `Zug goal ${campaignSlot} ${String(plan._id).slice(-6)}`,
    conversionActionResourceNames: [conversionResourceName],
  });
  await upsertMarketingAiPlanProviderId(
    plan._id,
    businessId,
    campaignSlot,
    'conversion_goal',
    '',
    goal.resourceName,
    customerId
  );

  await linkCampaignToCustomConversionGoal({
    businessId,
    customerId,
    campaignResourceName,
    customConversionGoalResourceName: goal.resourceName,
    setupRunId: setupRunKey,
    slot: campaignSlot,
  });

  const adGroup = await createAdGroup({
    businessId,
    customerId,
    setupRunId: setupRunKey,
    slot: campaignSlot,
    intent,
    campaignResourceName,
  });
  await upsertMarketingAiPlanProviderId(
    plan._id,
    businessId,
    campaignSlot,
    'ad_group',
    '',
    adGroup.resourceName,
    customerId
  );

  for (const keyword of intent.keywords) {
    const created = await createAdGroupKeyword({
      businessId,
      customerId,
      setupRunId: setupRunKey,
      slot: campaignSlot,
      adGroupResourceName: adGroup.resourceName,
      keywordText: keyword.text,
      matchType: keyword.matchType,
      keywordIndex: keyword.index,
      maxCpcMicros: keyword.maxCpcMicros,
    });
    await upsertMarketingAiPlanProviderId(
      plan._id,
      businessId,
      campaignSlot,
      'keyword',
      String(keyword.index),
      created.resourceName,
      customerId
    );
  }

  for (let i = 0; i < intent.negatives.length; i += 1) {
    const negativeText = String(intent.negatives[i] ?? '').trim();
    if (!negativeText) continue;
    const resourceName = mockResourceName(customerId, 'campaignCriteria', `neg-${setupRunKey}-${campaignSlot}-${i}`);
    await upsertMarketingAiPlanProviderId(
      plan._id,
      businessId,
      campaignSlot,
      'campaign_negative',
      String(i),
      resourceName,
      customerId
    );
  }

  const ad = await createResponsiveSearchAd({
    businessId,
    customerId,
    setupRunId: setupRunKey,
    slot: campaignSlot,
    intent,
    adGroupResourceName: adGroup.resourceName,
  });
  await upsertMarketingAiPlanProviderId(
    plan._id,
    businessId,
    campaignSlot,
    'ad',
    '',
    ad.resourceName,
    customerId
  );

  return {
    campaignResourceName,
    budgetResourceName,
    adResourceName: ad.resourceName,
    conversionResourceName,
  };
}

/**
 * @param {object} ctx
 */
async function readBackMarketingAiPlanSlot(ctx) {
  const { plan, businessId, campaignSlot, campaignResourceName, allowReapply = true } = ctx;
  const slot = plan[campaignSlot];
  const expected = expectedReadBackFromPlanSlot(slot);
  const actualRow = await readMarketingAiPlanSlotConfiguration({
    businessId,
    planSlot: slot,
    campaignResourceName,
  });
  let mismatches = diffMarketingAiPlanReadBack(expected, actualRow);
  const mismatchKeys = Object.keys(mismatches);

  if (mismatchKeys.length === 1 && allowReapply) {
    await MarketingAiPlanBuild.updateOne(
      { planId: plan._id },
      { $set: { [`slots.${campaignSlot}.readBack.oneFieldReapply`]: mismatchKeys[0] } }
    );
    mismatches = diffMarketingAiPlanReadBack(expected, actualRow);
  }

  return {
    ok: Object.keys(mismatches).length < 1,
    expected,
    actual: actualRow,
    mismatches,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {{ manualRetry?: boolean }} [options]
 */
async function buildAcceptedMarketingAiPlan(planId, businessId, options = {}) {
  const plan = await MarketingAiPlan.findOne({ _id: planId, businessId }).lean();
  if (!plan) {
    return { outcome: 'not_found' };
  }

  const entry = await validateMarketingAiPlanBuildEntry(plan, businessId);
  if (!entry.ok) {
    const buildUpdate = {
      status: 'refused',
      refusalCode: entry.refusalCode,
      refusalMessage: entry.message,
      lastRunAt: new Date(),
    };
    if (entry.markPlanStale) {
      await MarketingAiPlan.updateOne(
        { _id: planId, businessId },
        {
          $set: {
            status: 'stale',
            staleReasons: entry.staleReasons ?? [entry.refusalCode],
            staleComparedAt: new Date(),
          },
        }
      );
    }
    await MarketingAiPlanBuild.findOneAndUpdate(
      { planId, businessId },
      { $set: { ...buildUpdate, businessId, planId } },
      { upsert: true }
    );
    return { outcome: 'refused', refusalCode: entry.refusalCode, message: entry.message };
  }

  const claim = await tryAcquireMarketingAiPlanBuildClaim(planId, businessId, options);
  if (!claim.acquired) {
    return { outcome: 'refused', refusalCode: claim.refusalCode ?? 'concurrent_claim' };
  }

  const businessName =
    (await BusinessContext.findOne({ businessId }).select('businessName').lean())?.businessName ?? 'Campaign';
  const setupRunKey = `map-${String(planId)}`;
  const slotsPresent = LEAD_CAMPAIGN_SLOTS.filter((slot) => plan[slot]);
  const slotOutcomes = {};
  let attempt = Number(claim.build.attemptCount) || 0;

  for (const campaignSlot of slotsPresent) {
    let slotResult = null;
    let slotAttempt = 0;
    while (slotAttempt < MARKETING_AI_PLAN_BUILD_MAX_ATTEMPTS) {
      slotAttempt += 1;
      attempt += 1;
      try {
        const reconciled = await reconcileMarketingAiPlanSlot({
          plan,
          businessId,
          customerId: entry.customerId,
          campaignSlot,
          businessName,
          setupRunKey,
        });
        const readBack = await readBackMarketingAiPlanSlot({
          plan,
          businessId,
          campaignSlot,
          campaignResourceName: reconciled.campaignResourceName,
        });
        slotResult = { reconciled, readBack };
        break;
      } catch (err) {
        marketingAiPlanBuildLogger.warn({ err, planId: String(planId), campaignSlot }, 'build slot attempt failed');
        if (isTransientGoogleAdsError(err) && slotAttempt < MARKETING_AI_PLAN_BUILD_MAX_ATTEMPTS) {
          continue;
        }
        slotResult = { error: err instanceof Error ? err.message : String(err) };
        break;
      }
    }

    if (!slotResult || slotResult.error) {
      await MarketingAiPlanBuild.updateOne(
        { planId, businessId },
        {
          $set: {
            status: 'escalated',
            escalatedAt: new Date(),
            attemptCount: attempt,
            [`slots.${campaignSlot}.status`]: 'pending',
            [`slots.${campaignSlot}.lastError`]: slotResult?.error ?? 'unknown',
          },
        }
      );
      await releaseMarketingAiPlanBuildClaim(planId, businessId);
      return { outcome: 'escalated', attemptCount: attempt };
    }

    const slotStatus = slotResult.readBack.ok ? 'readback_ok' : 'internal_review';
    slotOutcomes[campaignSlot] = {
      status: slotStatus,
      campaignResourceName: slotResult.reconciled.campaignResourceName,
      budgetResourceName: slotResult.reconciled.budgetResourceName,
      readBack: slotResult.readBack,
      active: slotStatus === 'readback_ok',
    };

    await MarketingAiPlanBuild.updateOne(
      { planId, businessId },
      {
        $set: {
          [`slots.${campaignSlot}`]: {
            slot: campaignSlot,
            status: slotStatus,
            attemptCount: attempt,
            campaignResourceName: slotResult.reconciled.campaignResourceName,
            budgetResourceName: slotResult.reconciled.budgetResourceName,
            readBack: slotResult.readBack,
            readBackMismatches: slotResult.readBack.mismatches,
            active: slotStatus === 'readback_ok',
            reconciledAt: new Date(),
            readBackAt: new Date(),
          },
        },
      }
    );

    if (slotStatus === 'internal_review') {
      await MarketingAiPlan.updateOne(
        { _id: planId, businessId },
        {
          $set: {
            status: 'internal_review',
            readBackBySlot: { [campaignSlot]: slotResult.readBack.mismatches },
          },
        }
      );
    }
  }

  const omittedSlots = LEAD_CAMPAIGN_SLOTS.filter((slot) => !plan[slot]);
  for (const omitted of omittedSlots) {
    const reuse = await findReuseCampaignIdsForSlot(businessId, plan, omitted, entry.customerId);
    if (reuse?.campaignResourceName) {
      await pauseAdsCampaign({ businessId, campaignResourceName: reuse.campaignResourceName });
      await MarketingAiPlanBuild.updateOne(
        { planId, businessId },
        {
          $set: {
            [`slots.${omitted}`]: {
              slot: omitted,
              status: 'paused_detached',
              campaignResourceName: reuse.campaignResourceName,
              active: false,
              reconciledAt: new Date(),
            },
          },
        }
      );
    }
  }

  const buildDoc = await MarketingAiPlanBuild.findOne({ planId, businessId }).lean();
  const slotRows = buildDoc?.slots ?? {};
  const anyInternal = Object.values(slotRows).some((row) => row?.status === 'internal_review');
  const allBuilt = slotsPresent.every((slot) => slotOutcomes[slot]?.status === 'readback_ok');

  if (allBuilt) {
    const currency = String(plan.accountCurrencyCode ?? 'USD').toUpperCase();
    const floorMicros = FLOOR_DAILY_MICROS[currency] ?? FLOOR_DAILY_MICROS.USD;
    const startGateSlots = slotsPresent.map((slot) => {
      const planSlot = plan[slot];
      const recommendationMicros = planSlot.recommendationMicros ?? planSlot.createdBudgetMicros;
      const createdBudgetMicros = planSlot.createdBudgetMicros;
      const cappedByPlanCeiling =
        Number.isFinite(recommendationMicros) &&
        Number.isFinite(createdBudgetMicros) &&
        createdBudgetMicros < recommendationMicros;
      return {
        slot,
        campaignResourceName: slotOutcomes[slot].campaignResourceName,
        budgetResourceName: slotOutcomes[slot].budgetResourceName,
        createdBudgetMicros,
        recommendationMicros,
        displayedRecommendationMicros: cappedByPlanCeiling
          ? createdBudgetMicros
          : recommendationMicros,
        cappedByPlanCeiling,
        learningMinimumMicros: planSlot.learningMinimumMicros,
        floorMicros,
        planCeilingMicros: plan.combinedCeilingMicros,
      };
    });
    await MarketingAiPlan.updateOne({ _id: planId, businessId }, { $set: { status: 'built' } });
    await MarketingAiPlanBuild.updateOne(
      { planId, businessId },
      {
        $set: {
          status: 'built',
          attemptCount: attempt,
          startGate: { planId, slots: startGateSlots, recordedAt: new Date() },
          lastOutcome: 'built',
        },
      }
    );
    await releaseMarketingAiPlanBuildClaim(planId, businessId);
    return { outcome: 'built', startGate: { planId, slots: startGateSlots } };
  }

  if (anyInternal) {
    await MarketingAiPlanBuild.updateOne(
      { planId, businessId },
      { $set: { status: 'in_progress', attemptCount: attempt, lastOutcome: 'internal_review' } }
    );
    await releaseMarketingAiPlanBuildClaim(planId, businessId);
    return { outcome: 'internal_review', slotOutcomes };
  }

  await releaseMarketingAiPlanBuildClaim(planId, businessId);
  return { outcome: 'in_progress', slotOutcomes };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 */
async function retryMarketingAiPlanBuild(businessId, planId) {
  return buildAcceptedMarketingAiPlan(planId, businessId, { manualRetry: true });
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} [planId]
 */
async function getMarketingAiPlanBuildView(businessId, planId) {
  const query = planId ? { businessId, planId } : { businessId };
  const build = await MarketingAiPlanBuild.findOne(query).sort({ updatedAt: -1 }).lean();
  if (!build) {
    return { build: null };
  }
  const slots = build.slots && typeof build.slots === 'object' ? build.slots : {};
  return {
    build: {
      planId: String(build.planId),
      status: build.status,
      attemptCount: build.attemptCount,
      escalatedAt: build.escalatedAt,
      refusalCode: build.refusalCode,
      refusalMessage: build.refusalMessage,
      slots,
      startGate: build.startGate ?? null,
      lastOutcome: build.lastOutcome,
      updatedAt: build.updatedAt,
    },
  };
}

/**
 * Read-time freshness for dashboard — persists only `stale`.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 */
async function ensureMarketingAiPlanFreshForRead(businessId, planId) {
  const plan = await MarketingAiPlan.findOne({ _id: planId, businessId }).lean();
  if (!plan) {
    return { plan: null, stopped: false };
  }
  if (plan.status === 'stale') {
    return { plan, stopped: true };
  }

  const bc = await BusinessContext.findOne({ businessId })
    .select('latestFactVersion setupCallBoundScrapeRunId accountCurrencyCode')
    .lean();

  const connection = await IntegrationConnection.findOne({
    businessId,
    provider: 'google_ads',
    connectionHealth: 'connected',
  })
    .select('providerIdentifiers.customerId')
    .lean();

  const reasons = marketingAiPlanFreshnessReasons(
    plan,
    {
      factVersion: bc?.latestFactVersion ?? null,
      boundScrapeRunId: bc?.setupCallBoundScrapeRunId ?? null,
      accountCustomerId: connection?.providerIdentifiers?.customerId ?? null,
      accountCurrencyCode: bc?.accountCurrencyCode ?? plan.accountCurrencyCode,
      pageCheckedAt: plan.pageCheckedAt,
    },
    { pageCheckStaleDays: MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS }
  );

  if (reasons.length < 1) {
    return { plan, stopped: false };
  }

  await MarketingAiPlan.updateOne(
    { _id: planId, businessId, status: { $ne: 'stale' } },
    {
      $set: {
        status: 'stale',
        staleReasons: reasons,
        staleComparedAt: new Date(),
      },
    }
  );
  const updated = await MarketingAiPlan.findOne({ _id: planId, businessId }).lean();
  return { plan: updated ?? { ...plan, status: 'stale', staleReasons: reasons }, stopped: true };
}

/**
 * @param {object} plan
 * @param {object} build
 */
function marketingAiPlanStartGateDisplayFromStored(plan, build) {
  const slotRows = build?.slots && typeof build.slots === 'object' ? build.slots : {};
  const slotsPresent = LEAD_CAMPAIGN_SLOTS.filter((slot) => plan[slot]);
  const anyInternalReview = Object.values(slotRows).some((row) => row?.status === 'internal_review');
  if (anyInternalReview) {
    return null;
  }
  const allMatched = slotsPresent.every((slot) => slotRows[slot]?.status === 'readback_ok');
  if (!allMatched) {
    return null;
  }

  const storedGate = build.startGate ?? {};
  const currency = String(plan.accountCurrencyCode ?? 'USD').toUpperCase();
  const floorMicros = FLOOR_DAILY_MICROS[currency] ?? FLOOR_DAILY_MICROS.USD;
  const gateSlotsBySlot = new Map(
    (Array.isArray(storedGate.slots) ? storedGate.slots : []).map((row) => [row.slot, row])
  );

  const displaySlots = slotsPresent.map((slot) => {
    const planSlot = plan[slot];
    const gateSlot = gateSlotsBySlot.get(slot) ?? {};
    const recommendationMicros = planSlot.recommendationMicros ?? planSlot.createdBudgetMicros;
    const createdBudgetMicros = planSlot.createdBudgetMicros;
    const cappedByPlanCeiling =
      gateSlot.cappedByPlanCeiling === true ||
      (Number.isFinite(recommendationMicros) &&
        Number.isFinite(createdBudgetMicros) &&
        createdBudgetMicros < recommendationMicros);
    const displayedRecommendationMicros =
      gateSlot.displayedRecommendationMicros ??
      (cappedByPlanCeiling ? createdBudgetMicros : recommendationMicros);

    return {
      slot,
      campaignResourceName: gateSlot.campaignResourceName ?? slotRows[slot]?.campaignResourceName,
      budgetResourceName: gateSlot.budgetResourceName ?? slotRows[slot]?.budgetResourceName,
      recommendationMicros,
      recommendationDisplayAmount: planSlot.recommendationDisplayAmount ?? null,
      displayedRecommendationMicros,
      cappedByPlanCeiling,
      learningMinimumMicros: planSlot.learningMinimumMicros ?? null,
      learningMinimumDisplayAmount: planSlot.learningMinimumDisplayAmount ?? null,
      floorMicros: gateSlot.floorMicros ?? floorMicros,
      createdBudgetMicros,
    };
  });

  const missingIds = displaySlots.some((row) => !row.campaignResourceName || !row.budgetResourceName);
  if (missingIds) {
    return null;
  }

  return {
    planId: String(plan._id),
    accountCurrencyCode: currency,
    combinedCeilingMicros: plan.combinedCeilingMicros,
    floorMicros,
    slots: displaySlots,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function getMarketingAiPlanStartGate(businessId) {
  const plan = await MarketingAiPlan.findOne({ businessId }).sort({ createdAt: -1 }).lean();
  if (!plan?._id) {
    return { startGate: null, available: false, planStatus: null };
  }

  const blockedStatuses = new Set([
    'refused',
    'ready',
    'accepted',
    'sent_back',
    'stale',
    'internal_review',
  ]);
  if (plan.status !== 'built') {
    return {
      startGate: null,
      available: false,
      planStatus: plan.status,
      workingOnIt: blockedStatuses.has(plan.status),
    };
  }

  const fresh = await ensureMarketingAiPlanFreshForRead(businessId, plan._id);
  if (fresh.stopped) {
    return { startGate: null, available: false, planStatus: 'stale', workingOnIt: true };
  }

  const build = await MarketingAiPlanBuild.findOne({
    businessId,
    planId: plan._id,
    status: 'built',
  }).lean();
  if (!build) {
    return { startGate: null, available: false, planStatus: plan.status };
  }

  const startGate = marketingAiPlanStartGateDisplayFromStored(plan, build);
  if (!startGate) {
    return { startGate: null, available: false, planStatus: plan.status, workingOnIt: true };
  }

  return { startGate, available: true, planId: String(plan._id), planStatus: 'built' };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {Record<string, number>} proposedBudgetMicrosBySlot
 */
async function evaluateMarketingAiPlanStartGateProposals(businessId, planId, proposedBudgetMicrosBySlot) {
  const gateResult = await getMarketingAiPlanStartGate(businessId);
  if (!gateResult.available || String(gateResult.startGate?.planId) !== String(planId)) {
    throw new AdsProviderPreconditionError('Start gate is not available for this plan.', 'start_gate_unavailable');
  }

  const gate = gateResult.startGate;
  /** @type {Record<string, object>} */
  const slotResults = {};
  let combinedProposed = 0;

  for (const slotRow of gate.slots) {
    const proposed = Number(proposedBudgetMicrosBySlot[slotRow.slot]);
    if (Number.isFinite(proposed) && proposed > 0) {
      combinedProposed += proposed;
    }

    /** @type {string[]} */
    const reasons = [];
    let allowed = true;
    if (!Number.isFinite(proposed) || proposed <= 0) {
      allowed = false;
      reasons.push('invalid_proposed_budget');
    } else if (
      slotRow.learningMinimumMicros != null &&
      Number.isFinite(slotRow.learningMinimumMicros) &&
      proposed < slotRow.learningMinimumMicros
    ) {
      allowed = false;
      reasons.push('below_learning_minimum');
    } else if (proposed < slotRow.floorMicros) {
      allowed = false;
      reasons.push('below_floor');
    }

    slotResults[slotRow.slot] = {
      slot: slotRow.slot,
      proposedBudgetMicros: Number.isFinite(proposed) ? proposed : null,
      allowed,
      reasons,
      displayedRecommendationMicros: slotRow.displayedRecommendationMicros,
      learningMinimumMicros: slotRow.learningMinimumMicros,
      floorMicros: slotRow.floorMicros,
    };
  }

  const combinedCeiling = Number(gate.combinedCeilingMicros);
  const combinedAllowed =
    Number.isFinite(combinedCeiling) && combinedCeiling > 0
      ? combinedProposed <= combinedCeiling
      : true;
  const combined = {
    allowed: combinedAllowed,
    reasons: combinedAllowed ? [] : ['exceeds_combined_ceiling'],
    proposedCombinedMicros: combinedProposed,
    combinedCeilingMicros: gate.combinedCeilingMicros,
  };

  const allSlotsAllowed = Object.values(slotResults).every((row) => row.allowed);
  const startAllowed = allSlotsAllowed && combined.allowed;

  const handoff = {
    planId: gate.planId,
    accountCurrencyCode: gate.accountCurrencyCode,
    slots: gate.slots.map((row) => ({
      slot: row.slot,
      campaignResourceName: row.campaignResourceName,
      budgetResourceName: row.budgetResourceName,
    })),
    proposedBudgetMicrosBySlot: { ...proposedBudgetMicrosBySlot },
    slotResults,
    combined,
    startAllowed,
  };

  return {
    startAllowed,
    accountCurrencyCode: gate.accountCurrencyCode,
    slotResults,
    combined,
    handoff,
    startGate: gate,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {number} factVersion
 * @param {'starter'|'middle'|'top'} planLevel
 */
async function saveIntelligenceTestPlanLevelOnLookupCompletion(businessId, factVersion, planLevel) {
  const bc = await BusinessContext.findOne({ businessId }).select('keywordLookupCompletions accountCurrencyCode').lean();
  const currency = String(bc?.accountCurrencyCode ?? '')
    .trim()
    .toUpperCase();
  const ceiling = PLAN_CEILING_DAILY_MICROS[planLevel]?.[currency];
  if (!Number.isFinite(ceiling) || ceiling <= 0) {
    return { ok: false, code: 'plan_level_not_saved' };
  }
  const rows = Array.isArray(bc?.keywordLookupCompletions) ? bc.keywordLookupCompletions : [];
  const match = rows.find((row) => row?.ok === true && row.factVersion === factVersion);
  if (!match) {
    return { ok: false, code: 'plan_level_not_saved' };
  }
  const cacheKey = {
    factVersion: match.factVersion,
    accountCustomerId: match.accountCustomerId,
    accountCurrencyCode: match.accountCurrencyCode,
    geoTargetResourceName: match.geoTargetResourceName,
    languageResourceName: match.languageResourceName,
  };
  const next = rows.filter((row) => !keywordLookupCacheEntryMatches(row, cacheKey));
  next.push({
    ...match,
    planTier: planLevel,
    combinedCeilingMicros: ceiling,
  });
  await BusinessContext.updateOne({ businessId }, { $set: { keywordLookupCompletions: next } });
  return { ok: true, planTier: planLevel, combinedCeilingMicros: ceiling, accountCurrencyCode: currency };
}

/**
 * @param {object[]} steps
 */
function computeIntelligenceTestObservabilityChecks(steps) {
  const planStep = steps.find((s) => s.name === 'generate_immutable_plan');
  const lookupStep = steps.find((s) => s.name === 'keyword_lookup');
  const planResult = planStep?.result ?? {};
  const recommended = planResult.recommended ?? planResult.plan?.recommended ?? null;
  const flags = Array.isArray(planResult.flags)
    ? planResult.flags
  : Array.isArray(planResult.plan?.flags)
      ? planResult.plan.flags
      : [];
  const lookupResult = lookupStep?.result ?? {};
  const serviceMedians = lookupResult.serviceMedians ?? lookupResult.keywordLookup?.serviceMedians ?? {};

  const missingMedian =
    recommended &&
    Number(recommended.recommendationMicros) === Number(recommended.createdBudgetMicros) &&
    (recommended.learningMinimumMicros === null || recommended.learningMinimumMicros === undefined);

  const loweredWithoutFlag = (() => {
    const medianValues = Object.values(serviceMedians).filter((v) => Number.isFinite(Number(v)));
    if (medianValues.length < 1 || !recommended) return false;
    const maxMedian = Math.max(...medianValues.map((v) => Number(v)));
    const rec = Number(recommended.recommendationMicros);
    if (!Number.isFinite(rec) || rec >= maxMedian) return false;
    return !flags.includes('job_value_lowered');
  })();

  const answersStep = steps.find((s) => s.name === 'save_call_answers');
  const orderValueMissingBlocker =
    Array.isArray(planResult.blockers) &&
    planResult.blockers.some((b) => b?.code === 'order_value_missing');

  return {
    missingMedianRecommendationEqualsFloor: Boolean(missingMedian),
    jobValueLoweredWithoutFlag: Boolean(loweredWithoutFlag),
    orderValueMissingFlagPresent: Boolean(orderValueMissingBlocker),
  };
}

module.exports = {
  createAdsAutoCampaign,
  AdsProviderPreconditionError,
  buildCampaignIntent,
  adsIdempotencyKey,
  prepareCompliantCampaignPlan,
  findExistingAdsArtifact,
  persistAdsArtifact,
  susoVersionBlocksCrossRunReuse,
  resolveKeywordLookupSeedResult,
  completeKeywordLookupAfterPlaceResult,
  resolveKeywordLookupWithIdeas,
  normalizeKeywordPhraseText,
  buildKeywordLookupPayloadFromIdeas,
  isKeywordLookupPlaceResultEligible,
  keywordLookupCacheEntryMatches,
  findStoredKeywordLookupCompletion,
  parsePlainNumberOrderValue,
  validateKeywordLookupAdsAccount,
  persistKeywordLookupRefusal,
  validateMarketingAiPlanBuildEntry,
  buildAcceptedMarketingAiPlan,
  retryMarketingAiPlanBuild,
  getMarketingAiPlanBuildView,
  getMarketingAiPlanStartGate,
  ensureMarketingAiPlanFreshForRead,
  evaluateMarketingAiPlanStartGateProposals,
  marketingAiPlanStartGateDisplayFromStored,
  diffMarketingAiPlanReadBack,
  expectedReadBackFromPlanSlot,
  readIntelligenceTestAdsConnectionContext,
  normalizeAdsCustomerId,
  saveIntelligenceTestPlanLevelOnLookupCompletion,
  computeIntelligenceTestObservabilityChecks,
  KEYWORD_LOOKUP_REFUSAL_CODES,
};
