'use strict';

const mongoose = require('mongoose');
const { createLogger } = require('../../lib/observability/logger');
const { businessScopedIdempotencyKey } = require('../../constants/idempotency');
const {
  createResponsiveSearchAd,
  pauseAdsCampaign,
} = require('../integrations/googleAdsCampaignClient');
const { GoogleAdsApiError } = require('../integrations/googleAdsConversionCatalogClient');
const { requireSetupReadyConnection } = require('./setupReadyConnectionService');
const { getLeadCampaignSet, updateSlot } = require('./leadCampaignSetService');
const {
  claimProviderResource,
  finalizeProviderResourceClaim,
  markProviderResourceClaimFailed,
  isCreatedProviderArtifact,
} = require('./providerResourceClaim');
const {
  persistAdsArtifact,
  keywordLookupCacheEntryMatches,
  findStoredKeywordLookupCompletion,
  parsePlainNumberOrderValue,
  validateKeywordLookupAdsAccount,
  normalizeKeywordPhraseText,
  buildAcceptedMarketingAiPlan,
  getMarketingAiPlanBuildView,
  getMarketingAiPlanStartGate,
  retryMarketingAiPlanBuild,
} = require('./adsAutoCampaignService');
const {
  FLOOR_DAILY_MICROS,
  PLAN_CEILING_DAILY_MICROS,
  AI_INTELLIGENCE_LAYER_RULE_SOURCE,
  MARKETING_AI_PLAN_CTA_CATALOGUE,
  MARKETING_AI_PLAN_SEND_BACK_SCOPES,
  MARKETING_AI_PLAN_SEND_BACK_ITEM_FIELDS,
  MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS,
  MARKETING_AI_PLAN_REVIEWABLE_STATUS,
  MARKETING_AI_PLAN_READY_SEND_BACK_REASONS,
  MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS,
  KEYWORD_LOOKUP_REFUSAL_CODES,
  KEYWORD_LOOKUP_COMPLETION_VERSION,
  LEARNING_CLICK_DIVISOR,
  LEARNING_CLICKS_PER_DAY,
  RESTRICTED_OFFER_PATTERNS,
  OFF_INTENT_KEYWORD_PATTERNS,
  CALL_KEYWORD_MARKERS,
  QUOTE_KEYWORD_MARKERS,
  DEFAULT_FORWARDING_COUNTRIES_SET,
} = require('../../constants/leadCampaign');
const {
  findSetupCallConfirmedFactVersion,
  scrapePagesForBoundRun,
  hashMarketingAiPlanFrozenInputs,
  buildMarketingAiPlanFrozenInputs,
  marketingAiPlanFreshnessSnapshotFromPlan,
  marketingAiPlanFreshnessReasons,
} = require('./businessFactVersionService');
const { parseInternationalPhone } = require('../scraper/phoneUtils');

const IntegrationArtifact = mongoose.model('IntegrationArtifact');
const CampaignPlan = mongoose.model('CampaignPlan');
const MarketingAiPlan = mongoose.model('MarketingAiPlan');
const BusinessContext = mongoose.model('BusinessContext');
const Subscription = mongoose.model('Subscription');

const MICROS_PER_UNIT = 1_000_000;

const logger = createLogger({ name: 'leadCampaignRegenerationService' });

