'use strict';

const mongoose = require('mongoose');
const { INTAKE_FIELD_SOURCES, CAMPAIGN_SEND_BACK_REASONS, SCRAPE_SUCCESS_STATUSES } = require('../../constants/leadCampaign');
const { isValidPhone, validateHttpUrl, isValidEmail } = require('../../lib/validation');
const { parseInternationalPhone } = require('../scraper/phoneUtils');
const {
  getLeadCampaignSet,
  updateSlot,
  LeadCampaignSetError,
} = require('./leadCampaignSetService');
const {
  appendBusinessFactVersion,
  snapshotFromBusinessContextDoc,
  scrapePagesForBoundRun,
} = require('./businessFactVersionService');

const BusinessContext = mongoose.model('BusinessContext');
const LeadCampaignSet = mongoose.model('LeadCampaignSet');
const ScrapeRun = mongoose.model('ScrapeRun');

class LeadCampaignOperatorError extends Error {
  constructor(message, code = 'LEAD_CAMPAIGN_OPERATOR_ERROR') {
    super(message);
    this.name = 'LeadCampaignOperatorError';
    this.code = code;
  }
}

/**
 * @param {string} raw
 * @param {string | null | undefined} countryCode
 */
function normalizeOperatorPhone(raw, countryCode) {
  const country = String(countryCode ?? 'US').slice(0, 2).toUpperCase();
  const parsed = parseInternationalPhone(String(raw).trim(), country);
  return parsed?.e164 ?? null;
}

/**
 * @param {object | null | undefined} contactMethods
 * @param {'phones' | 'emails'} kind
 * @param {string} value
 */
function setCanonicalContactValue(contactMethods, kind, value) {
  const next = { ...(contactMethods ?? {}) };
  next[kind] = [value];
  if (kind === 'phones' && next.phone) delete next.phone;
  if (kind === 'emails' && next.email) delete next.email;
  return next;
}

/**
 * @param {unknown} raw
 * @returns {number | null}
 */
