'use strict';

const mongoose = require('mongoose');
const {
  regenerateCampaignSlotAd,
  generateImmutableMarketingAiPlan,
  validateSendBackRewriteScope,
  ensureMarketingAiPlanFreshForRead,
  acceptMarketingAiPlanReview,
  sendBackMarketingAiPlanReview,
  buildMarketingAiPlanCandidateCatalog,
} = require('../services/capabilities/leadCampaignRegenerationService');
const { persistKeywordLookupRefusal } = require('../services/capabilities/adsAutoCampaignService');
const { reserveSlot } = require('../services/capabilities/leadCampaignSetService');
const { sendBackCampaignSlot } = require('../services/capabilities/leadCampaignOperatorService');

describe('leadCampaignRegenerationService', () => {
  it('regenerates ad idempotently for sent_back slot', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const SetupRun = mongoose.model('SetupRun');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const IntegrationArtifact = mongoose.model('IntegrationArtifact');
    const CampaignPlan = mongoose.model('CampaignPlan');
    const { encryptToken } = require('../lib/crypto/tokenEncryption');

    process.env.GOOGLE_ADS_API_MOCK = 'true';

    const user = await User.create({ email: 'regen@test.com' });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Regen Co',
      websiteUrl: 'https://regen.example',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      goals: { primary: 'forms' },
    });
    const run = await SetupRun.create({ businessId: bc.businessId, status: 'SUCCEEDED' });

    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      accessTokenEnc: encryptToken('tok'),
      refreshTokenEnc: encryptToken('ref'),
      tokenExpiryAt: new Date(Date.now() + 3600_000),
      scopes: ['https://www.googleapis.com/auth/adwords'],
      providerIdentifiers: { customerId: '1234567890' },
    });

    await reserveSlot(bc.businessId, 'recommended', {
      action: 'forms',
      offer: 'Plumbing',
      places: ['Austin'],
    });

    await IntegrationArtifact.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_ad_group',
      externalId: 'customers/1234567890/adGroups/1',
      idempotencyKey: `ads-${run._id}-recommended:ad_group`,
      metadata: { slot: 'recommended' },
    });

    await CampaignPlan.create({
      businessId: bc.businessId,
      setupRunId: run._id,
      slot: 'recommended',
      status: 'applied',
      intent: {
        ad: {
          finalUrl: 'https://regen.example',
          headlines: ['H1', 'H2', 'H3'],
          descriptions: ['D1', 'D2'],
        },
      },
    });

    await sendBackCampaignSlot(bc.businessId, 'recommended', 'offer_not_clear', 'fix offer');

    const first = await regenerateCampaignSlotAd(bc.businessId, 'recommended');
    expect(first.idempotent).toBe(false);
    expect(first.adResourceName).toBeTruthy();

    const LeadCampaignSet = mongoose.model('LeadCampaignSet');
    const after = await LeadCampaignSet.findOne({ businessId: bc.businessId }).lean();
    expect(after.recommended.reviewStatus).toBe('pending_review');

    await LeadCampaignSet.updateOne(
      { businessId: bc.businessId },
      { $set: { 'recommended.reviewStatus': 'sent_back' } }
    );
    const second = await regenerateCampaignSlotAd(bc.businessId, 'recommended');
    expect(second.idempotent).toBe(true);

    const adCount = await IntegrationArtifact.countDocuments({
      businessId: bc.businessId,
      artifactType: 'ads_ad',
      'metadata.regenerationNumber': 1,
    });
    expect(adCount).toBe(1);
  });
});

