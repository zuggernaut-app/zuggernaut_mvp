'use strict';

const mongoose = require('mongoose');
const { SETUP_STEP_NAMES } = require('../constants/setupWorkflow');

jest.mock('../services/integrations/googleAdsCampaignClient', () => ({
  getAdsCampaignLiveState: jest.fn(),
}));

jest.mock('../services/integrations/googleAdsReportClient', () => ({
  fetchAdPolicyStatus: jest.fn(),
  fetchCampaignClicksAndSpendSinceDate: jest.fn(),
  fetchCampaignCallReportCountsSince: jest.fn(),
  fetchCampaignStopWatchCallCheckRead: jest.fn(),
  fetchCustomerAccountStatus: jest.fn(),
  normalizeGaqlDateSegment: (value) => String(value).slice(0, 10),
}));

jest.mock('../services/capabilities/setupReadyConnectionService', () => ({
  requireSetupReadyConnection: jest.fn(),
}));

const { getAdsCampaignLiveState } = require('../services/integrations/googleAdsCampaignClient');
const {
  fetchCampaignClicksAndSpendSinceDate,
  fetchCampaignCallReportCountsSince,
  fetchCampaignStopWatchCallCheckRead,
  fetchCustomerAccountStatus,
} = require('../services/integrations/googleAdsReportClient');
const { requireSetupReadyConnection } = require('../services/capabilities/setupReadyConnectionService');

const {
  resolveFormTrackingStatus,
  resolveCallTrackingStatus,
  isCallDurationSatisfied,
  decideCampaignStopWatch,
  lockCampaignStopWatchThresholdsForResource,
  getStopWatchReports,
  stopWatchReportAlreadyStored,
  countOwnerJobMarks,
  mustStayOnLearningCampaignMode,
  assertCampaignEnableNotBlockedByStopWatch,
  runCampaignStopWatchForBuildSlot,
} = require('../services/capabilities/leadCampaignTrackingService');
const {
  stripMarketingAiPlanBuildForCustomer,
  resolveAdminCampaignMonitoring,
} = require('../services/capabilities/leadCampaignManagementService');

describe('leadCampaignTrackingService', () => {
  it('marks form tracking passed only when the latest completed verification step succeeded', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const SetupRun = mongoose.model('SetupRun');
    const SetupStepExecution = mongoose.model('SetupStepExecution');

    const user = await User.create({ email: 'tracking-form@test.com' });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Track Co',
      websiteUrl: 'https://track.example',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      goals: { primary: 'forms' },
    });
    const run = await SetupRun.create({ businessId: bc.businessId, status: 'SUCCEEDED' });

    await SetupStepExecution.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      stepName: SETUP_STEP_NAMES.STRUCTURAL_VERIFICATION,
      status: 'skipped',
      endedAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    const skipped = await resolveFormTrackingStatus(bc.businessId);
    expect(skipped.status).toBe('failed');

    await SetupStepExecution.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      stepName: SETUP_STEP_NAMES.STRUCTURAL_VERIFICATION,
      status: 'success',
      endedAt: new Date('2026-01-02T00:00:00.000Z'),
    });

    const passed = await resolveFormTrackingStatus(bc.businessId);
    expect(passed.status).toBe('passed');
  });

  it('returns not_checked when no completed verification step exists', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');

    const user = await User.create({ email: 'tracking-none@test.com' });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'No Verify Co',
      websiteUrl: 'https://noverify.example',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      goals: { primary: 'forms' },
    });

    const status = await resolveFormTrackingStatus(bc.businessId);
    expect(status.status).toBe('not_checked');
  });

  it('marks call tracking passed when conversion duration and call asset are present', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const IntegrationArtifact = mongoose.model('IntegrationArtifact');

    const user = await User.create({ email: 'tracking-call@test.com' });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Call Track Co',
      websiteUrl: 'https://calltrack.example',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      goals: { primary: 'calls' },
    });

    await IntegrationArtifact.create({
      setupRunId: new mongoose.Types.ObjectId(),
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_conversion_action',
      externalId: '1001',
      idempotencyKey: `catalog-call-${bc.businessId}`,
      metadata: {
        logicalCategory: 'call',
        resourceName: 'customers/123/conversionActions/1001',
        phoneCallDurationSeconds: 60,
      },
    });

    await IntegrationArtifact.create({
      setupRunId: new mongoose.Types.ObjectId(),
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_asset_call',
      externalId: 'customers/123/assets/call1',
      idempotencyKey: `call-asset-${bc.businessId}`,
      metadata: {
        slot: 'recommended',
        conversionActionResourceName: 'customers/123/conversionActions/1001',
      },
    });

    const status = await resolveCallTrackingStatus(bc.businessId, 'recommended');
    expect(status.status).toBe('passed');
  });

  it('marks call tracking failed when call asset is missing', async () => {
    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const IntegrationArtifact = mongoose.model('IntegrationArtifact');

    const user = await User.create({ email: 'tracking-call-missing@test.com' });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Missing Asset Co',
      websiteUrl: 'https://missing.example',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      goals: { primary: 'calls' },
    });

    await IntegrationArtifact.create({
      setupRunId: new mongoose.Types.ObjectId(),
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_conversion_action',
      externalId: '1001',
      idempotencyKey: `catalog-call-missing-${bc.businessId}`,
      metadata: {
        logicalCategory: 'call',
        resourceName: 'customers/123/conversionActions/1001',
        phoneCallDurationSeconds: 60,
      },
    });

    const status = await resolveCallTrackingStatus(bc.businessId, 'recommended');
    expect(status.status).toBe('failed');
  });

  it('evaluates call duration threshold via phoneCallDurationSeconds', () => {
    expect(isCallDurationSatisfied({ phoneCallDurationSeconds: 60 })).toBe(true);
    expect(isCallDurationSatisfied({ phoneCallDurationSeconds: 30 })).toBe(false);
    expect(isCallDurationSatisfied({})).toBe(false);
  });
});