function parseOrderValueCapFromHint(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

const FACT_CHECK_FIELDS = [
  'businessName',
  'websiteUrl',
  'phone',
  'email',
  'services',
  'whoBuysToday',
  'serviceAreas',
  'orderValueHint',
  'howBuyersContact',
  'businessCountry',
];

const SETUP_CALL_REQUIRED_OPERATOR_SOURCES = [
  'services',
  'whoBuysToday',
  'serviceAreas',
  'orderValueHint',
  'howBuyersContact',
];

function readOperatorCallWorkflow(doc) {
  return doc?.operatorCallWorkflow && typeof doc.operatorCallWorkflow === 'object'
    ? doc.operatorCallWorkflow
    : {};
}

function fiveAnswersReadyForSetupCall(doc) {
  const sources = doc?.intakeFieldSources ?? {};
  if (SETUP_CALL_REQUIRED_OPERATOR_SOURCES.every((field) => sources[field] === 'operator')) {
    return true;
  }
  const wf = readOperatorCallWorkflow(doc);
  const stepSavedAt = wf.stepSavedAt && typeof wf.stepSavedAt === 'object' ? wf.stepSavedAt : {};
  return Boolean(stepSavedAt.call_business_answers);
}

const NEXT_BUYER_STEPS = Object.freeze([
  'call_back',
  'quote',
  'visit',
  'booking',
  'not_sure',
]);

/**
 * @param {object | null | undefined} doc
 */
function readOperatorCallWorkflowFields(doc) {
  const wf =
    doc?.operatorCallWorkflow && typeof doc.operatorCallWorkflow === 'object'
      ? doc.operatorCallWorkflow
      : {};
  const call = wf.call && typeof wf.call === 'object' ? wf.call : {};
  const businessHours = typeof call.businessHours === 'string' ? call.businessHours : '';
  const weeklyCapacityStatus = call.weeklyCapacityStatus;
  const weeklyCapacity =
    weeklyCapacityStatus === 'known' && typeof call.weeklyCapacity === 'number'
      ? call.weeklyCapacity
      : weeklyCapacityStatus === 'not_sure'
        ? null
        : undefined;
  const nextBuyerStep = typeof call.nextBuyerStep === 'string' ? call.nextBuyerStep.trim() : '';
  const grossProfitStatus = call.grossProfitStatus;
  const grossProfitPerJob =
    grossProfitStatus === 'known' && typeof call.grossProfitPerJob === 'number'
      ? call.grossProfitPerJob
      : grossProfitStatus === 'not_sure'
        ? null
        : undefined;
  return {
    businessHours,
    weeklyCapacityStatus,
    weeklyCapacity,
    nextBuyerStep,
    grossProfitStatus,
    grossProfitPerJob,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function loadBusinessForOperator(businessId) {
  const biz =
    businessId instanceof mongoose.Types.ObjectId
      ? businessId
      : new mongoose.Types.ObjectId(businessId);
  const doc = await BusinessContext.findOne({ businessId: biz });
  if (!doc) {
    throw new LeadCampaignOperatorError('Business not found.', 'not_found');
  }
  return doc;
}

/**
 * Task 8 — operator fact-check corrections.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} corrections
 */
/**
 * @param {import('mongoose').Document} doc
 * @param {object} corrections
 * @param {'operator' | 'customer'} sourceLabel
 */
async function applyFactCheckCorrections(doc, corrections, sourceLabel) {
  const sources = { ...(doc.intakeFieldSources ?? {}) };

  for (const field of FACT_CHECK_FIELDS) {
    if (!(field in corrections)) continue;
    const value = corrections[field];

    if (field === 'phone' && value != null && value !== '') {
      if (!isValidPhone(String(value))) {
        throw new LeadCampaignOperatorError('Invalid phone format.', 'validation_error');
      }
      const normalized = normalizeOperatorPhone(String(value), doc.businessCountry);
      if (!normalized) {
        throw new LeadCampaignOperatorError('Invalid phone format.', 'validation_error');
      }
      doc.contactMethods = setCanonicalContactValue(doc.contactMethods, 'phones', normalized);
      sources.phone = sourceLabel;
      continue;
    }
    if (field === 'email' && value != null && value !== '') {
      if (!isValidEmail(String(value))) {
        throw new LeadCampaignOperatorError('Invalid email format.', 'validation_error');
      }
      doc.contactMethods = setCanonicalContactValue(
        doc.contactMethods,
        'emails',
        String(value).trim()
      );
      sources.email = sourceLabel;
      continue;
    }
    if (field === 'websiteUrl' && value != null && value !== '') {
      const urlCheck = validateHttpUrl(String(value));
      if (!urlCheck.ok) {
        throw new LeadCampaignOperatorError(urlCheck.message, 'validation_error');
      }
      doc.websiteUrl = urlCheck.value;
      sources.websiteUrl = sourceLabel;
      continue;
    }

    if (field === 'services' || field === 'serviceAreas') {
      if (!Array.isArray(value)) {
        throw new LeadCampaignOperatorError(`${field} must be an array.`, 'validation_error');
      }
      doc[field] = value.map((v) => String(v ?? '').trim()).filter(Boolean);
    } else if (value != null) {
      doc[field] = typeof value === 'string' ? value.trim() : value;
    }

    sources[field] = sourceLabel;
  }

  doc.intakeFieldSources = sources;
  const factCheckCompletedAt = new Date();
  const sourceKey =
    sourceLabel === 'operator' ? 'operator_fact_check' : 'customer_fact_confirm';

  const liveSet = {
    businessName: doc.businessName,
    websiteUrl: doc.websiteUrl,
    services: doc.services,
    serviceAreas: doc.serviceAreas,
    whoBuysToday: doc.whoBuysToday,
    orderValueHint: doc.orderValueHint,
    howBuyersContact: doc.howBuyersContact,
    contactMethods: doc.contactMethods,
    intakeFieldSources: sources,
    businessCountry: doc.businessCountry,
  };

  const updated = await appendBusinessFactVersion(
    { businessId: doc.businessId },
    sourceKey,
    liveSet,
    snapshotFromBusinessContextDoc(doc),
    { factCheckCompletedAt }
  );
  return updated ?? doc;
}

async function applyOperatorFactCheck(businessId, corrections) {
  const doc = await loadBusinessForOperator(businessId);
  return applyFactCheckCorrections(doc, corrections, 'operator');
}

/**
 * Customer confirms facts for their own business (same fields as operator fact-check).
 * Caller must enforce membership; platform admins should use applyOperatorFactCheck.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} corrections
 */
async function applyCustomerFactCheck(businessId, corrections) {
  const doc = await loadBusinessForOperator(businessId);
  return applyFactCheckCorrections(doc, corrections, 'customer');
}

/**
 * Task 12a — record confirmation call completion.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {object} body
 */
async function runKeywordLookupAndPlanWrite(businessId) {
  const {
    findSetupCallConfirmedFactVersion,
    scrapePagesForBoundRun,
    buildMeasuredKeywordLookupSeedResult,
  } = require('./businessFactVersionService');
  const { resolveKeywordLookupWithIdeas } = require('./adsAutoCampaignService');
  const { generateImmutableMarketingAiPlan } = require('./leadCampaignRegenerationService');
  const { createLogger } = require('../../lib/observability/logger');
  const log = createLogger({ name: 'leadCampaignOperator' });

  const bc = await BusinessContext.findOne({ businessId })
    .select('factVersions setupCallBoundScrapeRunId businessName +rawScrapeOutput')
    .lean();
  const confirmed = findSetupCallConfirmedFactVersion(bc);
  if (!confirmed) {
    return;
  }
  const pages = scrapePagesForBoundRun(bc?.rawScrapeOutput, bc?.setupCallBoundScrapeRunId);
  const seedResult = await buildMeasuredKeywordLookupSeedResult(
    confirmed,
    pages,
    bc?.businessName ?? '',
  );
  try {
    await resolveKeywordLookupWithIdeas(seedResult, { businessId });
  } catch (err) {
    log.warn(
      { businessId: String(businessId), errMessage: err?.message },
      'setup_call_keyword_lookup_failed',
    );
  }
  try {
    await generateImmutableMarketingAiPlan(businessId);
  } catch (err) {
    log.warn(
      { businessId: String(businessId), errMessage: err?.message },
      'setup_call_plan_write_failed',
    );
  }
}

async function recordSetupCallConfirmation(businessId, body) {
  const doc = await loadBusinessForOperator(businessId);
  const sources = { ...(doc.intakeFieldSources ?? {}) };

  if (!fiveAnswersReadyForSetupCall(doc)) {
    throw new LeadCampaignOperatorError(
      'All five answers must be operator-reviewed before recording the confirmation call.',
      'validation_error'
    );
  }

  const callFacts = readOperatorCallWorkflowFields(doc);
  if (
    callFacts.weeklyCapacityStatus !== 'known' &&
    callFacts.weeklyCapacityStatus !== 'not_sure'
  ) {
    throw new LeadCampaignOperatorError(
      'Weekly capacity must be answered before recording the confirmation call.',
      'validation_error',
    );
  }
  if (!callFacts.nextBuyerStep || !NEXT_BUYER_STEPS.includes(callFacts.nextBuyerStep)) {
    throw new LeadCampaignOperatorError(
      'Usual next buyer step must be answered before recording the confirmation call.',
      'validation_error',
    );
  }

  if (body.phone != null && String(body.phone).trim()) {
    if (!isValidPhone(String(body.phone))) {
      throw new LeadCampaignOperatorError('Invalid phone format.', 'validation_error');
    }
    const normalized = normalizeOperatorPhone(String(body.phone), doc.businessCountry);
    if (!normalized) {
      throw new LeadCampaignOperatorError('Invalid phone format.', 'validation_error');
    }
    doc.contactMethods = setCanonicalContactValue(doc.contactMethods, 'phones', normalized);
    sources.phone = 'operator';
  }

  if (body.email != null && String(body.email).trim()) {
    if (!isValidEmail(String(body.email))) {
      throw new LeadCampaignOperatorError('Invalid email format.', 'validation_error');
    }
    doc.contactMethods = setCanonicalContactValue(
      doc.contactMethods,
      'emails',
      String(body.email).trim()
    );
    sources.email = 'operator';
  }

  if (body.orderValueHint != null) {
    const cap = parseOrderValueCapFromHint(body.orderValueHint);
    doc.orderValueHint = cap != null ? String(cap) : '';
    sources.orderValueHint = 'operator';
  }

  if (Array.isArray(body.confirmedFields)) {
    for (const field of body.confirmedFields) {
      if (FACT_CHECK_FIELDS.includes(field)) {
        sources[field] = sources[field] ?? 'operator';
      }
    }
  }

  doc.intakeFieldSources = sources;
  const setupCallConfirmedAt = new Date();

  let boundScrapeRunId = doc.setupCallBoundScrapeRunId ?? null;
  if (!boundScrapeRunId) {
    const scrapeRun = await ScrapeRun.findOne({ businessId: doc.businessId, purpose: 'signup' })
      .sort({ updatedAt: -1 })
      .lean();
    if (scrapeRun && SCRAPE_SUCCESS_STATUSES.includes(String(scrapeRun.status))) {
      const withScrape = await BusinessContext.findOne({ businessId: doc.businessId }).select(
        '+rawScrapeOutput setupCallBoundScrapeRunId',
      );
      const pages = scrapePagesForBoundRun(withScrape?.rawScrapeOutput, scrapeRun._id);
      if (pages.length > 0) {
        boundScrapeRunId = scrapeRun._id;
      }
    }
  }

  const frozenCapacity =
    callFacts.weeklyCapacityStatus === 'known' ? callFacts.weeklyCapacity ?? null : null;
  const frozenGrossProfitStatus =
    callFacts.grossProfitStatus === 'known' || callFacts.grossProfitStatus === 'not_sure'
      ? callFacts.grossProfitStatus
      : 'not_sure';
  const frozenGrossProfitPerJob =
    frozenGrossProfitStatus === 'known' && typeof callFacts.grossProfitPerJob === 'number'
      ? callFacts.grossProfitPerJob
      : null;

  const liveSet = {
    businessName: doc.businessName,
    websiteUrl: doc.websiteUrl,
    services: doc.services,
    serviceAreas: doc.serviceAreas,
    whoBuysToday: doc.whoBuysToday,
    orderValueHint: doc.orderValueHint,
    howBuyersContact: doc.howBuyersContact,
    contactMethods: doc.contactMethods,
    intakeFieldSources: sources,
    businessCountry: doc.businessCountry,
    weeklyCapacity: frozenCapacity,
    weeklyCapacityStatus: callFacts.weeklyCapacityStatus,
    nextBuyerStep: callFacts.nextBuyerStep,
    businessHours: callFacts.businessHours,
    grossProfitStatus: frozenGrossProfitStatus,
    grossProfitPerJob: frozenGrossProfitPerJob,
  };

  const frozenSnapshot = {
    ...snapshotFromBusinessContextDoc(doc),
    weeklyCapacity: frozenCapacity,
    weeklyCapacityStatus: callFacts.weeklyCapacityStatus,
    nextBuyerStep: callFacts.nextBuyerStep,
    businessHours: callFacts.businessHours,
    grossProfitStatus: frozenGrossProfitStatus,
    grossProfitPerJob: frozenGrossProfitPerJob,
    boundScrapeRunId: boundScrapeRunId ? String(boundScrapeRunId) : null,
  };

  const extraSet = { setupCallConfirmedAt };
  if (boundScrapeRunId) {
    extraSet.setupCallBoundScrapeRunId = boundScrapeRunId;
  }

  const updated = await appendBusinessFactVersion(
    { businessId: doc.businessId },
    'setup_call_confirmed',
    liveSet,
    frozenSnapshot,
    extraSet,
  );

  const saved = updated ?? doc;
  await runKeywordLookupAndPlanWrite(saved.businessId ?? businessId);
  return {
    businessId: saved.businessId.toString(),
    setupCallConfirmedAt: saved.setupCallConfirmedAt ?? setupCallConfirmedAt,
  };
}

/**
 * Task 27 — approve campaign slot.
 */
async function approveCampaignSlot(businessId, slot, note) {
  const set = await getLeadCampaignSet(businessId);
  const slotDoc = set?.[slot];
  if (!slotDoc?.reservedAt) {
    throw new LeadCampaignOperatorError('Slot not reserved.', 'not_found');
  }
  if (slotDoc.reviewStatus === 'retired') {
    throw new LeadCampaignOperatorError('Campaign is retired.', 'campaign_retired');
  }

  const history = Array.isArray(slotDoc.reviewHistory) ? [...slotDoc.reviewHistory] : [];
  history.push({
    action: 'approved',
    note: note ?? null,
    at: new Date().toISOString(),
  });

  return updateSlot(businessId, slot, {
    reviewStatus: 'approved',
    reviewHistory: history,
  });
}

/**
 * Task 27 — send campaign back for regeneration.
 */
async function sendBackCampaignSlot(businessId, slot, reasonCode, note) {
  if (!CAMPAIGN_SEND_BACK_REASONS.includes(reasonCode)) {
    throw new LeadCampaignOperatorError('Invalid send-back reason code.', 'validation_error');
  }

  const current = await getLeadCampaignSet(businessId);
  if (current?.[slot]?.reviewStatus === 'sent_back') {
    throw new LeadCampaignOperatorError(
      'Campaign is already sent back for regeneration.',
      'invalid_review_state'
    );
  }

  const result = await LeadCampaignSet.findOneAndUpdate(
    {
      businessId,
      [`${slot}.reservedAt`]: { $exists: true, $ne: null },
      [`${slot}.reviewStatus`]: { $in: ['pending_review', 'approved'] },
    },
    {
      $set: { [`${slot}.reviewStatus`]: 'sent_back' },
      $inc: { [`${slot}.regenerationCount`]: 1 },
      $push: {
        [`${slot}.reviewHistory`]: {
          action: 'sent_back',
          reasonCode,
          note: note ?? null,
          at: new Date().toISOString(),
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!result) {
    throw new LeadCampaignOperatorError('Slot not found or not reviewable.', 'not_found');
  }

  const count = result[slot]?.regenerationCount ?? 0;
  if (count >= 2) {
    await LeadCampaignSet.updateOne(
      { businessId },
      { $set: { [`${slot}.reviewStatus`]: 'internal_review' } }
    );
    result[slot].reviewStatus = 'internal_review';
  }

  return result;
}

/**
 * Task 29 — retire campaign from internal review.
 */
async function retireCampaignSlot(businessId, slot, note) {
  const set = await getLeadCampaignSet(businessId);
  const slotDoc = set?.[slot];
  if (!slotDoc?.reservedAt) {
    throw new LeadCampaignOperatorError('Slot not found.', 'not_found');
  }
  if (slotDoc.reviewStatus !== 'internal_review') {
    throw new LeadCampaignOperatorError(
      'Retire is only allowed from internal review.',
      'invalid_review_state'
    );
  }

  const IntegrationArtifact = mongoose.model('IntegrationArtifact');
  const { pauseAdsCampaign } = require('../integrations/googleAdsCampaignClient');
  const campaignArtifact = await IntegrationArtifact.findOne({
    businessId,
    provider: 'google_ads',
    artifactType: 'ads_campaign',
    'metadata.slot': slot,
  }).lean();
  if (campaignArtifact?.externalId) {
    await pauseAdsCampaign({ businessId, campaignResourceName: campaignArtifact.externalId });
  }

  const history = Array.isArray(slotDoc.reviewHistory) ? [...slotDoc.reviewHistory] : [];
  history.push({
    action: 'retired',
    note: note ?? null,
    at: new Date().toISOString(),
  });

  return updateSlot(businessId, slot, {
    reviewStatus: 'retired',
    desiredState: 'paused',
    pauseReason: 'operator_retired',
    reviewHistory: history,
  });
}

module.exports = {
  LeadCampaignOperatorError,
  FACT_CHECK_FIELDS,
  INTAKE_FIELD_SOURCES,
  applyOperatorFactCheck,
  applyCustomerFactCheck,
  recordSetupCallConfirmation,
  approveCampaignSlot,
  sendBackCampaignSlot,
  retireCampaignSlot,
};