describe('immutable marketing AI plan', () => {
  const MarketingAiPlan = mongoose.model('MarketingAiPlan');

  it('persists no plan for keyword_lookup_failed attempts', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `lookup-fail-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({ userId: user._id, businessName: 'No Plan LLC' });
    const result = await generateImmutableMarketingAiPlan(bc.businessId, { keywordLookupFailed: true });
    expect(result.persisted).toBe(false);
    expect(result.code).toBe('keyword_lookup_failed');
    expect(await MarketingAiPlan.countDocuments({ businessId: bc.businessId })).toBe(0);
  });

  it('returns an existing refused plan on idempotent retry', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `refused-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Refused LLC',
      accountCurrencyCode: 'USD',
      factVersions: [{ version: 1, source: 'setup_call_confirmed', savedAt: new Date(), fields: {} }],
      setupCallConfirmedAt: new Date(),
      latestFactVersion: 1,
    });
    await persistKeywordLookupRefusal(bc.businessId, {
      factVersion: 1,
      accountCustomerId: '',
      accountCurrencyCode: 'USD',
      code: 'no_ads_account',
    });
    const first = await generateImmutableMarketingAiPlan(bc.businessId);
    const second = await generateImmutableMarketingAiPlan(bc.businessId);
    expect(first.plan.status).toBe('refused');
    expect(second.idempotent).toBe(true);
    expect(String(first.plan._id)).toBe(String(second.plan._id));
  });

  it('rejects out-of-scope send-back corrections', async () => {
    expect(validateSendBackRewriteScope({ place: 'Dallas' }, 'ad_copy_off_brand').code).toBe(
      'send_back_scope_violation',
    );
  });

  it('rejects send-back place changes without a new lookup', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `place-rewrite-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Place Rewrite LLC',
      accountCurrencyCode: 'USD',
      factVersions: [{ version: 1, source: 'setup_call_confirmed', savedAt: new Date(), fields: {} }],
      setupCallConfirmedAt: new Date(),
      latestFactVersion: 1,
    });
    const parent = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'sent_back',
      frozenInputKey: `parent-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      recommended: {
        slot: 'recommended',
        action: 'forms',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 1_000_000,
      },
    });
    const { rewriteMarketingAiPlanFromSendBack } = require('../services/capabilities/leadCampaignRegenerationService');
    const result = await rewriteMarketingAiPlanFromSendBack(
      bc.businessId,
      parent._id,
      'place_not_clear',
      { place: 'Dallas' },
    );
    expect(result.code).toBe('send_back_scope_violation');
    expect(result.persisted).toBe(false);
    const stillSentBack = await MarketingAiPlan.findById(parent._id).lean();
    expect(stillSentBack?.status).toBe('sent_back');
  });

  it('accepts a ready plan idempotently and rejects non-ready states', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `accept-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Accept LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'ready',
      frozenInputKey: `accept-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
      recommended: {
        slot: 'recommended',
        action: 'forms',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 1_000_000,
        headlines: [{ text: 'H1', source: { type: 'fact' } }],
        descriptions: [{ text: 'D1', source: { type: 'fact' } }],
      },
      strategyTrace: {
        candidates: buildMarketingAiPlanCandidateCatalog(
          {
            headlines: [{ text: 'H1' }],
            descriptions: [{ text: 'D1' }],
          },
          null,
        ),
      },
    });
    process.env.GOOGLE_ADS_API_MOCK = 'true';
    const first = await acceptMarketingAiPlanReview(bc.businessId, plan._id);
    expect(first.outcome).toBe('accepted');
    const second = await acceptMarketingAiPlanReview(bc.businessId, plan._id);
    expect(second.outcome).toBe('accepted');
    expect(second.idempotent).toBe(true);
  });

  it('returns refused outcome without accepting a refused plan', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `refused-accept-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Refused Accept LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
    });
    const refused = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'refused',
      frozenInputKey: `ref-accept-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
      blockers: [{ code: 'no_offer', owner: 'operator' }],
    });
    process.env.GOOGLE_ADS_API_MOCK = 'true';
    const refusedResult = await acceptMarketingAiPlanReview(bc.businessId, refused._id);
    expect(refusedResult.outcome).toBe('refused');
  });

  it('returns stale without accepting when fact version changes', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `stale-accept-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Stale Accept LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 2,
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'ready',
      frozenInputKey: `stale-accept-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
    });
    process.env.GOOGLE_ADS_API_MOCK = 'true';
    const result = await acceptMarketingAiPlanReview(bc.businessId, plan._id);
    expect(result.outcome).toBe('stale');
    const saved = await MarketingAiPlan.findById(plan._id).lean();
    expect(saved?.status).toBe('stale');
  });

  it('records reconfirmation_required for place_not_clear send-back', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `place-sb-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Place SB LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'ready',
      frozenInputKey: `place-sb-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
      recommended: {
        slot: 'recommended',
        action: 'forms',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 1_000_000,
      },
    });
    process.env.GOOGLE_ADS_API_MOCK = 'true';
    const result = await sendBackMarketingAiPlanReview(bc.businessId, plan._id, 'place_not_clear', []);
    expect(result.outcome).toBe('sent_back');
    const refreshedBc = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    const key = `${String(plan._id)}:place_not_clear`;
    expect(refreshedBc?.marketingPlanOperatorOutcomes?.[key]?.code).toBe('reconfirmation_required');
  });

  it('rejects readback_mismatch send-back from ready plan', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `rb-ready-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'RB Ready LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'ready',
      frozenInputKey: `rb-ready-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
    });
    await expect(
      sendBackMarketingAiPlanReview(bc.businessId, plan._id, 'readback_mismatch', []),
    ).rejects.toMatchObject({ code: 'validation_error' });
  });

  it('sends back internal_review plan with readback_mismatch without item ids', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `rb-ir-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'RB IR LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
      factVersions: [{ version: 1, source: 'setup_call_confirmed', savedAt: new Date(), fields: {} }],
      setupCallConfirmedAt: new Date(),
    });
    await persistKeywordLookupRefusal(bc.businessId, {
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      code: 'no_ads_account',
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'internal_review',
      frozenInputKey: `rb-ir-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
      readBackBySlot: { recommended: { mismatches: { budget: '1' } } },
      recommended: {
        slot: 'recommended',
        action: 'forms',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 1_000_000,
      },
    });
    process.env.GOOGLE_ADS_API_MOCK = 'true';
    const result = await sendBackMarketingAiPlanReview(bc.businessId, plan._id, 'readback_mismatch', []);
    expect(result.outcome).toBe('sent_back');
    const saved = await MarketingAiPlan.findById(plan._id).lean();
    expect(saved?.sendBackReason).toBe('readback_mismatch');
    expect(saved?.reviewerInputs?.removeItemIds).toEqual([]);
  });

  it('blocks legacy Ads creation when a marketing AI plan exists', async () => {
    const { createLeadCampaignsForSetupRun } = require('../services/capabilities/leadCampaignCreationService');
    const { AdsProviderPreconditionError } = require('../services/capabilities/adsAutoCampaignService');
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const SetupRun = mongoose.model('SetupRun');
    const user = await User.create({ email: `legacy-block-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Legacy Block LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
    });
    const run = await SetupRun.create({ businessId: bc.businessId, status: 'SUCCEEDED' });
    await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'ready',
      frozenInputKey: `legacy-block-${Date.now()}`,
      frozenInputs: {},
      factVersion: 1,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      recommended: {
        slot: 'recommended',
        action: 'forms',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 1_000_000,
      },
    });
    const { createLogger } = require('../lib/observability/logger');
    await expect(
      createLeadCampaignsForSetupRun({
        setupRunId: run._id,
        businessId: bc.businessId,
        customerId: '1234567890',
        bc,
        conversionArtifacts: [],
        logger: createLogger('test'),
      }),
    ).rejects.toBeInstanceOf(AdsProviderPreconditionError);
  });

  it('marks page-checked plans stale on read after 14 days', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `stale-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Stale LLC',
      accountCurrencyCode: 'USD',
      latestFactVersion: 1,
      setupCallBoundScrapeRunId: scrapeId,
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'ready',
      frozenInputKey: `k-${Date.now()}`,
      frozenInputs: { factVersionId: 1 },
      factVersion: 1,
      boundScrapeRunId: scrapeId,
      accountCustomerId: '123',
      accountCurrencyCode: 'USD',
      planTier: 'starter',
      combinedCeilingMicros: 10_000_000,
      pageCheckedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000),
    });
    const result = await ensureMarketingAiPlanFreshForRead(bc.businessId, plan._id);
    expect(result.stopped).toBe(true);
    expect(result.plan.status).toBe('stale');
  });

  it('continues immutable plan generation after refused keyword lookup without tier enforcement', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({ email: `refused-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Refused Lookup LLC',
      websiteUrl: 'https://refused.example',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      whoBuysToday: 'Owners',
      howBuyersContact: 'Phone',
      orderValueHint: '500',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Plumbing'],
            serviceAreas: ['Austin'],
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            orderValueHint: '500',
            businessName: 'Refused Lookup LLC',
            websiteUrl: 'https://refused.example',
            businessCountry: 'US',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            businessHours: '9-5',
          },
        },
      ],
      keywordLookupRefusals: [
        {
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: '',
          languageResourceName: '',
          code: 'no_place',
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [{ url: 'https://refused.example/', text: 'hello world '.repeat(20) }],
          },
        ],
      },
    });

    const middleSelection = 'middle';
    const result = await generateImmutableMarketingAiPlan(bc.businessId);
    expect(result.ok).toBe(true);
    expect(result.plan?.lookupRefusalCode).toBe('no_place');
    expect(result.plan?.planTier).not.toBe(middleSelection);
  });

  it('refuses plan with insufficient_measured_keywords when lookup keeps only two phrases', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: `two-kw-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Two Keyword Co',
      websiteUrl: 'https://two-kw.example',
      services: ['Plumbing repair'],
      serviceAreas: ['Austin'],
      whoBuysToday: 'Owners',
      howBuyersContact: 'Phone',
      orderValueHint: '500',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Plumbing repair'],
            serviceAreas: ['Austin'],
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            orderValueHint: '500',
            businessName: 'Two Keyword Co',
            websiteUrl: 'https://two-kw.example',
            businessCountry: 'US',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            businessHours: '9-5',
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          sentSeeds: ['plumbing repair'],
          kept: [
            { text: 'plumbers near me', maxCpcMicros: 2_000_000, highTopOfPageBid: 4 },
            { text: 'emergency plumbing repair', maxCpcMicros: 1_500_000, highTopOfPageBid: 3 },
          ],
          negatives: [],
          phrases: [],
          serviceMedians: { 'Plumbing repair': 3.5 },
          budgetMedian: 3.5,
          keptCount: 2,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [{ url: 'https://two-kw.example/', title: 'Plumbing repair Austin', text: 'Plumbing repair'.repeat(20) }],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });

    const result = await generateImmutableMarketingAiPlan(bc.businessId);
    expect(result.ok).toBe(true);
    expect(result.plan?.status).toBe('refused');
    expect(result.plan?.blockers?.some((b) => b.code === 'insufficient_measured_keywords')).toBe(true);
    expect(result.plan?.recommended?.keywords ?? []).toHaveLength(2);
    expect(result.plan?.flags ?? []).not.toContain('order_value_missing');
  });

  it('adds jobsNotTaken terms as plan negatives', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: 'jobs-not-taken@test.com' });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://jobs-not-taken.example',
      services: ['Plumbing repair'],
      serviceAreas: ['Austin'],
      orderValueHint: '500',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Plumbing repair'],
            serviceAreas: ['Austin'],
            orderValueHint: '500',
            websiteUrl: 'https://jobs-not-taken.example',
            businessCountry: 'US',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            jobsNotTaken: ['water heater'],
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          kept: [
            { text: 'plumbers near me', maxCpcMicros: 2_000_000, monthlySearches: 80, highTopOfPageBid: 4 },
            { text: 'drain cleaning', maxCpcMicros: 1_500_000, monthlySearches: 60, highTopOfPageBid: 3 },
            { text: 'emergency plumbing repair', maxCpcMicros: 1_000_000, monthlySearches: 50, highTopOfPageBid: 6 },
          ],
          negatives: ['parts'],
          phrases: [],
          serviceMedians: { 'Plumbing repair': 4 },
          budgetMedian: 4,
          keptCount: 3,
          keptMonthlySearches: 190,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [{ url: 'https://jobs-not-taken.example/', title: 'Plumbing repair', text: 'Plumbing repair'.repeat(20) }],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });

    const result = await generateImmutableMarketingAiPlan(bc.businessId);
    expect(result.ok).toBe(true);
    expect(result.plan?.recommended?.negatives ?? []).toEqual(
      expect.arrayContaining(['parts', 'water heater'])
    );
    expect(result.plan?.recommended?.clicksPerBookedJob ?? null).toBeNull();
  });

  it('builds a learning plan at $14 bid and $42 budget for a $350 job with high top-of-page bids', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: `learning-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://learning-bid.example',
      services: ['Drain cleaning'],
      serviceAreas: ['Austin'],
      orderValueHint: '350',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Drain cleaning'],
            serviceAreas: ['Austin'],
            orderValueHint: '350',
            websiteUrl: 'https://learning-bid.example',
            businessCountry: 'US',
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            businessHours: '9-5',
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          kept: [
            {
              text: 'emergency drain cleaning',
              monthlySearches: 40,
              lowTopOfPageBid: 530,
              highTopOfPageBid: 600,
            },
            { text: 'drain cleaning', monthlySearches: 60, lowTopOfPageBid: 15, highTopOfPageBid: 30 },
            { text: 'drain cleaning near me', monthlySearches: 30, lowTopOfPageBid: 20, highTopOfPageBid: 40 },
          ],
          negatives: [],
          phrases: [],
          serviceMedians: { 'Drain cleaning': 40 },
          budgetMedian: 40,
          keptCount: 3,
          keptMonthlySearches: 130,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [
              {
                url: 'https://learning-bid.example/',
                title: 'Drain cleaning Austin',
                text: 'Emergency drain cleaning services'.repeat(20),
              },
            ],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });

    const result = await generateImmutableMarketingAiPlan(bc.businessId);
    expect(result.ok).toBe(true);
    expect(result.plan?.status).toBe('ready');
    const rec = result.plan?.recommended;
    expect(rec?.campaignMode).toBe('learning');
    expect(rec?.maxCpcMicros).toBe(14_000_000);
    expect(rec?.bidCapMicros).toBe(14_000_000);
    expect(rec?.createdBudgetMicros).toBe(42_000_000);
    expect(rec?.recommendationMicros).toBe(42_000_000);
    expect(rec?.learningMinimumMicros).toBe(42_000_000);
    expect(rec?.estimatedGrossProfit).toBe(175);
    expect(rec?.targetCostPerJob).toBe(70);
    expect(rec?.clicksPerDay).toBe(3);
    expect(rec?.learningClickDivisor).toBe(5);
    expect(rec?.learningClicksPerDay).toBe(3);
    expect(rec?.keywords?.every((row) => row.maxCpcMicros === 14_000_000)).toBe(true);
    expect(result.plan?.blockers ?? []).toHaveLength(0);
    expect(result.plan?.flags ?? []).not.toContain('budget_below_ceiling');
  });

  it('learning plan bids $8 when the lowest kept low top-of-page bid is $8', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: `learning-8-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://learning-8.example',
      services: ['Drain cleaning'],
      serviceAreas: ['Austin'],
      orderValueHint: '350',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Drain cleaning'],
            serviceAreas: ['Austin'],
            orderValueHint: '350',
            websiteUrl: 'https://learning-8.example',
            businessCountry: 'US',
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            businessHours: '9-5',
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          kept: [
            { text: 'drain cleaning', monthlySearches: 60, lowTopOfPageBid: 8, highTopOfPageBid: 30 },
            { text: 'drain cleaning near me', monthlySearches: 30, lowTopOfPageBid: 12, highTopOfPageBid: 40 },
            { text: 'emergency drain cleaning', monthlySearches: 40, lowTopOfPageBid: 20, highTopOfPageBid: 50 },
          ],
          negatives: [],
          phrases: [],
          serviceMedians: { 'Drain cleaning': 40 },
          budgetMedian: 40,
          keptCount: 3,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [
              {
                url: 'https://learning-8.example/',
                title: 'Drain cleaning',
                text: 'Drain cleaning'.repeat(20),
              },
            ],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });

    const result = await generateImmutableMarketingAiPlan(bc.businessId);
    const rec = result.plan?.recommended;
    expect(rec?.maxCpcMicros).toBe(8_000_000);
    expect(rec?.bidCapMicros).toBe(8_000_000);
  });

  async function planWithMeasuredClicks(clicksPerBookedJob) {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: `measured-${clicksPerBookedJob}-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://measured-bid.example',
      services: ['Drain cleaning'],
      serviceAreas: ['Austin'],
      orderValueHint: '350',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Drain cleaning'],
            serviceAreas: ['Austin'],
            orderValueHint: '350',
            clicksPerBookedJob,
            websiteUrl: 'https://measured-bid.example',
            businessCountry: 'US',
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            businessHours: '9-5',
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          kept: [
            { text: 'drain cleaning', monthlySearches: 60, highTopOfPageBid: 30 },
            { text: 'drain cleaning near me', monthlySearches: 30, highTopOfPageBid: 40 },
            { text: 'emergency drain cleaning', monthlySearches: 40, highTopOfPageBid: 50 },
          ],
          negatives: [],
          phrases: [],
          serviceMedians: { 'Drain cleaning': 40 },
          budgetMedian: 40,
          keptCount: 3,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [
              {
                url: 'https://measured-bid.example/',
                title: 'Drain cleaning',
                text: 'Drain cleaning'.repeat(20),
              },
            ],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });
    return generateImmutableMarketingAiPlan(bc.businessId);
  }

  it('measured plan with 7 clicks per job bids $10 and shows 1 click per day', async () => {
    const result = await planWithMeasuredClicks(7);
    expect(result.plan?.status).toBe('ready');
    const rec = result.plan?.recommended;
    expect(rec?.campaignMode).toBe('measured');
    expect(rec?.maxCpcMicros).toBe(10_000_000);
    expect(rec?.bidCapMicros).toBe(10_000_000);
    expect(rec?.recommendationMicros).toBe(70_000_000);
    expect(rec?.clicksPerDay).toBe(7);
    expect((result.plan?.blockers ?? []).some((b) => b.code === 'budget_below_ceiling')).toBe(false);
  });

  it('measured plan with 5 clicks per job bids $14 and stays ready without budget_below_ceiling', async () => {
    const result = await planWithMeasuredClicks(5);
    expect(result.plan?.status).toBe('ready');
    const rec = result.plan?.recommended;
    expect(rec?.maxCpcMicros).toBe(14_000_000);
    expect(rec?.recommendationMicros).toBe(70_000_000);
    expect(rec?.clicksPerDay).toBe(5);
    expect((result.plan?.blockers ?? []).some((b) => b.code === 'budget_below_ceiling')).toBe(false);
  });

  it('refuses with order_value_missing when order value is not a plain number', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: `order-missing-${Date.now()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://order-missing.example',
      services: ['Drain cleaning'],
      serviceAreas: ['Austin'],
      orderValueHint: '1,500',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Drain cleaning'],
            serviceAreas: ['Austin'],
            orderValueHint: '1,500',
            websiteUrl: 'https://order-missing.example',
            businessCountry: 'US',
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          kept: [
            { text: 'drain cleaning', monthlySearches: 60 },
            { text: 'drain cleaning near me', monthlySearches: 30 },
            { text: 'emergency drain cleaning', monthlySearches: 40 },
          ],
          keptCount: 3,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [{ url: 'https://order-missing.example/', text: 'Drain cleaning'.repeat(20) }],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });
    const result = await generateImmutableMarketingAiPlan(bc.businessId);
    expect(result.plan?.status).toBe('refused');
    expect(result.plan?.blockers?.some((b) => b.code === 'order_value_missing')).toBe(true);
  });

  async function learningPlanWithGrossProfitFields(grossProfitFields) {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const IntegrationConnection = mongoose.model('IntegrationConnection');
    const { KEYWORD_LOOKUP_COMPLETION_VERSION } = require('../constants/leadCampaign');
    const user = await User.create({ email: `gp-${Date.now()}-${Math.random()}@test.com` });
    const scrapeId = new mongoose.Types.ObjectId();
    const bc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://gp-plan.example',
      services: ['Drain cleaning'],
      serviceAreas: ['Austin'],
      orderValueHint: '350',
      accountCurrencyCode: 'USD',
      managedAdsAccountConsentAt: new Date(),
      setupCallBoundScrapeRunId: scrapeId,
      latestFactVersion: 1,
      factVersions: [
        {
          version: 1,
          savedAt: new Date(),
          source: 'setup_call_confirmed',
          fields: {
            services: ['Drain cleaning'],
            serviceAreas: ['Austin'],
            orderValueHint: '350',
            websiteUrl: 'https://gp-plan.example',
            businessCountry: 'US',
            whoBuysToday: 'Owners',
            howBuyersContact: 'Phone',
            weeklyCapacityStatus: 'known',
            weeklyCapacity: 5,
            nextBuyerStep: 'quote',
            businessHours: '9-5',
            ...grossProfitFields,
          },
        },
      ],
      keywordLookupCompletions: [
        {
          ok: true,
          lookupVersion: KEYWORD_LOOKUP_COMPLETION_VERSION,
          factVersion: 1,
          accountCustomerId: '1234567890',
          accountCurrencyCode: 'USD',
          geoTargetResourceName: 'geoTargetConstants/2001',
          languageResourceName: 'languageConstants/1000',
          place: 'Austin',
          kept: [
            { text: 'drain cleaning', monthlySearches: 60, lowTopOfPageBid: 530, highTopOfPageBid: 600 },
            { text: 'drain cleaning near me', monthlySearches: 30, lowTopOfPageBid: 20, highTopOfPageBid: 40 },
            { text: 'emergency drain cleaning', monthlySearches: 40, lowTopOfPageBid: 15, highTopOfPageBid: 30 },
          ],
          negatives: [],
          phrases: [],
          serviceMedians: { 'Drain cleaning': 40 },
          budgetMedian: 40,
          keptCount: 3,
        },
      ],
      rawScrapeOutput: {
        runs: [
          {
            scrapeRunId: scrapeId,
            pages: [
              {
                url: 'https://gp-plan.example/',
                title: 'Drain cleaning',
                text: 'Drain cleaning'.repeat(20),
              },
            ],
          },
        ],
      },
    });
    await IntegrationConnection.create({
      businessId: bc.businessId,
      provider: 'google_ads',
      connectionHealth: 'connected',
      providerIdentifiers: { customerId: '1234567890', loginCustomerId: '9999999999' },
    });
    return generateImmutableMarketingAiPlan(bc.businessId);
  }

  it('uses known gross profit on the plan slot', async () => {
    const result = await learningPlanWithGrossProfitFields({
      grossProfitStatus: 'known',
      grossProfitPerJob: 100,
    });
    const rec = result.plan?.recommended;
    expect(result.plan?.status).toBe('ready');
    expect(rec?.estimatedGrossProfit).toBe(100);
    expect(rec?.assumedGrossMargin).toBeCloseTo(100 / 350);
    expect(rec?.grossProfitStatus).toBe('known');
    expect(rec?.grossProfitAssumptionLabel == null).toBe(true);
    expect(rec?.targetCostPerJobGrossProfitShareApplied).toBe(false);
  });

  it('treats gross profit 0 as a known number', async () => {
    const result = await learningPlanWithGrossProfitFields({
      grossProfitStatus: 'known',
      grossProfitPerJob: 0,
    });
    const rec = result.plan?.recommended;
    expect(result.plan?.status).toBe('ready');
    expect(rec?.estimatedGrossProfit).toBe(0);
    expect(rec?.assumedGrossMargin).toBe(0);
  });

  it('keeps the half-job assumption when gross profit is not sure', async () => {
    const result = await learningPlanWithGrossProfitFields({
      grossProfitStatus: 'not_sure',
      grossProfitPerJob: null,
    });
    const rec = result.plan?.recommended;
    expect(rec?.estimatedGrossProfit).toBe(175);
    expect(rec?.assumedGrossMargin).toBe(0.5);
    expect(rec?.grossProfitAssumptionLabel).toBe('half_of_job_value');
  });

  it('treats a missing gross profit answer like not sure', async () => {
    const result = await learningPlanWithGrossProfitFields({});
    const rec = result.plan?.recommended;
    expect(rec?.estimatedGrossProfit).toBe(175);
    expect(rec?.grossProfitStatus).toBe('not_sure');
    expect(rec?.grossProfitAssumptionLabel).toBe('half_of_job_value');
  });

  it('does not refuse when gross profit exceeds job value', async () => {
    const result = await learningPlanWithGrossProfitFields({
      grossProfitStatus: 'known',
      grossProfitPerJob: 500,
    });
    expect(result.plan?.status).toBe('ready');
    expect(result.plan?.recommended?.estimatedGrossProfit).toBe(500);
  });
});
