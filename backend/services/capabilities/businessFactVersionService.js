'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');

const BusinessContext = mongoose.model('BusinessContext');

/**
 * @typedef {'customer_intake' | 'customer_fact_confirm' | 'operator_fact_check' | 'setup_call_confirmed'} FactVersionSource
 */

/**
 * Build a snapshot of fact fields stored on each version entry.
 *
 * @param {object} fields
 */
function buildFactFieldsSnapshot(fields) {
  const snapshot = {
    businessName: fields.businessName ?? null,
    websiteUrl: fields.websiteUrl ?? null,
    services: Array.isArray(fields.services) ? fields.services : [],
    serviceAreas: Array.isArray(fields.serviceAreas) ? fields.serviceAreas : [],
    whoBuysToday: fields.whoBuysToday ?? null,
    orderValueHint: fields.orderValueHint ?? null,
    howBuyersContact: fields.howBuyersContact ?? null,
    contactMethods: fields.contactMethods ?? null,
    intakeFieldSources: fields.intakeFieldSources ?? null,
    businessCountry: fields.businessCountry ?? null,
  };
  if ('weeklyCapacity' in fields) {
    snapshot.weeklyCapacity = fields.weeklyCapacity ?? null;
  }
  if ('weeklyCapacityStatus' in fields) {
    snapshot.weeklyCapacityStatus = fields.weeklyCapacityStatus ?? null;
  }
  if ('nextBuyerStep' in fields) {
    snapshot.nextBuyerStep = fields.nextBuyerStep ?? null;
  }
  if ('businessHours' in fields) {
    snapshot.businessHours =
      typeof fields.businessHours === 'string' ? fields.businessHours : '';
  }
  return snapshot;
}

/**
 * Atomically append a fact version, bump latestFactVersion, and apply live field updates.
 *
 * @param {object} filter — Mongo filter (e.g. { businessId, userId })
 * @param {FactVersionSource} source
 * @param {object} liveSet — top-level BusinessContext fields to set
 * @param {object} fieldsSnapshot — version entry fields (plain object)
 * @param {object} [extraSet] — additional top-level fields (timestamps, flags)
 */
async function appendBusinessFactVersion(filter, source, liveSet, fieldsSnapshot, extraSet = {}) {
  const now = new Date();
  const entry = {
    savedAt: now,
    source,
    fields: buildFactFieldsSnapshot(fieldsSnapshot),
  };

  const liveSetStage = { ...liveSet, ...extraSet };
  liveSetStage.factVersions = {
    $concatArrays: [
      { $ifNull: ['$factVersions', []] },
      [
        {
          version: '$latestFactVersion',
          savedAt: now,
          source,
          fields: entry.fields,
        },
      ],
    ],
  };

  const doc = await BusinessContext.findOneAndUpdate(
    filter,
    [
      {
        $set: {
          latestFactVersion: { $add: [{ $ifNull: ['$latestFactVersion', 0] }, 1] },
        },
      },
      { $set: liveSetStage },
    ],
    { new: true, updatePipeline: true }
  );

  return doc;
}

/**
 * @param {import('mongoose').Document} doc
 */
function snapshotFromBusinessContextDoc(doc) {
  return buildFactFieldsSnapshot({
    businessName: doc.businessName,
    websiteUrl: doc.websiteUrl,
    services: doc.services,
    serviceAreas: doc.serviceAreas,
    whoBuysToday: doc.whoBuysToday,
    orderValueHint: doc.orderValueHint,
    howBuyersContact: doc.howBuyersContact,
    contactMethods: doc.contactMethods,
    intakeFieldSources: doc.intakeFieldSources,
    businessCountry: doc.businessCountry,
  });
}

const KEYWORD_LOOKUP_SEED_MAX_WORDS = 10;
const KEYWORD_LOOKUP_SEED_MAX_CHARS = 80;

/**
 * @param {string} text
 * @returns {string[]}
 */
