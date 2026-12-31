const mongoose = require('mongoose');

/**
 * Canonical confirmed business inputs; never overwrite from scrape without user confirmation.
 * Tenant key is `businessId` (stable across integrations and referenced by other collections).
 * @see mvp_implementation_plan.md → Database Architecture Strategy (`BusinessContext`).
 *
 * @typedef {object} ConversionStrategy
 * @property {'calls'|'forms'|'both'} resolvedPrimaryGoal
 * @property {ConversionSlotRequirement[]} requiredSlots
 * @property {'scrape_goals'|'user_confirmed_goals'|'default'} derivedFrom
 * @property {string} derivedAt — ISO timestamp
 *
 * @typedef {object} ConversionSlotRequirement
 * @property {string} slot — 'call' | 'form'
 * @property {string} logicalCategory
 * @property {boolean} required
 * @property {'existing'|'create'|'pending'} resolution — filled later by the manage step
 * @property {string|null} externalId — filled when resolved
 * @property {string|null} resourceName — filled when resolved
 */
const businessContextSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      unique: true,
      default: () => new mongoose.Types.ObjectId(),
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: 'Org', index: true },
    websiteUrl: { type: String, trim: true },
    businessName: { type: String, trim: true },
    industry: { type: String, trim: true },
    services: [{ type: String, trim: true }],
    serviceAreas: [{ type: String, trim: true }],
    /** Cities seen during guest demo preview — not ad locations until confirmed separately. */
    previewCities: [{ type: String, trim: true }],
    contactMethods: { type: mongoose.Schema.Types.Mixed, default: undefined },
    audienceSignals: { type: mongoose.Schema.Types.Mixed, default: undefined },
    goals: { type: mongoose.Schema.Types.Mixed, default: undefined },
    /** Derived conversion strategy — populated by goal-to-ads mapping, never by user directly. */
    conversionStrategy: { type: mongoose.Schema.Types.Mixed, default: undefined },
    differentiators: { type: String, trim: true },
    orderValueHint: { type: String, trim: true },
    /** User-confirmed thank-you / confirmation page URL path(s) for GTM form conversion triggers. */
    thankYouUrls: [{ type: String, trim: true }],
    /** Frozen slug5-id6 key set at first context confirm; used for deterministic Ads/GTM resource names. */
    nameKey: { type: String, trim: true },
    /** SUSO Step 0 — internal business foundation (versioned). */
    uvp: { type: String, trim: true },
    /** { competitors: [{ name, differentiation? }], differentiationAngle? } */
    competitorLandscape: { type: mongoose.Schema.Types.Mixed, default: undefined },
    businessScope: {
      type: String,
      enum: ['local_service', 'regional', 'national_online'],
      trim: true,
    },
    valueComplexity: {
      type: String,
      enum: [
        'low_value_low_complexity',
        'low_value_high_complexity',
        'high_value_low_complexity',
        'high_value_high_complexity',
      ],
      trim: true,
    },
    /** User-stated budget input for SUSO budget viability gate. */
    budgetTier: {
      type: String,
      enum: ['starter', 'growth', 'scale'],
      trim: true,
    },
    susoVersion: { type: Number, default: 0 },
    susoVersionUpdatedAt: { type: Date },
    /** ISO 3166-1 alpha-2; customer at signup or operator later; drives call-campaign eligibility. */
    businessCountry: { type: String, trim: true, uppercase: true },
    /** Customer-chosen Google Ads account currency at signup (immutable after account create). */
    accountCurrencyCode: {
      type: String,
      enum: ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD'],
      trim: true,
      uppercase: true,
    },
    /** Customer-proposed Google Ads account time zone at signup; confirmed on operator call. */
    accountTimeZone: { type: String, trim: true },
    /** Whether someone can open the business website during the confirmation call. */
    websiteAccessibleDuringCall: { type: Boolean },
    /** When the customer agreed to a Zuggernaut-managed Google Ads account under MCC. */
    managedAdsAccountConsentAt: { type: Date },
    /** When the customer accepted terms and conditions on the business-details step. */
    termsAcceptedAt: { type: Date },
    /** Customer finished the self-serve signup step (distinct from business-questions intake). */
    signupCompletedAt: { type: Date },
    /** Set when the operator completes the confirmation call (distinct from customer context confirm). */
    setupCallConfirmedAt: { type: Date },
    /**
     * Signup scrape run bound at `setup_call_confirmed`; later scrapes must not replace this handoff.
     */
    setupCallBoundScrapeRunId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScrapeRun',
      index: true,
    },
    /** Set when the operator completes at least one fact-check submission. */
    factCheckCompletedAt: { type: Date },
    /** Customer finished the optional Google account-linking step. */
    accountLinksCompletedAt: { type: Date },
    /** Customer finished the business-questions step. */
    questionsCompletedAt: { type: Date },
    /** Intake: who buys today. */
    whoBuysToday: { type: String, trim: true },
    /** Intake: how buyers contact the business today. */
    howBuyersContact: { type: String, trim: true },
    /**
     * Per-field answer provenance: customer | operator | ai_guess.
     * Keys align with intake field names (businessName, services, …).
     */
    intakeFieldSources: { type: mongoose.Schema.Types.Mixed, default: undefined },
    /** Append-only customer intake submissions for operator review. */
    intakeSubmissions: [
      {
        submittedAt: { type: Date, required: true },
        fields: { type: mongoose.Schema.Types.Mixed, required: true },
      },
    ],
    /** Monotonic counter; each fact save appends to factVersions. */
    latestFactVersion: { type: Number, default: 0 },
    /** Append-only fact versions (customer intake, customer confirm, operator fact-check). */
    factVersions: [
      {
        version: { type: Number, required: true },
        savedAt: { type: Date, required: true },
        source: {
          type: String,
          enum: [
            'customer_intake',
            'customer_fact_confirm',
            'operator_fact_check',
            'setup_call_confirmed',
          ],
          required: true,
        },
        fields: { type: mongoose.Schema.Types.Mixed, required: true },
      },
    ],
    /** Raw scrape output — never map into confirmed fields without explicit user save */
    rawScrapeOutput: { type: mongoose.Schema.Types.Mixed, select: false },
    /**
     * Operator confirmation-call workflow (before / during / after call).
     * List status is derived via resolveOperatorListStatus unless needsOperatorFollowUp is set.
     * `call.weeklyCapacity`, `call.weeklyCapacityStatus`, `call.nextBuyerStep`, and `call.businessHours`
     * are operator business-answer fields; frozen on `setup_call_confirmed` fact versions.
     */
    operatorCallWorkflow: { type: mongoose.Schema.Types.Mixed, default: undefined },
    confirmedAt: { type: Date },
    /**
     * Completed Keyword Planner lookups keyed by fact version + Ads account/geo/language.
     * Failures are not persisted; entries are replaced when the same cache key is stored again.
     */
    keywordLookupCompletions: { type: mongoose.Schema.Types.Mixed, default: undefined },
    /**
     * Lookup refusal codes (`no_place`, `no_language`, `no_ads_account`) keyed by fact version + account.
     */
    keywordLookupRefusals: { type: mongoose.Schema.Types.Mixed, default: undefined },
    /**
     * Operator-owned marketing-plan outcomes (e.g. `reconfirmation_required` for `place_not_clear`).
     * Keyed by `${planId}:${reason}`; written once per sent-back plan and reason.
     */
    marketingPlanOperatorOutcomes: { type: mongoose.Schema.Types.Mixed, default: undefined },
    /**
     * Run-scoped read-only Google Ads connection context for private intelligence tests.
     * Tokens are resolved from `connectionBusinessId`; the IntegrationConnection row is not moved.
     */
    intelligenceTestAdsConnectionContext: { type: mongoose.Schema.Types.Mixed, default: undefined },
  },
  { timestamps: true }
);

businessContextSchema.index({ userId: 1, updatedAt: -1 });

module.exports = mongoose.model('BusinessContext', businessContextSchema);