describe('campaign stop watch decision', () => {
  const base = {
    callCheckReadStatus: 'passed',
    customerSuspended: false,
    adApproved: true,
    countedCalls: 0,
    shorterCalls: 0,
    clicks: 0,
    spendAmount: 0,
    clickThreshold: 25,
    spendThresholdAmount: 140,
    thresholdCrossedOnDay: null,
    dataThroughDay: '2026-01-05',
    dataThroughAt: '2026-01-05T12:00:00.000Z',
    existingReport: null,
    viabilityWarningContext: null,
  };

  it('reports call check unconfirmed without stop rule', () => {
    const decision = decideCampaignStopWatch({
      ...base,
      callCheckReadStatus: 'unconfirmed',
      clicks: 25,
    });
    expect(decision.recommendation).toBe('call_check_could_not_be_confirmed');
    expect(decision.storeReport).toBe(true);
    expect(decision.pause).toBe(false);
  });

  it('recommends learning cannot happen when suspended without pausing', () => {
    const decision = decideCampaignStopWatch({
      ...base,
      customerSuspended: true,
      clicks: 30,
      spendAmount: 200,
    });
    expect(decision.recommendation).toBe('learning_cannot_happen');
    expect(decision.pause).toBe(false);
  });

  it('does not pause on the first pull that crosses spend threshold', () => {
    const first = decideCampaignStopWatch({
      ...base,
      spendAmount: 150,
      clicks: 12,
    });
    expect(first.recommendation).toBe('keep_running');
    expect(first.pause).toBe(false);
    expect(first.updateThresholdCrossedOnDay).toBe('2026-01-05');

    const second = decideCampaignStopWatch({
      ...base,
      spendAmount: 150,
      clicks: 12,
      thresholdCrossedOnDay: '2026-01-05',
      dataThroughDay: '2026-01-06',
    });
    expect(second.recommendation).toBe('stop_rule');
    expect(second.pause).toBe(false);
    expect(second.trigger).toBe('spend');
  });

  it('keeps running under thresholds without storing a report', () => {
    const decision = decideCampaignStopWatch({
      ...base,
      clicks: 10,
      spendAmount: 50,
    });
    expect(decision.recommendation).toBe('keep_running');
    expect(decision.storeReport).toBe(false);
  });

  it('returns the same recommendation for identical inputs', () => {
    const input = {
      ...base,
      clicks: 30,
      spendAmount: 200,
      thresholdCrossedOnDay: '2026-01-04',
      dataThroughDay: '2026-01-06',
    };
    const a = decideCampaignStopWatch(input);
    const b = decideCampaignStopWatch(input);
    expect(a).toEqual(b);
  });

  it('locks stop-watch thresholds from targetCostPerJob on the plan slot', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const MarketingAiPlan = mongoose.model('MarketingAiPlan');
    const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild');

    const user = await User.create({ email: `stop-watch-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Stop Watch Co',
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'built',
      frozenInputKey: `sw-${Date.now()}`,
      frozenInputs: {},
      factVersion: 1,
      recommended: {
        slot: 'recommended',
        action: 'calls',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 10_000_000,
        targetCostPerJob: 70,
      },
    });
    const campaignResourceName = 'customers/1234567890/campaigns/77';
    await MarketingAiPlanBuild.create({
      businessId: bc.businessId,
      planId: plan._id,
      status: 'built',
      slots: {
        recommended: {
          slot: 'recommended',
          status: 'readback_ok',
          campaignResourceName,
        },
      },
    });

    const locked = await lockCampaignStopWatchThresholdsForResource(bc.businessId, campaignResourceName);
    expect(locked.locked).toBe(true);
    expect(locked.spendThresholdAmount).toBe(140);
    expect(locked.clickThreshold).toBe(25);

    const build = await MarketingAiPlanBuild.findOne({ planId: plan._id }).lean();
    expect(build.slots.recommended.stopWatchJobLedger).toEqual([]);
  });
});

describe('campaign watch mode', () => {
  const campaignResourceName = 'customers/1234567890/campaigns/99';

  function defaultGoogleMocks() {
    getAdsCampaignLiveState.mockResolvedValue({ status: 'ENABLED' });
    requireSetupReadyConnection.mockResolvedValue({ customerId: '1234567890' });
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValue({ clicks: 10, costMicros: 50_000_000 });
    fetchCampaignCallReportCountsSince.mockResolvedValue({ countedCalls: 0, shorterCalls: 0 });
    fetchCampaignStopWatchCallCheckRead.mockResolvedValue({ readStatus: 'passed' });
    fetchCustomerAccountStatus.mockResolvedValue({ status: 'ENABLED' });
  }

  async function createBuiltSlot(overrides = {}) {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const MarketingAiPlan = mongoose.model('MarketingAiPlan');
    const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild');

    const user = await User.create({ email: `watch-${Date.now()}-${Math.random()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Watch Co',
    });
    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'built',
      frozenInputKey: `watch-${Date.now()}`,
      frozenInputs: {},
      factVersion: 1,
      recommended: {
        slot: 'recommended',
        action: 'calls',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 10_000_000,
        targetCostPerJob: 70,
        campaignMode: 'measured',
        ...overrides.planSlot,
      },
    });
    await MarketingAiPlanBuild.create({
      businessId: bc.businessId,
      planId: plan._id,
      status: 'built',
      slots: {
        recommended: {
          slot: 'recommended',
          status: 'readback_ok',
          campaignResourceName,
          stopWatchFirstEnabledAt: new Date('2026-01-01T00:00:00.000Z'),
          stopWatchClickThreshold: 25,
          stopWatchSpendThresholdAmount: 140,
          ...overrides.buildSlot,
        },
      },
    });

    return { bc, plan };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    defaultGoogleMocks();
  });

  it('does not refuse enable when stop-watch reports exist', async () => {
    const { bc } = await createBuiltSlot({
      buildSlot: {
        stopWatchReports: [
          {
            recommendation: 'stop_rule',
            dataThroughDay: '2026-01-05',
          },
        ],
      },
    });
    await expect(
      assertCampaignEnableNotBlockedByStopWatch(bc.businessId, campaignResourceName)
    ).resolves.toBeUndefined();
  });

  it('stays on learning for unnamed minimums, a minimum of 1, and one click or one job mark', () => {
    expect(mustStayOnLearningCampaignMode({}, 25, 5)).toBe(true);
    expect(
      mustStayOnLearningCampaignMode(
        { stopWatchLearnedClickMinimum: 1, stopWatchLearnedSpendMinimum: 10, stopWatchLearnedJobMinimum: 10 },
        25,
        5
      )
    ).toBe(true);
    expect(mustStayOnLearningCampaignMode(
      { stopWatchLearnedClickMinimum: 10, stopWatchLearnedSpendMinimum: 10, stopWatchLearnedJobMinimum: 10 },
      1,
      5
    )).toBe(true);
    expect(mustStayOnLearningCampaignMode(
      { stopWatchLearnedClickMinimum: 10, stopWatchLearnedSpendMinimum: 10, stopWatchLearnedJobMinimum: 10 },
      25,
      1
    )).toBe(true);
    expect(mustStayOnLearningCampaignMode(
      { stopWatchLearnedClickMinimum: 10, stopWatchLearnedSpendMinimum: 10, stopWatchLearnedJobMinimum: 10 },
      30,
      8
    )).toBe(false);
  });

  it('dedupes the same recommendation on the same data-through day', () => {
    const reports = [
      { recommendation: 'stop_rule', dataThroughDay: '2026-01-06' },
    ];
    expect(stopWatchReportAlreadyStored(reports, 'stop_rule', '2026-01-06')).toBe(true);
    expect(stopWatchReportAlreadyStored(reports, 'stop_rule', '2026-01-07')).toBe(false);
    expect(stopWatchReportAlreadyStored(reports, 'learning_cannot_happen', '2026-01-06')).toBe(false);
  });

  it('appends a second report after an earlier decision without skipping stop rule', async () => {
    const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild');
    const { bc, plan } = await createBuiltSlot();
    fetchCampaignStopWatchCallCheckRead.mockResolvedValueOnce({ readStatus: 'failed' });
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValueOnce({ clicks: 12, costMicros: 40_000_000 });

    const first = await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');
    expect(first.outcome).toBe('learning_cannot_happen');

    fetchCampaignStopWatchCallCheckRead.mockResolvedValue({ readStatus: 'passed' });
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValue({ clicks: 30, costMicros: 200_000_000 });
    fetchCampaignCallReportCountsSince.mockResolvedValue({ countedCalls: 0, shorterCalls: 0 });

    await MarketingAiPlanBuild.updateOne(
      { planId: plan._id },
      { $set: { 'slots.recommended.stopWatchThresholdCrossedOnDay': '2020-01-01' } }
    );

    const later = await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');
    expect(later.outcome).toBe('stop_rule');

    const build = await MarketingAiPlanBuild.findOne({ planId: plan._id }).lean();
    const reports = getStopWatchReports(build.slots.recommended);
    expect(reports).toHaveLength(2);
    expect(reports.map((row) => row.recommendation)).toEqual(
      expect.arrayContaining(['learning_cannot_happen', 'stop_rule'])
    );
    expect(build.slots.recommended.stopWatchPauseClaim).toBeUndefined();
  });

  it('appends stop report on a quiet day after crossing with zero counted calls', async () => {
    const { bc, plan } = await createBuiltSlot({
      buildSlot: {
        stopWatchThresholdCrossedOnDay: '2026-01-05',
      },
    });
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValue({ clicks: 30, costMicros: 200_000_000 });
    fetchCampaignCallReportCountsSince.mockResolvedValue({ countedCalls: 0, shorterCalls: 0 });

    const outcome = await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');

    expect(outcome.outcome).toBe('stop_rule');
    const build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(getStopWatchReports(build.slots.recommended)).toHaveLength(1);
    expect(build.slots.recommended.stopWatchPauseClaim).toBeUndefined();
  });

  it('stores shownClicksPerMarkedJob only when owner job marks exist and keeps learning with one mark', async () => {
    const { bc, plan } = await createBuiltSlot({
      buildSlot: { stopWatchJobLedger: [{ markedAt: '2026-01-02' }] },
    });
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValue({ clicks: 5, costMicros: 10_000_000 });

    await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');

    const build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(build.slots.recommended.shownClicksPerMarkedJob).toBe(5);
    expect(build.slots.recommended.clicksPerBookedJob).toBeUndefined();

    const updatedPlan = await mongoose.model('MarketingAiPlan').findById(plan._id).lean();
    expect(updatedPlan.recommended.campaignMode).toBe('learning');
    expect(countOwnerJobMarks(build.slots.recommended)).toBe(1);
  });

  it('unsets shownClicksPerMarkedJob when there are no job marks', async () => {
    const { bc, plan } = await createBuiltSlot({
      buildSlot: { shownClicksPerMarkedJob: 9 },
    });

    await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');

    const build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(build.slots.recommended.shownClicksPerMarkedJob).toBeUndefined();
  });

  it('records one status line for unchanged live status and a second when status changes', async () => {
    const { bc, plan } = await createBuiltSlot();

    await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');
    await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');

    let build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(build.slots.recommended.stopWatchLiveStatusLines).toHaveLength(1);

    getAdsCampaignLiveState.mockResolvedValue({ status: 'PAUSED' });
    await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');

    build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(build.slots.recommended.stopWatchLiveStatusLines).toHaveLength(2);
    expect(build.slots.recommended.stopWatchLiveStatusLines.map((line) => line.status)).toEqual([
      'ENABLED',
      'PAUSED',
    ]);
  });

  it('does not append under learning stop thresholds', async () => {
    const { bc, plan } = await createBuiltSlot();
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValue({ clicks: 10, costMicros: 50_000_000 });

    const outcome = await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');
    expect(outcome.outcome).toBe('keep_running');

    const build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(getStopWatchReports(build.slots.recommended)).toHaveLength(0);
  });

  it('stores performance totals and lastCheckedAt on a quiet check without appending a report', async () => {
    const { bc, plan } = await createBuiltSlot();
    fetchCampaignClicksAndSpendSinceDate.mockResolvedValue({ clicks: 10, costMicros: 50_000_000 });
    fetchCampaignCallReportCountsSince.mockResolvedValue({ countedCalls: 2, shorterCalls: 1 });

    const outcome = await runCampaignStopWatchForBuildSlot(bc.businessId, plan._id, 'recommended');
    expect(outcome.outcome).toBe('keep_running');

    const build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    const slot = build.slots.recommended;
    expect(getStopWatchReports(slot)).toHaveLength(0);
    expect(slot.stopWatchClicks).toBe(10);
    expect(slot.stopWatchSpendAmount).toBe(50);
    expect(slot.stopWatchCountedCallCount).toBe(2);
    expect(slot.stopWatchShorterCallCount).toBe(1);
    expect(typeof slot.lastCheckedAt).toBe('string');
  });

  it('does not set lastCheckedAt before any check has run', async () => {
    const { plan } = await createBuiltSlot();
    const build = await mongoose.model('MarketingAiPlanBuild').findOne({ planId: plan._id }).lean();
    expect(build.slots.recommended.lastCheckedAt).toBeUndefined();
  });
});

