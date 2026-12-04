const mongoose = require('mongoose');
const { CAMPAIGN_PLAN_STATUS } = require('../constants/enums');
const {
  MARKETING_AI_PLAN_STATUS,
  KEYWORD_LOOKUP_REFUSAL_CODES,
  SUPPORTED_ACCOUNT_CURRENCIES,
  MARKETING_AI_PLAN_BUILD_STATUS,
  MARKETING_AI_PLAN_BUILD_SLOT_STATUS,
  MARKETING_AI_PLAN_BUILD_REFUSAL_CODES,
  MARKETING_AI_PLAN_PROVIDER_OBJECT_TYPES,
  LEAD_CAMPAIGN_SLOTS,
} = require('../constants/leadCampaign');

/**
 * Deterministic Google Ads intent before creation; deployed ids live on `IntegrationArtifact`.
 * @see mvp_implementation_plan.md → Database Architecture Strategy (`CampaignPlan`), Phase 10.
 */
const campaignPlanSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    setupRunId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SetupRun',
      required: true,
    },
    /** Managed MVP slot: recommended | alternative */
    slot: {
      type: String,
      enum: ['recommended', 'alternative'],
      default: 'recommended',
      index: true,
    },
    status: {
      type: String,
      enum: CAMPAIGN_PLAN_STATUS,
      default: 'draft',
      index: true,
    },
    /** Deterministic Ads structure before API calls — shape evolves with AdsAutoCampaignService */
    intent: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    /** Pre-mutate validation results grouped by Ads intent bucket */
    bucketValidation: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({
        campaign: { status: 'pending', issues: [] },
        ad_group: { status: 'pending', issues: [] },
        ad: { status: 'pending', issues: [] },
        keywords: { status: 'pending', issues: [] },
        geo: { status: 'pending', issues: [] },
        conversions: { status: 'pending', issues: [] },
      }),
    },
  },
  { timestamps: true }
);

campaignPlanSchema.index({ setupRunId: 1, slot: 1 }, { unique: true });

/**
 * Phase 4 immutable business and marketing AI plan — distinct from Ads `CampaignPlan` intent rows.
 * @see product_strategy/product/ai-intelligence-layer.md (`write-plan`)
 */
const sourcedCopyLineSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true },
    source: { type: mongoose.Schema.Types.Mixed, required: true },
    maxCpcMicros: { type: Number },
    bidCapMicros: { type: Number },
    high_bid_above_job_share: { type: Boolean },
  },
  { _id: false }
);

const marketingAiPlanSlotSchema = new mongoose.Schema(
  {
    slot: { type: String, enum: ['recommended', 'alternative'], required: true },
    action: { type: String, enum: ['calls', 'forms'], required: true },
    offer: { type: String, trim: true, required: true },
    place: { type: String, trim: true, required: true },
    finalUrl: { type: String, trim: true },
    proofLine: { type: sourcedCopyLineSchema },
    keywords: [sourcedCopyLineSchema],
    headlines: [sourcedCopyLineSchema],
    descriptions: [sourcedCopyLineSchema],
    negatives: [{ type: String, trim: true }],
    geoTargetResourceName: { type: String, trim: true },
    languageResourceName: { type: String, trim: true },
    createdBudgetMicros: { type: Number, required: true },
    recommendationMicros: { type: Number },
    recommendationDisplayAmount: { type: String, trim: true },
    learningMinimumMicros: { type: Number },
    learningMinimumDisplayAmount: { type: String, trim: true },
    bidCapMicros: { type: Number },
    maxCpcMicros: { type: Number },
    campaignMode: { type: String, enum: ['learning', 'measured'], trim: true },
    jobValue: { type: Number },
    grossProfitStatus: { type: String, enum: ['known', 'not_sure'], trim: true },
    grossProfitAssumptionLabel: { type: String, trim: true },
    assumedGrossMargin: { type: Number },
    estimatedGrossProfit: { type: Number },
    targetCostPerJob: { type: Number },
    targetCostPerJobGrossProfitShareApplied: { type: Boolean },
    clicksPerDay: { type: Number },
    learningClickDivisor: { type: Number },
    learningClicksPerDay: { type: Number },
  },
  { _id: false }
);

const marketingAiPlanSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: MARKETING_AI_PLAN_STATUS,
      required: true,
      index: true,
    },
    /** SHA-256 of the frozen-input tuple — identical retries return this row. */
    frozenInputKey: { type: String, required: true, trim: true },
    frozenInputs: { type: mongoose.Schema.Types.Mixed, required: true },
    factVersion: { type: Number, required: true, index: true },
    boundScrapeRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScrapeRun' },
    keywordLookupKey: { type: String, trim: true },
    lookupRefusalCode: {
      type: String,
      enum: KEYWORD_LOOKUP_REFUSAL_CODES,
    },
    accountCustomerId: { type: String, trim: true },
    accountCurrencyCode: {
      type: String,
      enum: SUPPORTED_ACCOUNT_CURRENCIES,
      trim: true,
      uppercase: true,
    },
    planTier: { type: String, trim: true },
    combinedCeilingMicros: { type: Number },
    pageCheckedAt: { type: Date },
    parentPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'MarketingAiPlan' },
    sendBackReason: { type: String, trim: true },
    sendBackAt: { type: Date },
    acceptedAt: { type: Date },
    rewriteCorrections: { type: mongoose.Schema.Types.Mixed },
    reviewerInputs: { type: mongoose.Schema.Types.Mixed },
    /** Per-slot Google Ads read-back comparison when status is `internal_review`. */
    readBackBySlot: { type: mongoose.Schema.Types.Mixed },
    /** Set when write-plan rejects a same-fact rewrite scope (operator-owned `sent_back`). */
    sendBackScopeViolationAt: { type: Date },
    flags: [{ type: String, trim: true }],
    blockers: [
      {
        code: { type: String, trim: true, required: true },
        owner: { type: String, enum: ['operator', 'customer'], default: 'operator' },
        message: { type: String, trim: true },
      },
    ],
    recommended: { type: marketingAiPlanSlotSchema },
    alternative: { type: marketingAiPlanSlotSchema },
    strategyTrace: { type: mongoose.Schema.Types.Mixed },
    staleReasons: [{ type: String, trim: true }],
    staleComparedAt: { type: Date },
  },
  { timestamps: true }
);

marketingAiPlanSchema.index({ businessId: 1, frozenInputKey: 1 }, { unique: true });
marketingAiPlanSchema.index({ businessId: 1, factVersion: 1, createdAt: -1 });

const marketingAiPlanBuildSlotSchema = new mongoose.Schema(
  {
    slot: { type: String, enum: ['recommended', 'alternative'], required: true },
    status: { type: String, enum: MARKETING_AI_PLAN_BUILD_SLOT_STATUS, default: 'pending' },
    attemptCount: { type: Number, default: 0 },
    campaignResourceName: { type: String, trim: true },
    budgetResourceName: { type: String, trim: true },
    readBack: { type: mongoose.Schema.Types.Mixed },
    readBackMismatches: { type: mongoose.Schema.Types.Mixed },
    active: { type: Boolean, default: false },
    lastError: { type: String, trim: true },
    reconciledAt: { type: Date },
    readBackAt: { type: Date },
    /** `campaign-stop-watch` — locked before turn-on; counts from `stopWatchFirstEnabledAt`. */
    stopWatchClickThreshold: { type: Number },
    stopWatchSpendThresholdAmount: { type: Number },
    stopWatchSpendThresholdLockedAt: { type: Date },
    stopWatchJobLedger: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    stopWatchFirstEnabledAt: { type: Date },
    stopWatchThresholdCrossedOnDay: { type: String, trim: true },
    stopWatchPauseClaim: { type: mongoose.Schema.Types.Mixed },
    /** Legacy single report; prefer `stopWatchReports`. */
    stopWatchReport: { type: mongoose.Schema.Types.Mixed },
    stopWatchReports: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    stopWatchLiveStatusLines: {
      type: [
        {
          status: { type: String, trim: true, required: true },
          recordedAt: { type: Date, required: true },
        },
      ],
      default: undefined,
    },
    shownClicksPerMarkedJob: { type: Number },
    stopWatchLearnedClickMinimum: { type: Number },
    stopWatchLearnedSpendMinimum: { type: Number },
    stopWatchLearnedJobMinimum: { type: Number },
  },
  { _id: false }
);

const marketingAiPlanStartGateSlotSchema = new mongoose.Schema(
  {
    slot: { type: String, enum: ['recommended', 'alternative'], required: true },
    campaignResourceName: { type: String, trim: true, required: true },
    budgetResourceName: { type: String, trim: true, required: true },
    createdBudgetMicros: { type: Number, required: true },
    recommendationMicros: { type: Number },
    displayedRecommendationMicros: { type: Number },
    cappedByPlanCeiling: { type: Boolean },
    learningMinimumMicros: { type: Number },
    floorMicros: { type: Number },
    planCeilingMicros: { type: Number },
  },
  { _id: false }
);

/**
 * Google Ads build state for an accepted marketing AI plan — separate from plan status.
 */
const marketingAiPlanBuildSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MarketingAiPlan',
      required: true,
      unique: true,
      index: true,
    },
    status: {
      type: String,
      enum: MARKETING_AI_PLAN_BUILD_STATUS,
      default: 'pending',
      index: true,
    },
    claimId: { type: String, trim: true },
    claimExpiresAt: { type: Date },
    attemptCount: { type: Number, default: 0 },
    escalatedAt: { type: Date },
    refusalCode: { type: String, enum: MARKETING_AI_PLAN_BUILD_REFUSAL_CODES },
    refusalMessage: { type: String, trim: true },
    slots: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    startGate: {
      planId: { type: mongoose.Schema.Types.ObjectId, ref: 'MarketingAiPlan' },
      slots: [marketingAiPlanStartGateSlotSchema],
      recordedAt: { type: Date },
    },
    lastOutcome: { type: String, trim: true },
    lastRunAt: { type: Date },
  },
  { timestamps: true }
);

marketingAiPlanBuildSchema.index({ businessId: 1, status: 1, updatedAt: -1 });

/**
 * Slot-owned Google Ads provider resource names for marketing AI plan builds.
 */
const marketingAiPlanProviderIdSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MarketingAiPlan',
      required: true,
      index: true,
    },
    campaignSlot: {
      type: String,
      enum: LEAD_CAMPAIGN_SLOTS,
      required: true,
    },
    accountCustomerId: { type: String, trim: true, required: true },
    objectType: {
      type: String,
      enum: MARKETING_AI_PLAN_PROVIDER_OBJECT_TYPES,
      required: true,
    },
    objectSubKey: { type: String, trim: true, default: '' },
    resourceName: { type: String, trim: true, required: true },
  },
  { timestamps: true }
);

marketingAiPlanProviderIdSchema.index(
  { planId: 1, campaignSlot: 1, objectType: 1, objectSubKey: 1 },
  { unique: true }
);
marketingAiPlanProviderIdSchema.index({ businessId: 1, accountCustomerId: 1, campaignSlot: 1 });

const intelligenceTestRunStepSchema = new mongoose.Schema(
  {
    runId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'IntelligenceTestRun',
      required: true,
      index: true,
    },
    ordinal: { type: Number, required: true },
    name: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['running', 'succeeded', 'failed', 'skipped'],
      required: true,
    },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    result: { type: mongoose.Schema.Types.Mixed },
    code: { type: String, trim: true },
  },
  { timestamps: true }
);

intelligenceTestRunStepSchema.index({ runId: 1, ordinal: 1 }, { unique: true });

const intelligenceTestRunSchema = new mongoose.Schema(
  {
    adminUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    state: {
      type: String,
      enum: ['running', 'finished', 'stopped', 'interrupted'],
      required: true,
      default: 'running',
      index: true,
    },
    startedAt: { type: Date, required: true, default: () => new Date() },
    endedAt: { type: Date },
    formInputs: { type: mongoose.Schema.Types.Mixed, required: true },
    planLevel: {
      type: String,
      enum: ['starter', 'middle', 'top'],
      required: true,
    },
    testBusinessId: {
      type: mongoose.Schema.Types.ObjectId,
      index: true,
    },
    googleAdsConnectionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'IntegrationConnection',
    },
    googleAdsConnectionBusinessId: {
      type: mongoose.Schema.Types.ObjectId,
    },
    stopStep: { type: String, trim: true },
    stopCode: { type: String, trim: true },
    lookupOutcome: {
      type: String,
      enum: ['succeeded', 'refused'],
    },
    lookupRefusalCode: { type: String, trim: true },
    connectionContextCleanupError: { type: String, trim: true },
  },
  { timestamps: true }
);

intelligenceTestRunSchema.index(
  { state: 1 },
  {
    unique: true,
    name: 'uniq_intelligence_test_running',
    partialFilterExpression: { state: 'running' },
  }
);

intelligenceTestRunSchema.index({ createdAt: -1 });

const CampaignPlan = mongoose.model('CampaignPlan', campaignPlanSchema);
const MarketingAiPlan = mongoose.model('MarketingAiPlan', marketingAiPlanSchema);
const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild', marketingAiPlanBuildSchema);
const MarketingAiPlanProviderId = mongoose.model(
  'MarketingAiPlanProviderId',
  marketingAiPlanProviderIdSchema
);
const IntelligenceTestRun = mongoose.model('IntelligenceTestRun', intelligenceTestRunSchema);
const IntelligenceTestRunStep = mongoose.model('IntelligenceTestRunStep', intelligenceTestRunStepSchema);

module.exports = CampaignPlan;
module.exports.MarketingAiPlan = MarketingAiPlan;
module.exports.MarketingAiPlanBuild = MarketingAiPlanBuild;
module.exports.MarketingAiPlanProviderId = MarketingAiPlanProviderId;
module.exports.IntelligenceTestRun = IntelligenceTestRun;
module.exports.IntelligenceTestRunStep = IntelligenceTestRunStep;