class LeadCampaignRegenerationError extends Error {
  constructor(message, code = 'LEAD_CAMPAIGN_REGENERATION_ERROR') {
    super(message);
    this.name = 'LeadCampaignRegenerationError';
    this.code = code;
  }
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {'recommended' | 'alternative'} slot
 */
async function loadSlotAdGroupArtifact(businessId, slot) {
  const artifact = await IntegrationArtifact.findOne({
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_ad_group',
    'metadata.slot': slot,
  })
    .sort({ updatedAt: -1 })
    .lean();

  if (!artifact?.externalId) {
    throw new LeadCampaignRegenerationError(
      `No ad group artifact found for slot ${slot}.`,
      'ADS_AD_GROUP_NOT_FOUND'
    );
  }
  return artifact;
}

/**
 * Persist regeneration step before each provider mutation (crash-safe resume).
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} slot
 * @param {number} regenerationNumber
 * @param {string} step
 */
async function persistRegenerationStep(businessId, slot, regenerationNumber, step) {
  await updateSlot(businessId, slot, {
    pendingProviderChange: {
      type: 'regenerate',
      regenerationNumber,
      step,
      updatedAt: new Date().toISOString(),
    },
  });
}

/**
 * Task 28 — regenerate RSA ad for a sent-back slot with per-regeneration claims.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {'recommended' | 'alternative'} slot
 * @param {import('pino').Logger} [parentLogger]
 */
async function regenerateCampaignSlotAd(businessId, slot, parentLogger = logger) {
  const set = await getLeadCampaignSet(businessId);
  const slotDoc = set?.[slot];
  if (!slotDoc?.reservedAt) {
    throw new LeadCampaignRegenerationError('Slot not found.', 'not_found');
  }
  if (slotDoc.reviewStatus !== 'sent_back') {
    throw new LeadCampaignRegenerationError(
      'Regeneration requires review status sent_back.',
      'invalid_review_state'
    );
  }

  const completedRegenerations = slotDoc.completedRegenerations ?? 0;
  if (completedRegenerations >= 2) {
    throw new LeadCampaignRegenerationError(
      'Maximum regenerations reached for this slot.',
      'regeneration_limit_reached'
    );
  }
  const regenerationNumber = slotDoc.regenerationCount ?? 1;
  const scopedKey = `${slot}:ad:regen:${regenerationNumber}`;
  const fingerprint = `regen-${regenerationNumber}`;

  const existingAd = await IntegrationArtifact.findOne({
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_ad',
    idempotencyKey: businessScopedIdempotencyKey(businessId, 'google_ads', scopedKey, fingerprint),
  }).lean();

  if (existingAd?.externalId && !String(existingAd.externalId).startsWith('pending:')) {
    await updateSlot(businessId, slot, {
      reviewStatus: 'pending_review',
      pendingProviderChange: undefined,
      providerResourceNames: {
        ...(slotDoc.providerResourceNames ?? {}),
        ad: existingAd.externalId,
      },
    });
    return { idempotent: true, adResourceName: existingAd.externalId, slot, regenerationNumber };
  }

  const adGroupArtifact = await loadSlotAdGroupArtifact(businessId, slot);
  const setupRunId = adGroupArtifact.setupRunId;
  const plan = await CampaignPlan.findOne({ setupRunId, slot, status: 'applied' }).lean();
  if (!plan?.intent?.ad) {
    throw new LeadCampaignRegenerationError('Campaign plan intent missing for slot.', 'ADS_PLAN_NOT_FOUND');
  }

  const { customerId } = await requireSetupReadyConnection(
    businessId,
    'google_ads',
    LeadCampaignRegenerationError
  );

  await persistRegenerationStep(businessId, slot, regenerationNumber, 'claim_ad');

  const idempotencyKey = businessScopedIdempotencyKey(businessId, 'google_ads', scopedKey, fingerprint);
  const claim = await claimProviderResource({
    setupRunId,
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_ad',
    idempotencyKey,
    pendingExternalId: `pending:${idempotencyKey}`,
    claimMetadata: { logicalKey: scopedKey, slot, regenerationNumber, fingerprint },
  });

  if (!claim.claimed && isCreatedProviderArtifact(claim.artifact)) {
    await updateSlot(businessId, slot, {
      reviewStatus: 'pending_review',
      pendingProviderChange: undefined,
      providerResourceNames: {
        ...(slotDoc.providerResourceNames ?? {}),
        ad: claim.artifact.externalId,
      },
    });
    return { idempotent: true, adResourceName: claim.artifact.externalId, slot, regenerationNumber };
  }

  const priorAdResourceName = slotDoc.providerResourceNames?.ad;
  if (priorAdResourceName) {
    const campaignArtifact = await IntegrationArtifact.findOne({
      businessId,
      provider: 'google_ads',
      artifactType: 'ads_campaign',
      'metadata.slot': slot,
    }).lean();
    if (campaignArtifact?.externalId) {
      await pauseAdsCampaign({
        businessId,
        campaignResourceName: campaignArtifact.externalId,
      });
    }
  }

  await persistRegenerationStep(businessId, slot, regenerationNumber, 'create_ad');

  const clientCtx = {
    businessId,
    customerId,
    setupRunId: setupRunId.toString(),
    intent: plan.intent,
    adGroupResourceName: adGroupArtifact.externalId,
    regenerationNumber,
    slot,
  };

  let created;
  try {
    created = await createResponsiveSearchAd(clientCtx);
    await finalizeProviderResourceClaim({
      idempotencyKey,
      externalId: created.resourceName,
      metadataPatch: { logicalKey: scopedKey, slot, regenerationNumber },
    });
  } catch (err) {
    await markProviderResourceClaimFailed({
      idempotencyKey,
      errorCode: err instanceof GoogleAdsApiError ? err.code : 'GOOGLE_ADS_MUTATE_FAILED',
      errorMessage: err instanceof Error ? err.message : 'ad regeneration failed',
    });
    throw err;
  }

  await persistRegenerationStep(businessId, slot, regenerationNumber, 'finalize');

  await persistAdsArtifact({
    setupRunId,
    businessId,
    artifactType: 'ads_ad',
    logicalKey: scopedKey,
    externalId: created.resourceName,
    intentFingerprint: fingerprint,
    crossRunReuseBlocked: true,
    metadata: {
      slot,
      regenerationNumber,
      adGroupResourceName: adGroupArtifact.externalId,
      finalUrl: plan.intent.ad.finalUrl,
      source: created.source,
    },
  });

  await updateSlot(businessId, slot, {
    reviewStatus: 'pending_review',
    pendingProviderChange: undefined,
    completedRegenerations: completedRegenerations + 1,
    providerResourceNames: {
      ...(slotDoc.providerResourceNames ?? {}),
      ad: created.resourceName,
      priorAd: priorAdResourceName ?? slotDoc.providerResourceNames?.priorAd ?? null,
    },
  });

  parentLogger.info(
    {
      businessId: businessId.toString(),
      slot,
      regenerationNumber,
      adResourceName: created.resourceName,
      provider: 'google_ads',
    },
    'lead campaign ad regenerated'
  );

  return {
    idempotent: false,
    adResourceName: created.resourceName,
    slot,
    regenerationNumber,
    source: created.source,
  };
}

class LeadCampaignImmutablePlanError extends Error {
  constructor(message, code = 'LEAD_CAMPAIGN_IMMUTABLE_PLAN_ERROR') {
    super(message);
    this.name = 'LeadCampaignImmutablePlanError';
    this.code = code;
  }
}

/**
 * @param {object | null | undefined} stored
 * @param {object} cacheKey
 */
function findStoredKeywordLookupRefusal(stored, cacheKey) {
  const rows = Array.isArray(stored) ? stored : [];
  return rows.find((row) => keywordLookupCacheEntryMatches(row, cacheKey)) ?? null;
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
/**
 * Plan generation uses only stored keyword lookup/refusal rows, not live Ads connection checks.
 *
 * @param {object} bc — business context with keyword lookup rows
 * @param {number} factVersion
 */
function resolveStoredMarketingPlanAccountContext(bc, factVersion) {
  const currency = String(bc.accountCurrencyCode ?? '')
    .trim()
    .toUpperCase();
  const refusals = (Array.isArray(bc.keywordLookupRefusals) ? bc.keywordLookupRefusals : []).filter(
    (row) => row?.factVersion === factVersion,
  );
  const completions = (Array.isArray(bc.keywordLookupCompletions) ? bc.keywordLookupCompletions : []).filter(
    (row) => row?.ok === true && row.factVersion === factVersion,
  );
  const refusal = refusals.find((row) => KEYWORD_LOOKUP_REFUSAL_CODES.includes(row?.code));
  if (refusal) {
    const accountCurrencyCode = String(refusal.accountCurrencyCode ?? currency).toUpperCase() || currency;
    const planTier = refusal.planTier ?? 'starter';
    const combinedCeilingMicros =
      refusal.combinedCeilingMicros ??
      PLAN_CEILING_DAILY_MICROS[planTier]?.[accountCurrencyCode] ??
      PLAN_CEILING_DAILY_MICROS.starter.USD;
    return {
      ok: false,
      code: refusal.code,
      customerId: String(refusal.accountCustomerId ?? '').trim(),
      accountCurrencyCode,
      planTier,
      combinedCeilingMicros,
      floorMicros: FLOOR_DAILY_MICROS[accountCurrencyCode] ?? FLOOR_DAILY_MICROS.USD,
    };
  }
  const completion = completions[0];
  if (!completion) {
    return { ok: false, code: 'plan_inputs_not_ready' };
  }
  const accountCurrencyCode = String(completion.accountCurrencyCode ?? currency).toUpperCase();
  const planTier = completion.planTier ?? 'starter';
  const combinedCeilingMicros =
    completion.combinedCeilingMicros ??
    PLAN_CEILING_DAILY_MICROS[planTier]?.[accountCurrencyCode] ??
    PLAN_CEILING_DAILY_MICROS.starter.USD;
  return {
    ok: true,
    customerId: String(completion.accountCustomerId ?? '').trim(),
    accountCurrencyCode,
    planTier,
    combinedCeilingMicros,
    floorMicros: FLOOR_DAILY_MICROS[accountCurrencyCode] ?? FLOOR_DAILY_MICROS.USD,
  };
}

async function resolveMarketingPlanAccountContext(businessId) {
  const account = await validateKeywordLookupAdsAccount(businessId);
  if (!account.ok) {
    return account;
  }

  const bc = await BusinessContext.findOne({ businessId }).select('orgId userId').lean();
  let subscription = null;
  if (bc?.orgId) {
    subscription = await Subscription.findOne({ orgId: bc.orgId }).populate('planId').lean();
  }
  if (!subscription && bc?.userId) {
    subscription = await Subscription.findOne({ userId: bc.userId }).populate('planId').lean();
  }
  const planTier = subscription?.planId?.tier ?? 'starter';
  const currency = account.accountCurrencyCode;
  const ceiling = PLAN_CEILING_DAILY_MICROS[planTier]?.[currency] ?? PLAN_CEILING_DAILY_MICROS.starter.USD;

  return {
    ok: true,
    customerId: account.customerId,
    accountCurrencyCode: currency,
    planTier,
    combinedCeilingMicros: ceiling,
    floorMicros: FLOOR_DAILY_MICROS[currency] ?? FLOOR_DAILY_MICROS.USD,
  };
}

/**
 * @param {object} fields
 */
function confirmedOffersFromFields(fields) {
  const services = Array.isArray(fields?.services) ? fields.services : [];
  return services.map((entry) => String(entry ?? '').trim()).filter(Boolean);
}

/**
 * @param {string} text
 * @param {string} offer
 */
function offerAppearsInScrape(text, offer) {
  const hay = String(text ?? '').toLowerCase();
  const needle = String(offer ?? '').toLowerCase().trim();
  return needle.length > 0 && hay.includes(needle);
}

/**
 * @param {string[]} offers
 */
function hasRestrictedOffer(offers) {
  for (const offer of offers) {
    for (const pattern of RESTRICTED_OFFER_PATTERNS) {
      if (pattern.test(offer)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * @param {string} phrase
 */
function isOffIntentKeyword(phrase) {
  return OFF_INTENT_KEYWORD_PATTERNS.some((pattern) => pattern.test(phrase));
}

/**
 * @param {string} normalized
 * @param {string[]} markers
 */
function phraseHasWholeWordMarker(normalized, markers) {
  return markers.some((marker) => {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(normalized);
  });
}

/**
 * @param {string} text
 */
function classifyKeywordPhrase(text) {
  const normalized = normalizeKeywordPhraseText(text);
  const call = phraseHasWholeWordMarker(normalized, CALL_KEYWORD_MARKERS);
  const quote = phraseHasWholeWordMarker(normalized, QUOTE_KEYWORD_MARKERS);
  return { normalized, call, quote, overlap: call && quote };
}

/**
 * @param {object[]} keptRows
 */
function lowestLowTopOfPageBidAmongKept(keptRows) {
  let lowest = null;
  for (const row of keptRows) {
    const bid = Number(row?.lowTopOfPageBid);
    if (Number.isFinite(bid) && bid > 0) {
      if (lowest === null || bid < lowest) {
        lowest = bid;
      }
    }
  }
  return lowest;
}

/**
 * @param {object} bc
 * @param {object} fields
 */
function resolvePrimaryAction(bc, fields) {
  const how = String(fields?.howBuyersContact ?? bc.howBuyersContact ?? '').toLowerCase();
  const wantsCall = how.includes('phone') || how.includes('call');
  const country = String(fields?.businessCountry ?? bc.businessCountry ?? '').toUpperCase();
  const phoneRaw =
    (Array.isArray(fields?.contactMethods?.phones) && fields.contactMethods.phones[0]) ||
  bc?.contactMethods?.phones?.[0] ||
    bc?.contactMethods?.phone;
  const normalized = phoneRaw
    ? parseInternationalPhone(String(phoneRaw), country.slice(0, 2) || 'US')?.e164
    : null;
  const callsAllowed = DEFAULT_FORWARDING_COUNTRIES_SET.has(country) && Boolean(normalized);
  if (wantsCall && callsAllowed) {
    return { action: 'calls', flagCallDowngrade: false };
  }
  if (wantsCall) {
    return { action: 'forms', flagCallDowngrade: true };
  }
  return { action: 'forms', flagCallDowngrade: false };
}

function factSourceRef(field) {
  return { type: 'fact_version', field, ...AI_INTELLIGENCE_LAYER_RULE_SOURCE };
}

function scrapeSourceRef(scrapeRunId, field) {
  return { type: 'bound_scrape', scrapeRunId: String(scrapeRunId), field };
}

function lookupSourceRef(lookupKey, field) {
  return { type: 'keyword_lookup', lookupKey, field };
}

function ruleSourceRef(step) {
  return { type: 'rule', step, ...AI_INTELLIGENCE_LAYER_RULE_SOURCE };
}

function ctaSourceRef(entryKey) {
  const entry = MARKETING_AI_PLAN_CTA_CATALOGUE.entries[entryKey];
  return {
    type: 'cta_catalogue',
    catalogueId: MARKETING_AI_PLAN_CTA_CATALOGUE.catalogueId,
    version: MARKETING_AI_PLAN_CTA_CATALOGUE.version,
    entryId: entry?.entryId ?? entryKey,
    field: 'text',
  };
}

/**
 * @param {number | null | undefined} micros
 * @param {string} currency
 */
function microsToDisplay(micros, currency) {
  if (!Number.isFinite(micros)) {
    return null;
  }
  const amount = micros / MICROS_PER_UNIT;
  return `${amount.toFixed(2)} ${currency}`;
}

/**
 * @param {number | null} median
 * @param {string} currency
 */
function recommendationAndLearningFromMedian(
  median,
  currency,
  floorMicros,
  ceilingMicros,
  orderValueCap,
  capacityDailyCapMicros
) {
  if (!Number.isFinite(median) || median <= 0) {
    return {
      recommendationMicros: null,
      learningMinimumMicros: null,
      flags: [],
    };
  }
  let recommendationMicros = Math.round(median * 10 * MICROS_PER_UNIT);
  if (Number.isFinite(orderValueCap)) {
    const capMicros = Math.round((orderValueCap / 30) * MICROS_PER_UNIT);
    if (recommendationMicros > capMicros) {
      recommendationMicros = capMicros;
    }
  }
  if (Number.isFinite(capacityDailyCapMicros) && recommendationMicros > capacityDailyCapMicros) {
    recommendationMicros = capacityDailyCapMicros;
  }
  let flags = [];
  if (recommendationMicros < floorMicros) {
    recommendationMicros = floorMicros;
  }
  if (recommendationMicros > ceilingMicros) {
    recommendationMicros = ceilingMicros;
    flags = ['recommendation_capped_at_ceiling'];
  }
  const learningMinimumMicros = Math.round(median * 30 * MICROS_PER_UNIT) / 30;
  return { recommendationMicros, learningMinimumMicros, flags };
}

/**
 * @param {object[]} copyItems
 */
function assertCopyHasSources(copyItems) {
  for (const row of copyItems) {
    if (!row?.source || typeof row.source !== 'object') {
      throw new LeadCampaignImmutablePlanError('Missing source metadata on copy item.', 'missing_source');
    }
  }
}

/**
 * @param {string} field
 * @param {Array<{ text?: string } | string>} items
 * @param {string} prefix
 */
function catalogCandidateFieldItems(field, items, prefix) {
  const out = [];
  let rank = 0;
  for (const row of items ?? []) {
    const text = typeof row === 'string' ? row : row?.text;
    if (!text) {
      continue;
    }
    out.push({ itemId: `${prefix}-${rank}`, rank, field, text: String(text) });
    rank += 1;
  }
  return out;
}

/**
 * @param {object | null | undefined} slot
 * @param {string} idPrefix
 */
function buildSlotCandidateCatalog(slot, idPrefix) {
  const proofLine =
    slot?.proofLine?.text
      ? [
          {
            itemId: `${idPrefix}-pl-0`,
            rank: 0,
            field: 'proofLine',
            text: String(slot.proofLine.text),
          },
        ]
      : [];
  return {
    headlines: catalogCandidateFieldItems('headlines', slot?.headlines, `${idPrefix}-h`),
    descriptions: catalogCandidateFieldItems('descriptions', slot?.descriptions, `${idPrefix}-d`),
    keywords: catalogCandidateFieldItems('keywords', slot?.keywords, `${idPrefix}-k`),
    proofLine,
  };
}

/**
 * @param {object | null | undefined} recommended
 * @param {object | null | undefined} alternative
 */
function buildMarketingAiPlanCandidateCatalog(recommended, alternative) {
  return {
    recommended: buildSlotCandidateCatalog(recommended, 'rec'),
    alternative: buildSlotCandidateCatalog(alternative, 'alt'),
  };
}

/**
 * @param {object} catalog
 * @param {string[]} removeItemIds
 */
function allowedItemIdsFromCatalog(catalog, fields) {
  const ids = new Set();
  for (const field of fields) {
    const rows = Array.isArray(catalog?.[field]) ? catalog[field] : [];
    for (const row of rows) {
      if (row?.itemId) {
        ids.add(String(row.itemId));
      }
    }
  }
  return ids;
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} planLean
 */
async function loadMarketingAiPlanFreshnessCurrent(businessId, planLean) {
  const accountCtx = await resolveMarketingPlanAccountContext(businessId);
  const bc = await BusinessContext.findOne({ businessId })
    .select('latestFactVersion setupCallBoundScrapeRunId')
    .lean();
  return {
    factVersion: bc?.latestFactVersion ?? planLean.factVersion,
    boundScrapeRunId: bc?.setupCallBoundScrapeRunId ?? planLean.boundScrapeRunId,
    accountCustomerId: accountCtx.ok ? accountCtx.customerId : planLean.accountCustomerId,
    accountCurrencyCode: accountCtx.ok ? accountCtx.accountCurrencyCode : planLean.accountCurrencyCode,
    planTier: accountCtx.ok ? accountCtx.planTier : planLean.planTier,
    combinedCeilingMicros: accountCtx.ok ? accountCtx.combinedCeilingMicros : planLean.combinedCeilingMicros,
  };
}

async function loadBusinessPlanInputs(businessId) {
  return BusinessContext.findOne({ businessId })
    .select(
      '+rawScrapeOutput setupCallBoundScrapeRunId latestFactVersion factVersions keywordLookupCompletions keywordLookupRefusals websiteUrl businessCountry contactMethods howBuyersContact orderValueHint goals',
    )
    .lean();
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} [options]
 */
async function generateImmutableMarketingAiPlan(businessId, options = {}) {
  if (options.keywordLookupFailed) {
    return { ok: false, code: 'keyword_lookup_failed', persisted: false };
  }

  const bc = await loadBusinessPlanInputs(businessId);
  if (!bc) {
    throw new LeadCampaignImmutablePlanError('Business not found.', 'not_found');
  }

  const confirmed = findSetupCallConfirmedFactVersion(bc);
  if (!confirmed) {
    throw new LeadCampaignImmutablePlanError('setup_call_confirmed fact version is required.', 'validation_error');
  }

  const accountCtx = resolveStoredMarketingPlanAccountContext(bc, confirmed.version);
  const factVersion = confirmed.version;
  const boundScrapeRunId = bc.setupCallBoundScrapeRunId;

  const lookupCacheBase = {
    factVersion,
    accountCustomerId: accountCtx.customerId ?? '',
    accountCurrencyCode: accountCtx.accountCurrencyCode ?? '',
    geoTargetResourceName: '',
    languageResourceName: '',
    lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
  };

  let lookupKey = null;
  let lookupRefusalCode = null;
  let lookup = null;

  if (accountCtx.ok) {
    const rows = Array.isArray(bc.keywordLookupCompletions) ? bc.keywordLookupCompletions : [];
    const cachedLookup =
      rows.find(
        (row) =>
          row?.ok === true &&
          row.factVersion === factVersion &&
          String(row.accountCustomerId ?? '') === String(accountCtx.customerId) &&
          String(row.accountCurrencyCode ?? '').toUpperCase() ===
            String(accountCtx.accountCurrencyCode ?? '').toUpperCase(),
      ) ?? findStoredKeywordLookupCompletion(bc.keywordLookupCompletions, lookupCacheBase);
    if (cachedLookup?.ok) {
      lookup = cachedLookup;
      lookupKey = [
        factVersion,
        accountCtx.customerId,
        lookup.geoTargetResourceName,
        lookup.languageResourceName,
      ].join(':');
      lookupCacheBase.geoTargetResourceName = lookup.geoTargetResourceName;
      lookupCacheBase.languageResourceName = lookup.languageResourceName;
    } else {
      const refusal = findStoredKeywordLookupRefusal(bc.keywordLookupRefusals, lookupCacheBase);
      if (refusal?.code) {
        lookupRefusalCode = refusal.code;
      }
    }
  } else if (KEYWORD_LOOKUP_REFUSAL_CODES.includes(accountCtx.code)) {
    lookupRefusalCode = accountCtx.code;
  } else {
    return { ok: false, code: accountCtx.code ?? 'plan_inputs_not_ready', persisted: false };
  }

  const priorPlanId = options.parentPlanId ?? null;
  const rewriteCorrections = options.rewriteCorrections ?? null;

  if (options.exactChildFromParent && priorPlanId) {
    const parent = await MarketingAiPlan.findOne({ _id: priorPlanId, businessId }).lean();
    if (!parent) {
      throw new LeadCampaignImmutablePlanError('Parent plan not found.', 'not_found');
    }
    const exactInputs = buildMarketingAiPlanFrozenInputs({
      factVersion: parent.factVersion,
      boundScrapeRunId: parent.boundScrapeRunId,
      keywordLookupKey: parent.keywordLookupKey,
      lookupRefusalCode: parent.lookupRefusalCode,
      accountCustomerId: parent.accountCustomerId,
      accountCurrencyCode: parent.accountCurrencyCode,
      planTier: parent.planTier,
      combinedCeilingMicros: parent.combinedCeilingMicros,
      pageCheckedAt: parent.pageCheckedAt,
      parentPlanId: priorPlanId,
      rewriteCorrections: { exactReadbackChild: true },
    });
    const exactKey = hashMarketingAiPlanFrozenInputs(exactInputs);
    const existingExact = await MarketingAiPlan.findOne({ businessId, frozenInputKey: exactKey }).lean();
    if (existingExact) {
      return { ok: true, idempotent: true, plan: existingExact };
    }
    const child = await MarketingAiPlan.create({
      businessId,
      status: 'ready',
      frozenInputKey: exactKey,
      frozenInputs: exactInputs,
      factVersion: parent.factVersion,
      boundScrapeRunId: parent.boundScrapeRunId,
      keywordLookupKey: parent.keywordLookupKey,
      lookupRefusalCode: parent.lookupRefusalCode,
      accountCustomerId: parent.accountCustomerId,
      accountCurrencyCode: parent.accountCurrencyCode,
      planTier: parent.planTier,
      combinedCeilingMicros: parent.combinedCeilingMicros,
      pageCheckedAt: parent.pageCheckedAt,
      parentPlanId: priorPlanId,
      rewriteCorrections: { exactReadbackChild: true },
      flags: parent.flags ?? [],
      blockers: [],
      recommended: parent.recommended,
      alternative: parent.alternative,
      strategyTrace: {
        ...(parent.strategyTrace ?? {}),
        exactReadbackChild: true,
        ruleset: AI_INTELLIGENCE_LAYER_RULE_SOURCE,
      },
    });
    return { ok: true, plan: child.toObject(), persisted: true };
  }

  const fields = confirmed.fields ?? {};
  const pages = scrapePagesForBoundRun(bc.rawScrapeOutput, boundScrapeRunId);
  const website = String(fields.websiteUrl ?? bc.websiteUrl ?? '').trim();
  const { action } = resolvePrimaryAction(bc, fields);
  let pageCheckTime = options.pageCheckedAt ?? null;
  const needsPageCheck = action === 'forms' || Boolean(website);
  if (needsPageCheck && !pageCheckTime && pages.length > 0) {
    pageCheckTime = new Date();
  }

  const frozenInputs = buildMarketingAiPlanFrozenInputs({
    factVersion,
    boundScrapeRunId,
    keywordLookupKey: lookupKey,
    lookupRefusalCode,
    accountCustomerId: lookupCacheBase.accountCustomerId,
    accountCurrencyCode: lookupCacheBase.accountCurrencyCode,
    planTier: accountCtx.planTier ?? null,
    combinedCeilingMicros: accountCtx.combinedCeilingMicros ?? null,
    pageCheckedAt: pageCheckTime,
    parentPlanId: priorPlanId,
    rewriteCorrections,
  });
  const frozenInputKey = hashMarketingAiPlanFrozenInputs(frozenInputs);

  const existing = await MarketingAiPlan.findOne({ businessId, frozenInputKey }).lean();
  if (existing) {
    return { ok: true, idempotent: true, plan: existing };
  }

  if (lookupRefusalCode && KEYWORD_LOOKUP_REFUSAL_CODES.includes(lookupRefusalCode)) {
    const refused = await MarketingAiPlan.create({
      businessId,
      status: 'refused',
      frozenInputKey,
      frozenInputs,
      factVersion,
      boundScrapeRunId,
      lookupRefusalCode,
      accountCustomerId: frozenInputs.accountCustomerId,
      accountCurrencyCode: frozenInputs.accountCurrencyCode,
      planTier: frozenInputs.planTier,
      combinedCeilingMicros: frozenInputs.combinedCeilingMicros,
      blockers: [
        {
          code: lookupRefusalCode,
          owner: 'operator',
          message: `Keyword lookup refusal: ${lookupRefusalCode}`,
        },
      ],
      flags: [],
      parentPlanId: priorPlanId,
      rewriteCorrections,
    });
    return { ok: true, plan: refused.toObject(), refusal: true };
  }

  if (!lookup && !priorPlanId && lookupRefusalCode !== 'no_keywords') {
    return { ok: false, code: 'plan_inputs_not_ready', persisted: false };
  }

  const offers = confirmedOffersFromFields(fields);
  const flags = [];
  const blockers = [];

  if (offers.length < 1) {
    blockers.push({ code: 'no_offer', owner: 'operator', message: 'No confirmed offer.' });
  }
  if (hasRestrictedOffer(offers)) {
    blockers.push({ code: 'restricted_category', owner: 'operator', message: 'Restricted category.' });
  }

  const orderValueCap = parsePlainNumberOrderValue(fields.orderValueHint ?? bc.orderValueHint);
  if (orderValueCap === null) {
    blockers.push({
      code: 'order_value_missing',
      owner: 'operator',
      message: 'Order value is missing or not a plain number.',
    });
  }
  if (fields.weeklyCapacityStatus === 'not_sure') {
    // answered; no flag
  } else if (fields.weeklyCapacityStatus !== 'known') {
    flags.push('capacity_missing');
  }
  if (!fields.nextBuyerStep) {
    flags.push('next_step_missing');
  }

  const scrapeText = pages.map((page) => String(page?.text ?? '')).join('\n');

  const { flagCallDowngrade } = resolvePrimaryAction(bc, fields);
  if (flagCallDowngrade) {
    flags.push('call_downgraded_to_form');
  }

  const selectedOffer =
    rewriteCorrections?.offer && typeof rewriteCorrections.offer === 'string'
      ? rewriteCorrections.offer.trim()
      : offers[0] ?? null;

  const place =
    rewriteCorrections?.place && typeof rewriteCorrections.place === 'string'
      ? rewriteCorrections.place.trim()
      : String(lookup?.place ?? fields.serviceAreas?.[0] ?? '').trim();

  if (!place) {
    blockers.push({ code: 'no_place', owner: 'operator', message: 'No place.' });
  }

  if (action === 'forms' && !website) {
    blockers.push({ code: 'form_without_website', owner: 'operator', message: 'Form without website.' });
  }

  let finalUrl = rewriteCorrections?.finalUrl ?? null;
  let proofLine =
    rewriteCorrections?.proofLine && typeof rewriteCorrections.proofLine === 'string'
      ? rewriteCorrections.proofLine.trim()
      : null;

  if (needsPageCheck) {
    if (pages.length < 1) {
      blockers.push({ code: 'page_unreachable', owner: 'operator', message: 'No usable scrape page.' });
    } else {
      const page = pages.find((row) => row?.url) ?? pages[0];
      if (!finalUrl) {
        finalUrl = String(page?.url ?? '').trim();
      }
      if (!proofLine) {
        proofLine = String(page?.text ?? '')
          .split('\n')
          .map((line) => line.trim())
          .find((line) => line.length > 8);
      }
      if (!proofLine) {
        blockers.push({
          code: 'insufficient_descriptions',
          owner: 'operator',
          message: 'Unable to assemble proof line.',
        });
      }
      if (selectedOffer && !offerAppearsInScrape(scrapeText, selectedOffer)) {
        blockers.push({
          code: 'page_missing_offer',
          owner: 'operator',
          message: 'Checked page does not state the offer.',
        });
      }
      if (finalUrl && !/^https:\/\//i.test(finalUrl)) {
        flags.push('page_not_verified');
      }
    }
  } else {
    flags.push('page_not_verified');
  }

  /** @type {Array<{ text: string, source: object, maxCpcMicros?: number, high_bid_above_job_share?: boolean }>} */
  let keywords = [];
  let planNegatives = Array.isArray(lookup?.negatives) ? [...lookup.negatives] : [];
  const jobsNotTaken = Array.isArray(fields.jobsNotTaken) ? fields.jobsNotTaken : [];
  for (const term of jobsNotTaken) {
    const negative = String(term ?? '').trim();
    if (negative && !planNegatives.includes(negative)) {
      planNegatives.push(negative);
    }
  }
  const keptRows = Array.isArray(lookup?.kept) ? lookup.kept : [];
  const keptMonthlySearches =
    Number.isFinite(Number(lookup?.keptMonthlySearches))
      ? Number(lookup.keptMonthlySearches)
      : keptRows.reduce(
          (sum, row) => sum + (Number.isFinite(Number(row?.monthlySearches)) ? Number(row.monthlySearches) : 0),
          0
        );
  const clicksPerBookedJob = parsePlainNumberOrderValue(fields.clicksPerBookedJob);
  const weeklyCapacityPlain = parsePlainNumberOrderValue(fields.weeklyCapacity);
  const grossProfitStatusField = fields.grossProfitStatus;
  const grossProfitStatus =
    grossProfitStatusField === 'known' || grossProfitStatusField === 'not_sure'
      ? grossProfitStatusField
      : 'not_sure';
  let estimatedGrossProfit = null;
  let assumedGrossMargin = null;
  let grossProfitAssumptionLabel = null;
  if (orderValueCap !== null) {
    if (grossProfitStatus === 'known') {
      const knownGrossProfit =
        typeof fields.grossProfitPerJob === 'number'
          ? fields.grossProfitPerJob
          : parsePlainNumberOrderValue(fields.grossProfitPerJob);
      estimatedGrossProfit = knownGrossProfit;
      assumedGrossMargin =
        knownGrossProfit !== null && orderValueCap > 0 ? knownGrossProfit / orderValueCap : knownGrossProfit === 0 ? 0 : null;
    } else {
      estimatedGrossProfit = orderValueCap * 0.5;
      assumedGrossMargin = 0.5;
      grossProfitAssumptionLabel = 'half_of_job_value';
    }
  }
  const targetCostPerJob = orderValueCap !== null ? orderValueCap * 0.2 : null;
  const targetCostPerJobGrossProfitShareApplied = false;
  let campaignMode = null;
  let planMaxCpcMicros = null;
  let learningClickDivisor = null;
  let learningClicksPerDay = null;
  let learningMaxCpcDollars = null;
  let learningDailyBudgetDollars = null;
  if (orderValueCap !== null && targetCostPerJob !== null && keptRows.length >= 3) {
    if (clicksPerBookedJob !== null) {
      campaignMode = 'measured';
      planMaxCpcMicros = Math.round((targetCostPerJob / clicksPerBookedJob) * MICROS_PER_UNIT);
    } else {
      campaignMode = 'learning';
      learningClickDivisor = LEARNING_CLICK_DIVISOR;
      learningClicksPerDay = LEARNING_CLICKS_PER_DAY;
      const lowestLowTopOfPageBid = lowestLowTopOfPageBidAmongKept(keptRows);
      const capFromTargetJob = targetCostPerJob / LEARNING_CLICK_DIVISOR;
      learningMaxCpcDollars =
        lowestLowTopOfPageBid !== null
          ? Math.min(lowestLowTopOfPageBid, capFromTargetJob)
          : capFromTargetJob;
      learningDailyBudgetDollars = Math.min(
        learningMaxCpcDollars * LEARNING_CLICKS_PER_DAY,
        targetCostPerJob,
      );
      planMaxCpcMicros = Math.round(learningMaxCpcDollars * MICROS_PER_UNIT);
    }
  }
  let cityCapacityNote = null;
  if (
    fields.weeklyCapacityStatus === 'known' &&
    weeklyCapacityPlain !== null &&
    keptMonthlySearches < weeklyCapacityPlain * 4
  ) {
    cityCapacityNote =
      'This city cannot fill the weekly capacity you gave; reaching that volume needs a separate lookup in a second city.';
  }
  if (keptRows.length > 0) {
    keywords = keptRows.map((row) => ({
      text: row.text,
      ...(planMaxCpcMicros !== null
        ? { maxCpcMicros: planMaxCpcMicros, bidCapMicros: planMaxCpcMicros }
        : {}),
      source: lookupSourceRef(lookupKey, `kept:${row.text}`),
    }));
    if (keptRows.length < 3) {
      blockers.push({
        code: 'insufficient_measured_keywords',
        owner: 'operator',
        message: 'Fewer than three measured keywords were kept.',
      });
    }
    if (keywords.length < 5) {
      flags.push('few_keywords');
    }
  } else if (lookup?.phrases?.length) {
    blockers.push({
      code: 'insufficient_measured_keywords',
      owner: 'operator',
      message: 'No measured keywords were kept.',
    });
  } else if (lookupRefusalCode === 'no_keywords') {
    blockers.push({
      code: 'no_keywords',
      owner: 'operator',
      message: 'No keyword seed was accepted.',
    });
  } else {
    blockers.push({
      code: 'no_keywords',
      owner: 'operator',
      message: 'Keyword lookup produced no phrases.',
    });
  }

  if (rewriteCorrections?.keywords && Array.isArray(rewriteCorrections.keywords)) {
    keywords = rewriteCorrections.keywords.map((text) => ({
      text: String(text),
      source: factSourceRef('rewrite.keywords'),
    }));
  }

  const headlines = [];
  const descriptions = [];

  if (selectedOffer) {
    headlines.push({ text: `${selectedOffer} in ${place}`.slice(0, 30), source: factSourceRef('services') });
    headlines.push({
      text: `${place} ${selectedOffer}`.slice(0, 30),
      source: ruleSourceRef('step-10-write-ad'),
    });
    if (proofLine) {
      headlines.push({ text: String(proofLine).slice(0, 30), source: scrapeSourceRef(boundScrapeRunId, 'proofLine') });
    }
  }

  const ctaKey =
    action === 'calls'
      ? 'call_now'
      : fields.nextBuyerStep === 'booking'
        ? 'book_today'
        : 'get_a_quote';
  const cta = MARKETING_AI_PLAN_CTA_CATALOGUE.entries[ctaKey];
  if (cta) {
    headlines.push({ text: cta.text.slice(0, 30), source: ctaSourceRef(ctaKey) });
    descriptions.push({ text: cta.text.slice(0, 90), source: ctaSourceRef(ctaKey) });
  }
  if (proofLine) {
    descriptions.push({
      text: String(proofLine).slice(0, 90),
      source: scrapeSourceRef(boundScrapeRunId, 'proofLine'),
    });
  }
  if (selectedOffer) {
    descriptions.push({
      text: `Trusted ${selectedOffer}`.slice(0, 90),
      source: factSourceRef('services'),
    });
  }

  if (rewriteCorrections?.headlines && Array.isArray(rewriteCorrections.headlines)) {
    headlines.splice(0, headlines.length);
    for (const text of rewriteCorrections.headlines) {
      headlines.push({ text: String(text).slice(0, 30), source: factSourceRef('rewrite.headlines') });
    }
  }
  if (rewriteCorrections?.descriptions && Array.isArray(rewriteCorrections.descriptions)) {
    descriptions.splice(0, descriptions.length);
    for (const text of rewriteCorrections.descriptions) {
      descriptions.push({ text: String(text).slice(0, 90), source: factSourceRef('rewrite.descriptions') });
    }
  }

  if (headlines.length < 3) {
    blockers.push({
      code: 'insufficient_headlines',
      owner: 'operator',
      message: 'Fewer than three headlines.',
    });
  }
  if (descriptions.length < 2) {
    blockers.push({
      code: 'insufficient_descriptions',
      owner: 'operator',
      message: 'Fewer than two descriptions.',
    });
  }

  try {
    assertCopyHasSources([...keywords, ...headlines, ...descriptions]);
  } catch (err) {
    blockers.push({
      code: 'insufficient_descriptions',
      owner: 'operator',
      message: err instanceof Error ? err.message : 'Missing sources.',
    });
  }

  const median = selectedOffer ? lookup?.serviceMedians?.[selectedOffer] ?? lookup?.budgetMedian ?? null : null;
  let capacityDailyCapMicros = null;
  if (
    clicksPerBookedJob !== null &&
    weeklyCapacityPlain !== null &&
    fields.weeklyCapacityStatus === 'known' &&
    Number.isFinite(median) &&
    median > 0
  ) {
    capacityDailyCapMicros = Math.round(
      ((weeklyCapacityPlain * clicksPerBookedJob * median) / 7) * MICROS_PER_UNIT
    );
  }

  /** @type {{ recommendationMicros: number | null, learningMinimumMicros: number | null, flags: string[], createdBudgetMicros?: number | null }} */
  let budget = { recommendationMicros: null, learningMinimumMicros: null, flags: [] };
  let bidCapMicros = null;
  let clicksPerDay = null;

  if (campaignMode === 'learning' && planMaxCpcMicros !== null && learningDailyBudgetDollars !== null) {
    const learningBudgetMicros = Math.round(learningDailyBudgetDollars * MICROS_PER_UNIT);
    let createdBudgetMicros = learningBudgetMicros;
    if (createdBudgetMicros < accountCtx.floorMicros) {
      createdBudgetMicros = accountCtx.floorMicros;
    }
    budget = {
      recommendationMicros: learningBudgetMicros,
      learningMinimumMicros: learningBudgetMicros,
      flags: [],
      createdBudgetMicros,
    };
    bidCapMicros = planMaxCpcMicros;
    clicksPerDay =
      learningMaxCpcDollars !== null && learningMaxCpcDollars > 0
        ? learningDailyBudgetDollars / learningMaxCpcDollars
        : null;
  } else if (campaignMode === 'measured' && planMaxCpcMicros !== null && orderValueCap !== null) {
    let recommendationMicros = planMaxCpcMicros * 10;
    const targetJobCapMicros = Math.round(targetCostPerJob * MICROS_PER_UNIT);
    if (recommendationMicros > targetJobCapMicros) {
      recommendationMicros = targetJobCapMicros;
    }
    if (
      Number.isFinite(capacityDailyCapMicros) &&
      capacityDailyCapMicros !== null &&
      recommendationMicros > capacityDailyCapMicros
    ) {
      recommendationMicros = capacityDailyCapMicros;
    }
    let createdBudgetMicros = recommendationMicros;
    if (createdBudgetMicros < accountCtx.floorMicros) {
      createdBudgetMicros = accountCtx.floorMicros;
    }
    budget = {
      recommendationMicros,
      learningMinimumMicros: accountCtx.floorMicros,
      flags: [],
      createdBudgetMicros,
    };
    bidCapMicros = planMaxCpcMicros;
    clicksPerDay = recommendationMicros / planMaxCpcMicros;
  }

  flags.push(...budget.flags);

  const recommendedSlot = {
    slot: 'recommended',
    action,
    offer: selectedOffer,
    place,
    finalUrl,
    proofLine:
      proofLine && boundScrapeRunId
        ? { text: String(proofLine), source: scrapeSourceRef(boundScrapeRunId, 'proofLine') }
        : null,
    keywords,
    headlines,
    descriptions,
    negatives: planNegatives,
    geoTargetResourceName: lookup?.geoTargetResourceName ?? null,
    languageResourceName: lookup?.languageResourceName ?? null,
    createdBudgetMicros: budget.createdBudgetMicros ?? accountCtx.floorMicros,
    recommendationMicros: budget.recommendationMicros,
    recommendationDisplayAmount: microsToDisplay(budget.recommendationMicros, accountCtx.accountCurrencyCode),
    learningMinimumMicros: budget.learningMinimumMicros,
    learningMinimumDisplayAmount: microsToDisplay(
      budget.learningMinimumMicros,
      accountCtx.accountCurrencyCode,
    ),
    bidCapMicros,
    maxCpcMicros: planMaxCpcMicros,
    campaignMode,
    jobValue: orderValueCap,
    grossProfitStatus,
    grossProfitAssumptionLabel,
    assumedGrossMargin,
    estimatedGrossProfit,
    targetCostPerJob,
    targetCostPerJobGrossProfitShareApplied,
    clicksPerDay,
    keptMonthlySearches: keptMonthlySearches > 0 ? keptMonthlySearches : null,
    weeklyCapacity: weeklyCapacityPlain,
    cityCapacityNote,
    clicksPerBookedJob,
    learningClickDivisor,
    learningClicksPerDay,
  };

  let alternative = null;
  const secondOffer = offers.find((offer) => offer !== selectedOffer);
  if (secondOffer && blockers.length === 0) {
    const altLearningMinimum =
      campaignMode === 'learning'
        ? budget.learningMinimumMicros
        : budget.learningMinimumMicros;
    if (
      Number.isFinite(altLearningMinimum) &&
      altLearningMinimum + (budget.learningMinimumMicros ?? 0) > accountCtx.combinedCeilingMicros
    ) {
      flags.push('alternative_budget_exceeds_ceiling');
    } else {
      const callPhrases = new Set();
      const quotePhrases = new Set();
      for (const row of keywords) {
        const cls = classifyKeywordPhrase(row.text);
        if (cls.call) callPhrases.add(cls.normalized);
        if (cls.quote) quotePhrases.add(cls.normalized);
      }
      const overlap = [...callPhrases].some((phrase) => quotePhrases.has(phrase));
      if (overlap) {
        flags.push('alternative_keyword_overlap');
      } else {
        alternative = {
          ...recommendedSlot,
          slot: 'alternative',
          offer: secondOffer,
          createdBudgetMicros: Math.min(
            accountCtx.floorMicros,
            accountCtx.combinedCeilingMicros - accountCtx.floorMicros,
          ),
        };
      }
    }
  }

  const status = blockers.length > 0 ? 'refused' : 'ready';
  const persisted = await MarketingAiPlan.create({
    businessId,
    status,
    frozenInputKey,
    frozenInputs,
    factVersion,
    boundScrapeRunId,
    keywordLookupKey: lookupKey,
    accountCustomerId: accountCtx.customerId,
    accountCurrencyCode: accountCtx.accountCurrencyCode,
    planTier: accountCtx.planTier,
    combinedCeilingMicros: accountCtx.combinedCeilingMicros,
    pageCheckedAt: pageCheckTime,
    parentPlanId: priorPlanId,
    rewriteCorrections,
    flags: [...new Set(flags)],
    blockers,
    recommended: recommendedSlot,
    alternative,
    strategyTrace: {
      ruleset: AI_INTELLIGENCE_LAYER_RULE_SOURCE,
      stepsCompleted: 11,
      candidates: buildMarketingAiPlanCandidateCatalog(recommendedSlot, alternative),
    },
  });

  return { ok: true, plan: persisted.toObject(), persisted: true };
}

/**
 * @param {object} plan
 * @param {object} current
 */
function marketingPlanStalenessReasons(plan, current) {
  return marketingAiPlanFreshnessReasons(plan, current, {
    pageCheckStaleDays: MARKETING_AI_PLAN_PAGE_CHECK_STALE_DAYS,
  });
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 */
async function ensureMarketingAiPlanFreshForRead(businessId, planId) {
  const plan = await MarketingAiPlan.findOne({ _id: planId, businessId });
  if (!plan) {
    throw new LeadCampaignImmutablePlanError('Plan not found.', 'not_found');
  }
  if (plan.status === 'stale') {
    return { stopped: true, plan: plan.toObject() };
  }

  const accountCtx = await resolveMarketingPlanAccountContext(businessId);
  const bc = await BusinessContext.findOne({ businessId })
    .select('latestFactVersion setupCallBoundScrapeRunId')
    .lean();

  const reasons = marketingPlanStalenessReasons(plan.toObject(), {
    factVersion: bc?.latestFactVersion ?? plan.factVersion,
    boundScrapeRunId: bc?.setupCallBoundScrapeRunId,
    accountCustomerId: accountCtx.ok ? accountCtx.customerId : plan.accountCustomerId,
    accountCurrencyCode: accountCtx.ok ? accountCtx.accountCurrencyCode : plan.accountCurrencyCode,
    planTier: accountCtx.ok ? accountCtx.planTier : plan.planTier,
    combinedCeilingMicros: accountCtx.ok ? accountCtx.combinedCeilingMicros : plan.combinedCeilingMicros,
  });

  if (reasons.length < 1) {
    return { stopped: false, plan: plan.toObject() };
  }

  plan.status = 'stale';
  plan.staleReasons = reasons;
  plan.staleComparedAt = new Date();
  await plan.save();
  return { stopped: true, plan: plan.toObject() };
}

/**
 * @param {object} corrections
 * @param {string} reason
 */
function validateSendBackRewriteScope(corrections, reason) {
  const allowed = MARKETING_AI_PLAN_SEND_BACK_SCOPES[reason];
  if (!allowed) {
    return { ok: false, code: 'send_back_scope_violation' };
  }
  const keys = Object.keys(corrections ?? {});
  for (const key of keys) {
    const normalized =
      key === 'finalUrl' ? 'finalUrl' : key === 'proofLine' ? 'proofLine' : key;
    if (!allowed.includes(normalized)) {
      return { ok: false, code: 'send_back_scope_violation' };
    }
  }
  return { ok: true };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} parentPlanId
 * @param {string} reason
 * @param {object} corrections
 */
async function rewriteMarketingAiPlanFromSendBack(businessId, parentPlanId, reason, corrections) {
  const parent = await MarketingAiPlan.findOne({ _id: parentPlanId, businessId });
  if (!parent || parent.status !== 'sent_back') {
    throw new LeadCampaignImmutablePlanError('Parent plan must be in sent_back.', 'invalid_parent_status');
  }

  if (reason === 'readback_mismatch') {
    return generateImmutableMarketingAiPlan(businessId, {
      parentPlanId,
      exactChildFromParent: true,
      pageCheckedAt: parent.pageCheckedAt,
    });
  }

  const scope = validateSendBackRewriteScope(corrections, reason);
  if (!scope.ok) {
    return { ok: false, code: scope.code, persisted: false };
  }

  const priorPlace = String(parent.recommended?.place ?? '').trim();
  const nextPlace =
    corrections?.place && typeof corrections.place === 'string' ? corrections.place.trim() : null;
  if (nextPlace && priorPlace && nextPlace !== priorPlace) {
    return { ok: false, code: 'send_back_scope_violation', persisted: false };
  }

  return generateImmutableMarketingAiPlan(businessId, {
    parentPlanId,
    rewriteCorrections: corrections,
    pageCheckedAt: parent.pageCheckedAt,
  });
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function latestMarketingAiPlanForBusiness(businessId) {
  return MarketingAiPlan.findOne({ businessId }).sort({ createdAt: -1 }).lean();
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function newestReviewableMarketingAiPlan(businessId) {
  return MarketingAiPlan.findOne({
    businessId,
    status: { $in: [...MARKETING_AI_PLAN_REVIEWABLE_STATUS] },
  })
    .sort({ createdAt: -1 })
    .lean();
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {number} factVersion
 */
async function newestMarketingAiPlanForFactVersion(businessId, factVersion) {
  return MarketingAiPlan.findOne({ businessId, factVersion }).sort({ createdAt: -1 }).lean();
}

/**
 * @param {object} plan
 */
function serializeMarketingAiPlanForReviewer(plan) {
  if (!plan) {
    return null;
  }
  return {
    planId: String(plan._id),
    status: plan.status,
    factVersion: plan.factVersion,
    flags: plan.flags ?? [],
    blockers: plan.blockers ?? [],
    sendBackReason: plan.sendBackReason ?? null,
    recommended: plan.recommended ?? null,
    alternative: plan.alternative ?? null,
    strategyTrace: plan.strategyTrace ?? null,
    readBackBySlot: plan.readBackBySlot ?? null,
    staleReasons: plan.staleReasons ?? [],
    pageCheckedAt: plan.pageCheckedAt ?? null,
    boundScrapeRunId: plan.boundScrapeRunId ?? null,
    accountCustomerId: plan.accountCustomerId ?? null,
    accountCurrencyCode: plan.accountCurrencyCode ?? null,
    sendBackScopeViolationAt: plan.sendBackScopeViolationAt ?? null,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

/**
 * @param {string} planStatus
 * @param {string} reason
 */
function assertMarketingAiPlanSendBackReasonAllowed(planStatus, reason) {
  if (planStatus === 'ready') {
    if (!MARKETING_AI_PLAN_READY_SEND_BACK_REASONS.includes(reason)) {
      return { ok: false, code: 'validation_error', message: 'Invalid send-back reason for ready plan.' };
    }
    return { ok: true };
  }
  if (planStatus === 'internal_review') {
    if (!MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS.includes(reason)) {
      return { ok: false, code: 'validation_error', message: 'Invalid send-back reason for internal review.' };
    }
    return { ok: true };
  }
  return { ok: false, code: 'invalid_review_state', message: 'Plan is not reviewable.' };
}

/**
 * @param {object} plan
 * @param {string} reason
 * @param {unknown} rawRemoveItemIds
 */
function validateMarketingAiPlanReviewerRemoveItemIds(plan, reason, rawRemoveItemIds) {
  const fields = MARKETING_AI_PLAN_SEND_BACK_ITEM_FIELDS[reason];
  if (!fields) {
    if (Array.isArray(rawRemoveItemIds) && rawRemoveItemIds.length > 0) {
      return {
        ok: false,
        code: 'validation_error',
        message: 'Item ids are not allowed for this reason.',
      };
    }
    return { ok: true, removeItemIds: [] };
  }

  if (!Array.isArray(rawRemoveItemIds) || rawRemoveItemIds.length < 1) {
    return { ok: false, code: 'validation_error', message: 'At least one item id is required.' };
  }

  const removeItemIds = rawRemoveItemIds.map((id) => String(id).trim()).filter(Boolean);
  const unique = new Set(removeItemIds);
  if (unique.size !== removeItemIds.length) {
    return { ok: false, code: 'validation_error', message: 'Duplicate item ids are not allowed.' };
  }

  if (reason === 'proof_line_weak' && removeItemIds.length !== 1) {
    return { ok: false, code: 'validation_error', message: 'Exactly one proof-line item id is required.' };
  }

  const catalog = plan.strategyTrace?.candidates?.recommended ?? {};
  const allowed = allowedItemIdsFromCatalog(catalog, fields);
  for (const id of removeItemIds) {
    if (!allowed.has(id)) {
      return { ok: false, code: 'validation_error', message: 'Item id is not eligible for this reason.' };
    }
  }

  return { ok: true, removeItemIds };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {string} reason
 */
async function persistMarketingAiPlanOperatorOutcome(businessId, planId, reason, code) {
  const key = `${String(planId)}:${reason}`;
  const bc = await BusinessContext.findOne({ businessId }).select('marketingPlanOperatorOutcomes').lean();
  const existing = bc?.marketingPlanOperatorOutcomes?.[key];
  if (existing) {
    return existing;
  }
  const record = {
    planId: String(planId),
    reason,
    code,
    recordedAt: new Date().toISOString(),
  };
  await BusinessContext.updateOne(
    { businessId },
    {
      $set: { [`marketingPlanOperatorOutcomes.${key}`]: record },
    },
  );
  return record;
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} sentBackPlan — lean or document with _id, sendBackReason, rewriteCorrections
 */
async function runWritePlanAfterMarketingAiSendBack(businessId, sentBackPlan) {
  const reason = sentBackPlan.sendBackReason;
  const parentId = sentBackPlan._id;

  if (reason === 'place_not_clear') {
    await persistMarketingAiPlanOperatorOutcome(businessId, parentId, reason, 'reconfirmation_required');
    return { ok: true, code: 'reconfirmation_required', persisted: false };
  }

  const result = await rewriteMarketingAiPlanFromSendBack(
    businessId,
    parentId,
    reason,
    sentBackPlan.rewriteCorrections ?? {},
  );

  if (!result.ok && result.code === 'send_back_scope_violation') {
    await MarketingAiPlan.updateOne(
      { _id: parentId, businessId },
      { $set: { sendBackScopeViolationAt: new Date() } },
    );
  }

  return result;
}

/**
 * Reload plan, validate freshness and newest-for-fact-version before review actions.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 */
async function reloadMarketingAiPlanForReviewAction(businessId, planId) {
  const plan = await MarketingAiPlan.findOne({ _id: planId, businessId });
  if (!plan) {
    throw new LeadCampaignImmutablePlanError('Plan not found.', 'not_found');
  }

  const freshest = await newestMarketingAiPlanForFactVersion(businessId, plan.factVersion);
  if (freshest && String(freshest._id) !== String(plan._id)) {
    return {
      outcome: 'not_current',
      plan: plan.toObject(),
      currentPlanId: String(freshest._id),
    };
  }

  if (plan.status === 'stale') {
    return { outcome: 'stale', plan: plan.toObject() };
  }

  const currentTuple = await loadMarketingAiPlanFreshnessCurrent(businessId, plan.toObject());
  const reasons = marketingPlanStalenessReasons(plan.toObject(), currentTuple);
  if (reasons.length > 0) {
    plan.status = 'stale';
    plan.staleReasons = reasons;
    plan.staleComparedAt = new Date();
    await plan.save();
    return { outcome: 'stale', plan: plan.toObject() };
  }

  return { outcome: 'fresh', plan: plan.toObject() };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function getMarketingAiPlanReviewView(businessId) {
  const plan = await newestReviewableMarketingAiPlan(businessId);
  if (!plan) {
    return {
      plan: null,
      readySendBackReasons: [...MARKETING_AI_PLAN_READY_SEND_BACK_REASONS],
      internalReviewSendBackReasons: [...MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS],
    };
  }

  const fresh = await reloadMarketingAiPlanForReviewAction(businessId, plan._id);
  if (fresh.outcome === 'stale') {
    return {
      plan: serializeMarketingAiPlanForReviewer(fresh.plan),
      stale: true,
      readySendBackReasons: [...MARKETING_AI_PLAN_READY_SEND_BACK_REASONS],
      internalReviewSendBackReasons: [...MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS],
    };
  }
  if (fresh.outcome === 'not_current') {
    const current = await MarketingAiPlan.findById(fresh.currentPlanId).lean();
    return {
      plan: serializeMarketingAiPlanForReviewer(current),
      notCurrent: true,
      readySendBackReasons: [...MARKETING_AI_PLAN_READY_SEND_BACK_REASONS],
      internalReviewSendBackReasons: [...MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS],
    };
  }

  const bc = await BusinessContext.findOne({ businessId })
    .select('marketingPlanOperatorOutcomes')
    .lean();

  return {
    plan: serializeMarketingAiPlanForReviewer(fresh.plan),
    operatorOutcomes: bc?.marketingPlanOperatorOutcomes ?? {},
    readySendBackReasons: [...MARKETING_AI_PLAN_READY_SEND_BACK_REASONS],
    internalReviewSendBackReasons: [...MARKETING_AI_PLAN_INTERNAL_REVIEW_SEND_BACK_REASONS],
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 */
async function acceptMarketingAiPlanReview(businessId, planId) {
  const reloaded = await reloadMarketingAiPlanForReviewAction(businessId, planId);
  if (reloaded.outcome === 'stale') {
    return { outcome: 'stale', plan: serializeMarketingAiPlanForReviewer(reloaded.plan) };
  }
  if (reloaded.outcome === 'not_current') {
    return { outcome: 'not_current', plan: serializeMarketingAiPlanForReviewer(reloaded.plan) };
  }

  const plan = reloaded.plan;
  if (plan.status === 'accepted') {
    const buildView = await getMarketingAiPlanBuildView(businessId, planId);
    return {
      outcome: 'accepted',
      plan: serializeMarketingAiPlanForReviewer(plan),
      idempotent: true,
      build: buildView.build,
    };
  }
  if (plan.status !== 'ready') {
    return { outcome: plan.status, plan: serializeMarketingAiPlanForReviewer(plan) };
  }

  const updated = await MarketingAiPlan.findOneAndUpdate(
    { _id: planId, businessId, status: 'ready' },
    { $set: { status: 'accepted', acceptedAt: new Date() } },
    { new: true },
  );
  if (!updated) {
    const current = await MarketingAiPlan.findOne({ _id: planId, businessId }).lean();
    if (current?.status === 'accepted') {
      return {
        outcome: 'accepted',
        plan: serializeMarketingAiPlanForReviewer(current),
        idempotent: true,
      };
    }
    return { outcome: current?.status ?? 'not_found', plan: serializeMarketingAiPlanForReviewer(current) };
  }
  const buildResult = await buildAcceptedMarketingAiPlan(planId, businessId);
  return {
    outcome: 'accepted',
    plan: serializeMarketingAiPlanForReviewer(updated.toObject()),
    idempotent: false,
    build: buildResult,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {string} reason
 * @param {string[]} removeItemIds
 */
async function sendBackMarketingAiPlanReview(businessId, planId, reason, removeItemIds = []) {
  const trimmedReason = String(reason ?? '').trim();
  if (!trimmedReason) {
    throw new LeadCampaignImmutablePlanError('Send-back reason is required.', 'validation_error');
  }

  const reloaded = await reloadMarketingAiPlanForReviewAction(businessId, planId);
  if (reloaded.outcome === 'stale') {
    return { outcome: 'stale', plan: serializeMarketingAiPlanForReviewer(reloaded.plan) };
  }
  if (reloaded.outcome === 'not_current') {
    return { outcome: 'not_current', plan: serializeMarketingAiPlanForReviewer(reloaded.plan) };
  }

  const plan = reloaded.plan;
  if (plan.status === 'sent_back') {
    return { outcome: 'sent_back', plan: serializeMarketingAiPlanForReviewer(plan), idempotent: true };
  }
  if (plan.sendBackScopeViolationAt) {
    return { outcome: 'send_back_scope_violation', plan: serializeMarketingAiPlanForReviewer(plan) };
  }

  const reasonCheck = assertMarketingAiPlanSendBackReasonAllowed(plan.status, trimmedReason);
  if (!reasonCheck.ok) {
    throw new LeadCampaignImmutablePlanError(reasonCheck.message, reasonCheck.code);
  }

  const itemCheck = validateMarketingAiPlanReviewerRemoveItemIds(plan, trimmedReason, removeItemIds);
  if (!itemCheck.ok) {
    throw new LeadCampaignImmutablePlanError(itemCheck.message, itemCheck.code);
  }

  const reviewerInputs = { reason: trimmedReason, removeItemIds: itemCheck.removeItemIds };
  const rewriteCorrections =
    itemCheck.removeItemIds.length > 0 ? { removedItemIds: itemCheck.removeItemIds } : null;

  const updated = await MarketingAiPlan.findOneAndUpdate(
    {
      _id: planId,
      businessId,
      status: { $in: ['ready', 'internal_review'] },
      sendBackScopeViolationAt: { $exists: false },
    },
    {
      $set: {
        status: 'sent_back',
        sendBackReason: trimmedReason,
        sendBackAt: new Date(),
        reviewerInputs,
        rewriteCorrections,
      },
    },
    { new: true },
  );

  if (!updated) {
    const current = await MarketingAiPlan.findOne({ _id: planId, businessId }).lean();
    if (current?.status === 'sent_back') {
      return {
        outcome: 'sent_back',
        plan: serializeMarketingAiPlanForReviewer(current),
        idempotent: true,
      };
    }
    return { outcome: current?.status ?? 'not_found', plan: serializeMarketingAiPlanForReviewer(current) };
  }

  await runWritePlanAfterMarketingAiSendBack(businessId, updated.toObject());

  return {
    outcome: 'sent_back',
    plan: serializeMarketingAiPlanForReviewer(updated.toObject()),
    idempotent: false,
  };
}

module.exports = {
  LeadCampaignRegenerationError,
  regenerateCampaignSlotAd,
  LeadCampaignImmutablePlanError,
  generateImmutableMarketingAiPlan,
  ensureMarketingAiPlanFreshForRead,
  rewriteMarketingAiPlanFromSendBack,
  latestMarketingAiPlanForBusiness,
  marketingPlanStalenessReasons,
  validateSendBackRewriteScope,
  getMarketingAiPlanReviewView,
  acceptMarketingAiPlanReview,
  sendBackMarketingAiPlanReview,
  reloadMarketingAiPlanForReviewAction,
  runWritePlanAfterMarketingAiSendBack,
  serializeMarketingAiPlanForReviewer,
  buildMarketingAiPlanCandidateCatalog,
  getMarketingAiPlanBuildView,
  getMarketingAiPlanStartGate,
  retryMarketingAiPlanBuild,
};