describe('campaign performance report payloads', () => {
  it('strips watch reports and thresholds from the customer build payload', () => {
    const build = {
      status: 'built',
      slots: {
        recommended: {
          campaignResourceName: 'customers/1/campaigns/2',
          stopWatchReports: [{ recommendation: 'stop_rule' }],
          stopWatchPauseClaim: { at: '2026-01-01' },
          stopWatchClickThreshold: 25,
          stopWatchSpendThresholdAmount: 140,
          stopWatchSpendAmount: 50,
          stopWatchCountedCallCount: 0,
          lastCheckedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    };
    const stripped = stripMarketingAiPlanBuildForCustomer(build);
    const slot = stripped.slots.recommended;
    expect(slot.stopWatchReports).toBeUndefined();
    expect(slot.stopWatchPauseClaim).toBeUndefined();
    expect(slot.stopWatchClickThreshold).toBeUndefined();
    expect(slot.stopWatchSpendThresholdAmount).toBeUndefined();
    expect(slot.stopWatchSpendAmount).toBeUndefined();
    expect(slot.lastCheckedAt).toBeUndefined();
    expect(slot.campaignResourceName).toBe('customers/1/campaigns/2');
  });

  it('exposes stop reports on admin monitoring only', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const user = await User.create({ email: `perf-admin-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      businessName: 'Perf Admin Co',
    });
    getAdsCampaignLiveState.mockResolvedValue({ status: 'ENABLED' });
    const build = {
      businessId: bc.businessId,
      status: 'built',
      slots: {
        recommended: {
          campaignResourceName: 'customers/1/campaigns/9',
          stopWatchSpendAmount: 80,
          stopWatchCountedCallCount: 0,
          lastCheckedAt: '2026-01-03T00:00:00.000Z',
          stopWatchReports: [
            {
              recommendation: 'stop_rule',
              dataThroughDay: '2026-01-02',
              clicks: 30,
              spendAmount: 80,
              countedCallCount: 0,
              shorterCallCount: 1,
            },
          ],
        },
      },
    };
    const monitoring = await resolveAdminCampaignMonitoring(bc.businessId, build);
    expect(monitoring?.reports).toHaveLength(1);
    expect(monitoring?.costPerCountedCall).toBeNull();
    const stripped = stripMarketingAiPlanBuildForCustomer(build);
    expect(stripped.slots.recommended.stopWatchReports).toBeUndefined();
  });
});