function splitSeedWords(text) {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Longest space-delimited prefix within word and character limits.
 *
 * @param {string[]} words
 */
function longestSeedPrefix(words) {
  const kept = [];
  for (const word of words) {
    if (kept.length >= KEYWORD_LOOKUP_SEED_MAX_WORDS) {
      break;
    }
    const next = kept.length === 0 ? word : `${kept.join(' ')} ${word}`;
    if (next.length > KEYWORD_LOOKUP_SEED_MAX_CHARS) {
      break;
    }
    kept.push(word);
  }
  return kept.join(' ');
}

/**
 * @param {string} trimmedService
 */
function trimmedServiceFillsKeywordSeedLimits(trimmedService) {
  const words = splitSeedWords(trimmedService);
  if (words.length === 0) {
    return false;
  }
  return words.length >= KEYWORD_LOOKUP_SEED_MAX_WORDS || words.join(' ').length >= KEYWORD_LOOKUP_SEED_MAX_CHARS;
}

/**
 * @param {string} trimmedService
 * @param {string} place
 */
function buildKeywordLookupSentSeed(trimmedService, place) {
  const serviceWords = splitSeedWords(trimmedService);
  if (serviceWords.length === 0) {
    return '';
  }
  if (serviceWords[0].length > KEYWORD_LOOKUP_SEED_MAX_CHARS) {
    return '';
  }
  const sourceWords = trimmedServiceFillsKeywordSeedLimits(trimmedService)
    ? serviceWords
    : [...serviceWords, place];
  return longestSeedPrefix(sourceWords);
}

/**
 * @param {unknown} serviceAreas
 * @returns {string | null}
 */
function firstNonEmptyServiceArea(serviceAreas) {
  if (!Array.isArray(serviceAreas)) {
    return null;
  }
  for (const entry of serviceAreas) {
    const trimmed = String(entry ?? '').trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return null;
}

/**
 * @param {object | null | undefined} snapshot — frozen setup-call confirmation read
 */
function readSetupCallConfirmationSnapshot(snapshot) {
  const root = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const fields =
    root.fields && typeof root.fields === 'object' && !Array.isArray(root.fields) ? root.fields : root;
  const services = Array.isArray(fields.services) ? fields.services : [];
  const serviceAreas = Array.isArray(fields.serviceAreas) ? fields.serviceAreas : [];
  const languageRaw =
    typeof root.language === 'string'
      ? root.language
      : typeof fields.language === 'string'
        ? fields.language
        : '';
  const language = languageRaw.trim() || 'English';
  const version = root.version;
  const factVersion = typeof version === 'number' && Number.isFinite(version) ? version : null;
  return { services, serviceAreas, language, factVersion };
}

/**
 * Derive Keyword Planner lookup seeds from one read of the frozen setup-call confirmation snapshot.
 * Does not persist, call external APIs, or change ads readiness.
 *
 * @param {object | null | undefined} snapshot
 * @returns {{
 *   ok: true,
 *   place: string,
 *   language: string,
 *   factVersion: number | null,
 *   services: Array<{ service: string, seed: string }>,
 * } | { ok: false }}
 */
function deriveKeywordLookupSeedsFromSetupCallConfirmationSnapshot(snapshot) {
  const { services, serviceAreas, language, factVersion } = readSetupCallConfirmationSnapshot(snapshot);
  const place = firstNonEmptyServiceArea(serviceAreas);
  if (!place) {
    return { ok: false };
  }

  /** @type {Array<{ service: string, seed: string }>} */
  const kept = [];
  for (const entry of services) {
    const service = String(entry ?? '').trim();
    if (!service) {
      continue;
    }
    const seed = buildKeywordLookupSentSeed(service, place);
    if (!seed) {
      continue;
    }
    kept.push({ service, seed });
  }

  if (kept.length === 0) {
    return { ok: false };
  }

  return {
    ok: true,
    place,
    language,
    factVersion,
    services: kept,
  };
}

/**
 * @param {object | null | undefined} doc
 */
function findSetupCallConfirmedFactVersion(doc) {
  const versions = Array.isArray(doc?.factVersions) ? doc.factVersions : [];
  return versions.find((row) => row && row.source === 'setup_call_confirmed') ?? null;
}

/**
 * @param {object | null | undefined} rawScrapeOutput
 * @param {import('mongoose').Types.ObjectId | string | null | undefined} scrapeRunId
 */
function scrapePagesForBoundRun(rawScrapeOutput, scrapeRunId) {
  if (!scrapeRunId) {
    return [];
  }
  const runs =
    rawScrapeOutput && Array.isArray(rawScrapeOutput.runs) ? rawScrapeOutput.runs : [];
  const sid = String(scrapeRunId);
  let pages = [];
  for (const row of runs) {
    if (!row || typeof row !== 'object') continue;
    if (row.scrapeRunId && String(row.scrapeRunId) !== sid) continue;
    const nextPages = Array.isArray(row.pages) ? row.pages : [];
    if (nextPages.length > 0) {
      pages = nextPages;
    }
  }
  return pages;
}

/**
 * Canonical tuple used as the immutable plan idempotency key.
 *
 * @param {object} tuple
 */
function hashMarketingAiPlanFrozenInputs(tuple) {
  const normalized = JSON.stringify(tuple, (_key, value) => {
    if (value instanceof mongoose.Types.ObjectId) {
      return value.toString();
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    return value;
  });
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * @param {object} params
 */
function buildMarketingAiPlanFrozenInputs(params) {
  const {
    factVersion,
    boundScrapeRunId,
    keywordLookupKey,
    lookupRefusalCode,
    accountCustomerId,
    accountCurrencyCode,
    planTier,
    combinedCeilingMicros,
    pageCheckedAt,
    parentPlanId,
    rewriteCorrections,
  } = params;

  return {
    factVersionId: factVersion,
    boundScrapeId: boundScrapeRunId ? String(boundScrapeRunId) : null,
    keywordLookupKey: keywordLookupKey ?? null,
    lookupRefusalCode: lookupRefusalCode ?? null,
    accountCustomerId: accountCustomerId ?? null,
    accountCurrencyCode: accountCurrencyCode ?? null,
    planTier: planTier ?? null,
    combinedCeilingMicros: combinedCeilingMicros ?? null,
    pageCheckedAt: pageCheckedAt ? new Date(pageCheckedAt).toISOString() : null,
    parentPlanId: parentPlanId ? String(parentPlanId) : null,
    rewriteCorrections: rewriteCorrections ?? null,
  };
}

/**
 * Canonical freshness tuple stored on each marketing AI plan at write time.
 *
 * @param {object} params
 */
function marketingAiPlanFreshnessSnapshotFromPlan(params) {
  return {
    factVersion: params.factVersion ?? null,
    boundScrapeRunId: params.boundScrapeRunId ? String(params.boundScrapeRunId) : null,
    accountCustomerId: params.accountCustomerId ?? null,
    accountCurrencyCode: params.accountCurrencyCode ?? null,
    planTier: params.planTier ?? null,
    combinedCeilingMicros: params.combinedCeilingMicros ?? null,
    pageCheckedAt: params.pageCheckedAt ? new Date(params.pageCheckedAt).toISOString() : null,
  };
}

/**
 * @param {object} plan — marketing AI plan document or plain object
 * @param {object} current — live tuple from {@link marketingAiPlanFreshnessSnapshotFromPlan}
 * @param {object} [options]
 * @param {number} [options.pageCheckStaleDays]
 */
function marketingAiPlanFreshnessReasons(plan, current, options = {}) {
  const staleDays =
    Number.isFinite(options.pageCheckStaleDays) && options.pageCheckStaleDays > 0
      ? options.pageCheckStaleDays
      : 14;
  const reasons = [];
  if (Number(plan.factVersion) !== Number(current.factVersion)) {
    reasons.push('fact_version_changed');
  }
  if (String(plan.boundScrapeRunId ?? '') !== String(current.boundScrapeRunId ?? '')) {
    reasons.push('bound_scrape_changed');
  }
  if (String(plan.accountCustomerId ?? '') !== String(current.accountCustomerId ?? '')) {
    reasons.push('account_customer_changed');
  }
  if (String(plan.accountCurrencyCode ?? '') !== String(current.accountCurrencyCode ?? '')) {
    reasons.push('account_currency_changed');
  }
  if (plan.pageCheckedAt) {
    const ageMs = Date.now() - new Date(plan.pageCheckedAt).getTime();
    if (ageMs > staleDays * 24 * 60 * 60 * 1000) {
      reasons.push('page_check_expired');
    }
  }
  return reasons;
}

const SUPPORTED_INTELLIGENCE_TEST_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD']);
const INTELLIGENCE_TEST_STALE_MS = 15 * 60 * 1000;
const INTELLIGENCE_TEST_SCRAPE_POLL_MS = 5000;
const INTELLIGENCE_TEST_SCRAPE_TIMEOUT_MS = 10 * 60 * 1000;

const INTELLIGENCE_TEST_STEP_NAMES = Object.freeze([
  'create_test_business',
  'bind_ads_connection_context',
  'operator_fact_check',
  'save_call_answers',
  'signup_scrape',
  'verify_scrape_pages',
  'setup_call_confirmation',
  'derive_lookup_seeds',
  'keyword_lookup',
  'save_plan_level',
  'generate_immutable_plan',
]);

function isPrintableAsciiEnglish(text) {
  return typeof text === 'string' && text.length > 0 && /^[\x20-\x7E]+$/.test(text);
}

/**
 * @param {unknown} raw
 */
function normalizeIntelligenceTestWebsite(raw) {
  const { validateHttpUrl } = require('../../lib/validation');
  const check = validateHttpUrl(String(raw ?? '').trim());
  if (!check.ok) return null;
  return check.value;
}

/**
 * @param {string} raw
 * @param {'US'|'IN'} country
 */
function normalizeIntelligenceTestPhone(raw, country) {
  if (!raw || !String(raw).trim()) return null;
  const { parseInternationalPhone } = require('../scraper/phoneUtils');
  const parsed = parseInternationalPhone(String(raw).trim(), country);
  return parsed?.e164 ?? null;
}

function validateIntelligenceTestConfig() {
  const ownerUserId = String(process.env.INTELLIGENCE_TEST_OWNER_USER_ID ?? '').trim();
  const customerId = String(process.env.INTELLIGENCE_TEST_ADS_CUSTOMER_ID ?? '').trim();
  const currency = String(process.env.INTELLIGENCE_TEST_ACCOUNT_CURRENCY ?? '')
    .trim()
    .toUpperCase();
  if (!mongoose.Types.ObjectId.isValid(ownerUserId) || !customerId || !SUPPORTED_INTELLIGENCE_TEST_CURRENCIES.has(currency)) {
    return { ok: false, code: 'test_config_missing' };
  }
  return {
    ok: true,
    ownerUserId,
    customerId: customerId.replace(/-/g, '').trim(),
    accountCurrencyCode: currency,
  };
}

/**
 * @param {object} body
 */
function validateIntelligenceTestInput(body) {
  const errors = [];
  const pick = (key) => (typeof body?.[key] === 'string' ? body[key].trim() : '');
  const fields = [
    'businessName',
    'website',
    'offer',
    'buyer',
    'serviceArea',
    'buyerContactMethod',
    'nextBuyerStep',
  ];
  for (const key of fields) {
    const val = pick(key);
    if (!val || !isPrintableAsciiEnglish(val)) {
      errors.push(key);
    }
  }
  const country = pick('country').toUpperCase();
  if (country !== 'US' && country !== 'IN') {
    errors.push('country');
  }
  const planLevel = pick('planLevel').toLowerCase();
  if (!['starter', 'middle', 'top'].includes(planLevel)) {
    errors.push('planLevel');
  }
  const website = normalizeIntelligenceTestWebsite(body?.website);
  if (!website) {
    errors.push('website');
  }
  const jobValueRaw =
    body?.jobValue === 'not_sure'
      ? 'not_sure'
      : body?.jobValue === undefined || body?.jobValue === null || String(body.jobValue).trim() === ''
        ? ''
        : pick('jobValue');
  if (jobValueRaw !== 'not_sure' && jobValueRaw !== '' && !/^\d+$/.test(jobValueRaw)) {
    errors.push('jobValue');
  }
  const weeklyRaw = body?.weeklyCapacity === 'not_sure' ? 'not_sure' : pick('weeklyCapacity');
  if (weeklyRaw !== 'not_sure') {
    const n = Number(weeklyRaw);
    if (!Number.isInteger(n) || n <= 0) {
      errors.push('weeklyCapacity');
    }
  }
  if (body?.phone && !normalizeIntelligenceTestPhone(body.phone, country)) {
    errors.push('phone');
  }
  if (body?.email) {
    const { isValidEmail } = require('../../lib/validation');
    if (!isValidEmail(String(body.email).trim())) {
      errors.push('email');
    }
  }
  if (body?.businessHours && !isPrintableAsciiEnglish(String(body.businessHours).trim())) {
    errors.push('businessHours');
  }
  if (errors.length > 0) {
    return { ok: false, code: 'validation_error', fields: errors };
  }
  return {
    ok: true,
    normalized: {
      businessName: pick('businessName'),
      website,
      country,
      offer: pick('offer'),
      buyer: pick('buyer'),
      serviceArea: pick('serviceArea'),
      buyerContactMethod: pick('buyerContactMethod'),
      nextBuyerStep: pick('nextBuyerStep'),
      planLevel,
      jobValue: jobValueRaw,
      weeklyCapacity: weeklyRaw,
      phone: body?.phone ? normalizeIntelligenceTestPhone(body.phone, country) : null,
      email: body?.email ? String(body.email).trim() : null,
      businessHours: body?.businessHours ? String(body.businessHours).trim() : '',
    },
  };
}

async function interruptStaleIntelligenceTestRuns(query = {}) {
  const IntelligenceTestRun = mongoose.model('IntelligenceTestRun');
  const cutoff = new Date(Date.now() - INTELLIGENCE_TEST_STALE_MS);
  const stale = await IntelligenceTestRun.find({
    ...query,
    state: 'running',
    startedAt: { $lte: cutoff },
  }).lean();
  for (const run of stale) {
    await finalizeIntelligenceTestRun(run._id, {
      state: 'interrupted',
      stopCode: 'stale_running',
      stopStep: run.stopStep ?? null,
    });
  }
  return stale.length;
}

async function clearIntelligenceTestConnectionContext(businessId, runId) {
  if (!businessId) return { ok: true };
  const bc = await BusinessContext.findOne({ businessId })
    .select('intelligenceTestAdsConnectionContext')
    .lean();
  const ctx = bc?.intelligenceTestAdsConnectionContext;
  if (!ctx || String(ctx.runId ?? '') !== String(runId)) {
    return { ok: true, skipped: true };
  }
  await BusinessContext.updateOne({ businessId }, { $unset: { intelligenceTestAdsConnectionContext: '' } });
  return { ok: true };
}

async function finalizeIntelligenceTestRun(runId, patch) {
  const IntelligenceTestRun = mongoose.model('IntelligenceTestRun');
  const run = await IntelligenceTestRun.findById(runId).lean();
  if (!run) return null;
  const cleanup = await clearIntelligenceTestConnectionContext(run.testBusinessId, runId);
  const update = {
  ...patch,
    endedAt: patch.endedAt ?? new Date(),
  };
  if (!cleanup.ok && !cleanup.skipped) {
    update.connectionContextCleanupError = 'connection_context_cleanup_failed';
  }
  await IntelligenceTestRun.updateOne({ _id: runId }, { $set: update });
  return { ...run, ...update };
}

async function beginIntelligenceTestStep(runId, ordinal, name) {
  const IntelligenceTestRunStep = mongoose.model('IntelligenceTestRunStep');
  const startedAt = new Date();
  const step = await IntelligenceTestRunStep.create({
    runId,
    ordinal,
    name,
    status: 'running',
    startedAt,
  });
  return step;
}

async function completeIntelligenceTestStep(stepId, patch) {
  const IntelligenceTestRunStep = mongoose.model('IntelligenceTestRunStep');
  await IntelligenceTestRunStep.updateOne(
    { _id: stepId },
    { $set: { ...patch, endedAt: patch.endedAt ?? new Date() } }
  );
}

async function stopIntelligenceTestRun(runId, stepName, code) {
  await finalizeIntelligenceTestRun(runId, {
    state: 'stopped',
    stopStep: stepName,
    stopCode: code,
  });
}

async function listIntelligenceTestRunsWithSteps() {
  const IntelligenceTestRun = mongoose.model('IntelligenceTestRun');
  await interruptStaleIntelligenceTestRuns();
  const runs = await IntelligenceTestRun.find().sort({ createdAt: -1 }).limit(100).lean();
  return runs.map((run) => ({
    id: run._id.toString(),
    state: run.state,
    startedAt: run.startedAt,
    endedAt: run.endedAt ?? null,
    planLevel: run.planLevel,
    testBusinessId: run.testBusinessId ? run.testBusinessId.toString() : null,
    stopStep: run.stopStep ?? null,
    stopCode: run.stopCode ?? null,
    lookupOutcome: run.lookupOutcome ?? null,
    lookupRefusalCode: run.lookupRefusalCode ?? null,
    formInputs: run.formInputs,
  }));
}

async function getIntelligenceTestRunDetail(runId) {
  const IntelligenceTestRun = mongoose.model('IntelligenceTestRun');
  const IntelligenceTestRunStep = mongoose.model('IntelligenceTestRunStep');
  const { computeIntelligenceTestObservabilityChecks } = require('./adsAutoCampaignService');
  await interruptStaleIntelligenceTestRuns({ _id: runId });
  const run = await IntelligenceTestRun.findById(runId).lean();
  if (!run) return null;
  const steps = await IntelligenceTestRunStep.find({ runId }).sort({ ordinal: 1 }).lean();
  return {
    run: {
      id: run._id.toString(),
      state: run.state,
      startedAt: run.startedAt,
      endedAt: run.endedAt ?? null,
      planLevel: run.planLevel,
      testBusinessId: run.testBusinessId ? run.testBusinessId.toString() : null,
      stopStep: run.stopStep ?? null,
      stopCode: run.stopCode ?? null,
      lookupOutcome: run.lookupOutcome ?? null,
      lookupRefusalCode: run.lookupRefusalCode ?? null,
      formInputs: run.formInputs,
      googleAdsConnectionId: run.googleAdsConnectionId ? run.googleAdsConnectionId.toString() : null,
      googleAdsConnectionBusinessId: run.googleAdsConnectionBusinessId
        ? run.googleAdsConnectionBusinessId.toString()
        : null,
      connectionContextCleanupError: run.connectionContextCleanupError ?? null,
    },
    steps: steps.map((s) => ({
      ordinal: s.ordinal,
      name: s.name,
      status: s.status,
      startedAt: s.startedAt,
      endedAt: s.endedAt ?? null,
      result: s.result ?? null,
      code: s.code ?? null,
    })),
    observability: computeIntelligenceTestObservabilityChecks(steps),
  };
}

async function createIntelligenceTestRun(adminUserId, normalizedInput) {
  const IntelligenceTestRun = mongoose.model('IntelligenceTestRun');
  await interruptStaleIntelligenceTestRuns();
  try {
    const run = await IntelligenceTestRun.create({
      adminUserId,
      state: 'running',
      startedAt: new Date(),
      formInputs: normalizedInput,
      planLevel: normalizedInput.planLevel,
    });
    return { ok: true, runId: run._id.toString() };
  } catch (err) {
    if (err?.code === 11000) {
      return { ok: false, code: 'run_in_progress' };
    }
    throw err;
  }
}

async function executeIntelligenceTestRun(runId) {
  const IntelligenceTestRun = mongoose.model('IntelligenceTestRun');
  const IntegrationConnection = mongoose.model('IntegrationConnection');
  const ScrapeRun = mongoose.model('ScrapeRun');
  const MarketingAiPlanProviderId = mongoose.model('MarketingAiPlanProviderId');
  const {
    applyOperatorFactCheck,
    recordSetupCallConfirmation,
  } = require('./leadCampaignOperatorService');
  const { saveCallBusinessAnswers } = require('./operatorCallWorkflowService');
  const { getSignupScrapePreview } = require('./operatorCallWorkflowService');
  const { startSignupScrape, LeadCampaignScrapeError } = require('./leadCampaignScrapeService');
  const {
    resolveKeywordLookupWithIdeas,
    normalizeAdsCustomerId,
    saveIntelligenceTestPlanLevelOnLookupCompletion,
    KEYWORD_LOOKUP_REFUSAL_CODES,
  } = require('./adsAutoCampaignService');
  const { generateImmutableMarketingAiPlan } = require('./leadCampaignRegenerationService');
  const { SCRAPE_SUCCESS_STATUSES } = require('../../constants/leadCampaign');

  const run = await IntelligenceTestRun.findById(runId);
  if (!run || run.state !== 'running') return;

  const config = validateIntelligenceTestConfig();
  if (!config.ok) {
    await stopIntelligenceTestRun(runId, INTELLIGENCE_TEST_STEP_NAMES[0], config.code);
    return;
  }

  const input = run.formInputs;
  let businessId = run.testBusinessId;
  let lookupSucceeded = false;
  let lookupRefused = false;
  let lookupRefusalCode = null;

  const fail = async (ordinal, stepId, stepName, code, result = {}) => {
    await completeIntelligenceTestStep(stepId, { status: 'failed', code, result });
    await stopIntelligenceTestRun(runId, stepName, code);
  };

  const succeed = async (stepId, result = {}) => {
    await completeIntelligenceTestStep(stepId, { status: 'succeeded', result });
  };

  for (let i = 0; i < INTELLIGENCE_TEST_STEP_NAMES.length; i++) {
    const stepName = INTELLIGENCE_TEST_STEP_NAMES[i];
    const ordinal = i + 1;
    const step = await beginIntelligenceTestStep(runId, ordinal, stepName);

    try {
      if (stepName === 'create_test_business') {
        const bc = await BusinessContext.create({
          userId: new mongoose.Types.ObjectId(config.ownerUserId),
          businessName: input.businessName,
          websiteUrl: input.website,
          businessCountry: input.country,
          services: [input.offer],
          serviceAreas: [input.serviceArea],
          whoBuysToday: input.buyer,
          howBuyersContact: input.buyerContactMethod,
          accountCurrencyCode: config.accountCurrencyCode,
          managedAdsAccountConsentAt: new Date(),
        });
        businessId = bc.businessId;
        run.testBusinessId = businessId;
        await run.save();
        await succeed(step._id, { businessId: businessId.toString() });
        continue;
      }

      if (stepName === 'bind_ads_connection_context') {
        const customerNorm = normalizeAdsCustomerId(config.customerId);
        const connections = await IntegrationConnection.find({ provider: 'google_ads' })
          .select('businessId providerIdentifiers connectionHealth _id')
          .lean();
        const resolved = connections.find(
          (row) => normalizeAdsCustomerId(row.providerIdentifiers?.customerId) === customerNorm
        );
        if (!resolved) {
          await fail(ordinal, step._id, stepName, 'test_connection_missing');
          return;
        }
        await BusinessContext.updateOne(
          { businessId },
          {
            $set: {
              accountCurrencyCode: config.accountCurrencyCode,
              intelligenceTestAdsConnectionContext: {
                runId: run._id,
                connectionId: resolved._id,
                connectionBusinessId: resolved.businessId,
                customerId: customerNorm,
              },
            },
          }
        );
        run.googleAdsConnectionId = resolved._id;
        run.googleAdsConnectionBusinessId = resolved.businessId;
        await run.save();
        await succeed(step._id, {
          connectionId: resolved._id.toString(),
          connectionBusinessId: resolved.businessId.toString(),
          customerId: customerNorm,
        });
        continue;
      }

      if (stepName === 'operator_fact_check') {
        const corrections = {
          businessName: input.businessName,
          websiteUrl: input.website,
          services: [input.offer],
          whoBuysToday: input.buyer,
          serviceAreas: [input.serviceArea],
          howBuyersContact: input.buyerContactMethod,
          businessCountry: input.country,
          orderValueHint:
            input.jobValue === 'not_sure' || input.jobValue === '' ? '' : input.jobValue,
        };
        if (input.phone) corrections.phone = input.phone;
        if (input.email) corrections.email = input.email;
        await applyOperatorFactCheck(businessId, corrections);
        const refreshed = await BusinessContext.findOne({ businessId })
          .select('factVersions intakeFieldSources contactMethods orderValueHint')
          .lean();
        await succeed(step._id, {
          factVersion: refreshed?.latestFactVersion ?? null,
          intakeFieldSources: refreshed?.intakeFieldSources ?? {},
          contactMethods: refreshed?.contactMethods ?? {},
          orderValueHint: refreshed?.orderValueHint ?? '',
        });
        continue;
      }

      if (stepName === 'save_call_answers') {
        const body = {
          businessHours: input.businessHours || 'Mon-Fri 9-5',
          nextBuyerStep: input.nextBuyerStep,
        };
        if (input.jobValue === 'not_sure' || input.jobValue === '') {
          body.orderValueUnknown = true;
        } else {
          body.orderValueHint = input.jobValue;
        }
        if (input.weeklyCapacity === 'not_sure') {
          body.weeklyCapacityNotSure = true;
        } else {
          body.weeklyCapacity = Number(input.weeklyCapacity);
        }
        await saveCallBusinessAnswers(businessId, body);
        await succeed(step._id, {
          orderValueUnknown: input.jobValue === 'not_sure' || input.jobValue === '',
          weeklyCapacityNotSure: input.weeklyCapacity === 'not_sure',
        });
        continue;
      }

      if (stepName === 'signup_scrape') {
        try {
          const start = await startSignupScrape(
            businessId,
            config.ownerUserId,
            input.website
          );
          const deadline = Date.now() + INTELLIGENCE_TEST_SCRAPE_TIMEOUT_MS;
          let scrapeRun = null;
          while (Date.now() < deadline) {
            scrapeRun = await ScrapeRun.findOne({ businessId, purpose: 'signup' })
              .sort({ updatedAt: -1 })
              .lean();
            if (scrapeRun && SCRAPE_SUCCESS_STATUSES.includes(String(scrapeRun.status))) {
              break;
            }
            if (scrapeRun && String(scrapeRun.status) === 'FAILED') {
              await fail(ordinal, step._id, stepName, 'scrape_failed', { status: scrapeRun.status });
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, INTELLIGENCE_TEST_SCRAPE_POLL_MS));
          }
          if (!scrapeRun || !SCRAPE_SUCCESS_STATUSES.includes(String(scrapeRun.status))) {
            await fail(ordinal, step._id, stepName, 'scrape_timeout');
            return;
          }
          const preview = await getSignupScrapePreview(businessId);
          await succeed(step._id, {
            scrapeRunId: scrapeRun._id.toString(),
            status: scrapeRun.status,
            pageCount: preview.pages.length,
            pageAddresses: preview.pages.map((p) => p.url).filter(Boolean),
            workflowId: start.workflowId ?? null,
          });
        } catch (err) {
          const code =
            err instanceof LeadCampaignScrapeError && err.code === 'temporal_unavailable'
              ? 'temporal_unavailable'
              : 'scrape_failed';
          await fail(ordinal, step._id, stepName, code, { message: err?.message ?? null });
          return;
        }
        continue;
      }

      if (stepName === 'verify_scrape_pages') {
        const preview = await getSignupScrapePreview(businessId);
        if (!preview.pages || preview.pages.length < 1) {
          await fail(ordinal, step._id, stepName, 'no_usable_page', {
            pageCount: preview.pages?.length ?? 0,
          });
          return;
        }
        await succeed(step._id, { pageCount: preview.pages.length });
        continue;
      }

      if (stepName === 'setup_call_confirmation') {
        const confirmBody = {};
        if (input.phone) confirmBody.phone = input.phone;
        if (input.email) confirmBody.email = input.email;
        if (input.jobValue !== 'not_sure') confirmBody.orderValueHint = input.jobValue;
        await recordSetupCallConfirmation(businessId, confirmBody);
        const bc = await BusinessContext.findOne({ businessId })
          .select('factVersions latestFactVersion setupCallConfirmedAt')
          .lean();
        const confirmed = findSetupCallConfirmedFactVersion(bc);
        if (!confirmed) {
          await fail(ordinal, step._id, stepName, 'confirmation_missing');
          return;
        }
        await succeed(step._id, {
          factVersion: confirmed.version,
          setupCallConfirmedAt: bc.setupCallConfirmedAt,
        });
        continue;
      }

      if (stepName === 'derive_lookup_seeds') {
        const bc = await BusinessContext.findOne({ businessId }).select('factVersions').lean();
        const confirmed = findSetupCallConfirmedFactVersion(bc);
        if (!confirmed) {
          await fail(ordinal, step._id, stepName, 'confirmation_missing');
          return;
        }
        const seedResult = deriveKeywordLookupSeedsFromSetupCallConfirmationSnapshot(confirmed);
        if (!seedResult?.ok) {
          await fail(ordinal, step._id, stepName, seedResult?.code ?? 'seed_not_ready', seedResult ?? {});
          return;
        }
        await succeed(step._id, {
          place: seedResult.place,
          language: seedResult.language,
          seeds: seedResult.services,
          factVersion: seedResult.factVersion,
        });
        continue;
      }

      if (stepName === 'keyword_lookup') {
        const bc = await BusinessContext.findOne({ businessId }).select('factVersions').lean();
        const confirmed = findSetupCallConfirmedFactVersion(bc);
        const seedResult = deriveKeywordLookupSeedsFromSetupCallConfirmationSnapshot(confirmed);
        const ctxBc = await BusinessContext.findOne({ businessId })
          .select('intelligenceTestAdsConnectionContext')
          .lean();
        const resolveCtx = {
          businessId,
          customerId: config.customerId,
          tokenBusinessId: ctxBc?.intelligenceTestAdsConnectionContext?.connectionBusinessId,
        };
        const lookup = await resolveKeywordLookupWithIdeas(seedResult, resolveCtx);
        if (!lookup || lookup.ok !== true) {
          const code = lookup?.code ?? 'keyword_lookup_failed';
          if (KEYWORD_LOOKUP_REFUSAL_CODES.includes(code)) {
            lookupRefused = true;
            lookupRefusalCode = code;
            await IntelligenceTestRun.updateOne(
              { _id: runId },
              { $set: { lookupOutcome: 'refused', lookupRefusalCode: code } }
            );
            await succeed(step._id, { refused: true, code, lookup: lookup ?? null });
            continue;
          }
          if (code === 'keyword_lookup_failed') {
            await fail(ordinal, step._id, stepName, 'keyword_lookup_failed', lookup ?? {});
            return;
          }
          await fail(ordinal, step._id, stepName, code, lookup ?? {});
          return;
        }
        if (!lookup.keywordLookup || lookup.keywordLookup.ok !== true) {
          await fail(ordinal, step._id, stepName, 'keyword_lookup_failed', lookup);
          return;
        }
        lookupSucceeded = true;
        await IntelligenceTestRun.updateOne({ _id: runId }, { $set: { lookupOutcome: 'succeeded' } });
        await succeed(step._id, {
          accountCustomerId: lookup.keywordLookup.accountCustomerId,
          accountCurrencyCode: lookup.keywordLookup.accountCurrencyCode,
          geoTargetResourceName: lookup.geoTargetResourceName,
          languageResourceName: lookup.languageResourceName,
          sentSeeds: lookup.keywordLookup.sentSeeds,
          phrases: lookup.keywordLookup.phrases,
          serviceMedians: lookup.keywordLookup.serviceMedians,
          flags: lookup.keywordLookup.flags,
        });
        continue;
      }

      if (stepName === 'save_plan_level') {
        if (lookupRefused) {
          await completeIntelligenceTestStep(step._id, {
            status: 'skipped',
            code: lookupRefusalCode ?? run.lookupRefusalCode ?? null,
            result: { skipped: true, reason: 'lookup_refused' },
          });
          continue;
        }
        if (!lookupSucceeded) {
          await fail(ordinal, step._id, stepName, 'plan_level_not_saved');
          return;
        }
        const bc = await BusinessContext.findOne({ businessId }).select('factVersions').lean();
        const confirmed = findSetupCallConfirmedFactVersion(bc);
        const saved = await saveIntelligenceTestPlanLevelOnLookupCompletion(
          businessId,
          confirmed.version,
          run.planLevel
        );
        if (!saved.ok) {
          await fail(ordinal, step._id, stepName, saved.code);
          return;
        }
        await succeed(step._id, saved);
        continue;
      }

      if (stepName === 'generate_immutable_plan') {
        const beforeProviderIds = await MarketingAiPlanProviderId.countDocuments({
          businessId,
          accountCustomerId: config.customerId,
        });
        const planResult = await generateImmutableMarketingAiPlan(businessId);
        if (!planResult?.ok) {
          await fail(ordinal, step._id, stepName, planResult?.code ?? 'plan_inputs_not_ready', planResult ?? {});
          return;
        }
        if (lookupSucceeded && String(planResult.plan?.planTier ?? '') !== String(run.planLevel)) {
          await fail(ordinal, step._id, stepName, 'plan_level_mismatch', {
            selected: run.planLevel,
            generated: planResult.plan?.planTier ?? null,
          });
          return;
        }
        const afterProviderIds = await MarketingAiPlanProviderId.countDocuments({
          businessId,
          accountCustomerId: config.customerId,
        });
        await succeed(step._id, {
          planId: planResult.plan?._id?.toString?.() ?? null,
          status: planResult.plan?.status ?? null,
          planTier: planResult.plan?.planTier ?? null,
          combinedCeilingMicros: planResult.plan?.combinedCeilingMicros ?? null,
          flags: planResult.plan?.flags ?? [],
          blockers: planResult.plan?.blockers ?? [],
          recommended: planResult.plan?.recommended ?? null,
          alternative: planResult.plan?.alternative ?? null,
          refusal: planResult.refusal ?? false,
          adsProviderIdsCreated: afterProviderIds - beforeProviderIds,
        });
        await finalizeIntelligenceTestRun(runId, { state: 'finished' });
        return;
      }
    } catch (err) {
      await fail(ordinal, step._id, stepName, 'runner_error', { message: err?.message ?? String(err) });
      return;
    }
  }
}

function scheduleIntelligenceTestExecution(runId) {
  setImmediate(() => {
    executeIntelligenceTestRun(runId).catch(() => {
      finalizeIntelligenceTestRun(runId, {
        state: 'interrupted',
        stopCode: 'runner_crashed',
      }).catch(() => {});
    });
  });
}

module.exports = {
  appendBusinessFactVersion,
  buildFactFieldsSnapshot,
  snapshotFromBusinessContextDoc,
  deriveKeywordLookupSeedsFromSetupCallConfirmationSnapshot,
  findSetupCallConfirmedFactVersion,
  scrapePagesForBoundRun,
  hashMarketingAiPlanFrozenInputs,
  buildMarketingAiPlanFrozenInputs,
  marketingAiPlanFreshnessSnapshotFromPlan,
  marketingAiPlanFreshnessReasons,
  validateIntelligenceTestConfig,
  validateIntelligenceTestInput,
  normalizeIntelligenceTestWebsite,
  normalizeIntelligenceTestPhone,
  createIntelligenceTestRun,
  scheduleIntelligenceTestExecution,
  listIntelligenceTestRunsWithSteps,
  getIntelligenceTestRunDetail,
  interruptStaleIntelligenceTestRuns,
  executeIntelligenceTestRun,
  INTELLIGENCE_TEST_STEP_NAMES,
};
