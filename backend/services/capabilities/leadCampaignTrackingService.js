'use strict';

const mongoose = require('mongoose');
const { createLogger } = require('../../lib/observability/logger');
const { SETUP_STEP_NAMES } = require('../../constants/setupWorkflow');
const {
  LEAD_CAMPAIGN_SLOTS,
  CAMPAIGN_STOP_WATCH_CLICK_THRESHOLD,
  CAMPAIGN_STOP_WATCH_SPEND_MULTIPLIER,
  CAMPAIGN_STOP_WATCH_COUNTED_CALL_SECONDS,
} = require('../../constants/leadCampaign');
const { getLeadCampaignSet, updateSlot } = require('./leadCampaignSetService');
const { requireSetupReadyConnection } = require('./setupReadyConnectionService');
const { getAdsCampaignLiveState } = require('../integrations/googleAdsCampaignClient');
const {
  fetchAdPolicyStatus,
  fetchCampaignClicksAndSpendSinceDate,
  fetchCampaignCallReportCountsSince,
  fetchCampaignStopWatchCallCheckRead,
  fetchCustomerAccountStatus,
  normalizeGaqlDateSegment,
} = require('../integrations/googleAdsReportClient');
const { sendEmail } = require('../../lib/notifications/emailTransport');

const stopWatchLog = createLogger({ name: 'campaignStopWatch' });

const BusinessContext = mongoose.model('BusinessContext');
const IntegrationArtifact = mongoose.model('IntegrationArtifact');
const SetupStepExecution = mongoose.model('SetupStepExecution');

const MIN_CALL_CONVERSION_DURATION_SECONDS = 60;
const COMPLETED_VERIFICATION_STATUSES = ['success', 'failed', 'skipped'];

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function resolveFormTrackingStatus(businessId) {
  const step = await SetupStepExecution.findOne({
    businessId,
    stepName: SETUP_STEP_NAMES.STRUCTURAL_VERIFICATION,
    status: { $in: COMPLETED_VERIFICATION_STATUSES },
  })
    .sort({ endedAt: -1, updatedAt: -1 })
    .lean();

  if (!step) {
    return { status: 'not_checked', checkedAt: null };
  }

  const checkedAt =
    step.endedAt?.toISOString() ?? step.updatedAt?.toISOString() ?? null;

  if (step.status === 'success') {
    return { status: 'passed', checkedAt };
  }

  return { status: 'failed', checkedAt };
}

/**
 * @param {object | null | undefined} metadata
 */
function isCallDurationSatisfied(metadata) {
  const duration =
    metadata?.phoneCallDurationSeconds ?? metadata?.callDurationSeconds ?? null;
  return duration != null && duration >= MIN_CALL_CONVERSION_DURATION_SECONDS;
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {'recommended' | 'alternative'} slot
 */
async function resolveCallTrackingStatus(businessId, slot) {
  const callAsset = await IntegrationArtifact.findOne({
    businessId,
    provider: 'google_ads',
    artifactType: { $in: ['ads_asset_call', 'ads_call_asset'] },
    'metadata.slot': slot,
  })
    .sort({ updatedAt: -1 })
    .lean();

  if (!callAsset) {
    const orphanCallConversion = await IntegrationArtifact.findOne({
      businessId,
      provider: 'google_ads',
      artifactType: { $in: ['ads_conversion_action', 'ads_conversion_action_created'] },
      'metadata.logicalCategory': 'call',
    })
      .sort({ updatedAt: -1 })
      .lean();
    if (orphanCallConversion) {
      return {
        status: 'failed',
        checkedAt: orphanCallConversion.updatedAt?.toISOString() ?? null,
        conversionResourceName: orphanCallConversion.metadata?.resourceName ?? null,
        callAssetResourceName: null,
      };
    }
    return {
      status: 'not_checked',
      checkedAt: null,
      conversionResourceName: null,
      callAssetResourceName: null,
    };
  }

  const linkedConversionResourceName =
    typeof callAsset?.metadata?.conversionActionResourceName === 'string'
      ? callAsset.metadata.conversionActionResourceName.trim()
      : null;

  let callConversion = null;
  if (linkedConversionResourceName) {
    callConversion = await IntegrationArtifact.findOne({
      businessId,
      provider: 'google_ads',
      artifactType: { $in: ['ads_conversion_action', 'ads_conversion_action_created'] },
      $or: [
        { 'metadata.resourceName': linkedConversionResourceName },
        { externalId: linkedConversionResourceName.split('/').pop() },
      ],
    })
      .sort({ updatedAt: -1 })
      .lean();
  }

  let status = 'not_checked';
  if (callAsset && callConversion) {
    status = isCallDurationSatisfied(callConversion.metadata) ? 'passed' : 'failed';
  } else if (callAsset) {
    status = 'failed';
  } else if (callConversion && !linkedConversionResourceName) {
    status = 'failed';
  }

  return {
    status,
    checkedAt: callAsset?.updatedAt?.toISOString() ?? callConversion?.updatedAt?.toISOString() ?? null,
    conversionResourceName: linkedConversionResourceName ?? callConversion?.metadata?.resourceName ?? null,
    callAssetResourceName: callAsset?.externalId ?? null,
  };
}

/**
 * Task 31 — compute tracking status per action (calls | forms) for a business.
 *
 * @param {import('mongoose').Types.ObjectId | string} businessId
 */
async function refreshTrackingStatusForBusiness(businessId) {
  const set = await getLeadCampaignSet(businessId);
  if (!set) {
    return null;
  }

  const bc = await BusinessContext.findOne({ businessId }).lean();
  const formTracking = await resolveFormTrackingStatus(businessId);
  const trackingBySlot = {};

  for (const slot of LEAD_CAMPAIGN_SLOTS) {
    if (!set[slot]?.reservedAt) {
      continue;
    }

    const callTracking = await resolveCallTrackingStatus(businessId, slot);

    trackingBySlot[slot] = {
      forms: formTracking,
      calls: callTracking,
    };

    await updateSlot(businessId, slot, { trackingByAction: trackingBySlot[slot] });
  }

  const primarySlot = set.recommended?.reservedAt
    ? 'recommended'
    : set.alternative?.reservedAt
      ? 'alternative'
      : null;
  const trackingByAction = primarySlot ? trackingBySlot[primarySlot] : { forms: {}, calls: {} };

  return {
    businessId: businessId.toString(),
    trackingByAction,
    trackingBySlot,
    businessCountry: bc?.businessCountry ?? null,
  };
}

/**
 * @param {object} slotDoc
 * @param {'calls' | 'forms'} action
 */
function isTrackingPassedForAction(slotDoc, action) {
  const tracking = slotDoc?.trackingByAction?.[action];
  return tracking?.status === 'passed';
}

const MarketingAiPlan = mongoose.model('MarketingAiPlan');
const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild');
const MarketingAiPlanProviderId = mongoose.model('MarketingAiPlanProviderId');
const LeadCampaignSet = mongoose.model('LeadCampaignSet');

const MICROS_PER_UNIT = 1_000_000;
const STOP_WATCH_SEVEN_DAY_LINE = 'cannot be evaluated';

/**
 * @param {object | null | undefined} slotRow
 */
function getStopWatchReports(slotRow) {
  if (Array.isArray(slotRow?.stopWatchReports) && slotRow.stopWatchReports.length > 0) {
    return slotRow.stopWatchReports;
  }
  if (slotRow?.stopWatchReport) {
    return [slotRow.stopWatchReport];
  }
  return [];
}

/**
 * @param {object[]} reports
 * @param {string} recommendation
 * @param {string} dataThroughDay
 */
function stopWatchReportAlreadyStored(reports, recommendation, dataThroughDay) {
  return reports.some(
    (row) => row.recommendation === recommendation && row.dataThroughDay === dataThroughDay
  );
}

/**
 * @param {object | null | undefined} slotRow
 */
function countOwnerJobMarks(slotRow) {
  const ledger = slotRow?.stopWatchJobLedger;
  if (!Array.isArray(ledger)) {
    return 0;
  }
  return ledger.length;
}

/**
 * @param {object | null | undefined} slotRow
 */
function mustStayOnLearningCampaignMode(slotRow, cumulativeClicks, ownerJobMarkCount) {
  for (const field of [
    'stopWatchLearnedClickMinimum',
    'stopWatchLearnedSpendMinimum',
    'stopWatchLearnedJobMinimum',
  ]) {
    const value = slotRow?.[field];
    if (value === undefined || value === null || !Number.isFinite(value)) {
      return true;
    }
    if (value === 1) {
      return true;
    }
  }
  if (cumulativeClicks === 1) {
    return true;
  }
  if (ownerJobMarkCount === 1) {
    return true;
  }
  return false;
}

class CampaignStopWatchError extends Error {
  constructor(message, code = 'CAMPAIGN_STOP_WATCH_ERROR') {
    super(message);
    this.name = 'CampaignStopWatchError';
    this.code = code;
  }
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} campaignResourceName
 */
async function findBuiltMarketingAiPlanSlotByCampaignResourceName(businessId, campaignResourceName) {
  const builds = await MarketingAiPlanBuild.find({ businessId, status: 'built' }).lean();
  const target = String(campaignResourceName ?? '').trim();
  for (const build of builds) {
    for (const [slotKey, row] of Object.entries(build.slots ?? {})) {
      if (String(row?.campaignResourceName ?? '').trim() === target) {
        const plan = await MarketingAiPlan.findOne({ _id: build.planId, businessId }).lean();
        return { build, plan, slotKey, planId: build.planId };
      }
    }
  }
  return null;
}

/**
 * @param {object} input
 */
function decideCampaignStopWatch(input) {
  const {
    callCheckReadStatus,
    customerSuspended,
    adApproved,
    countedCalls,
    shorterCalls,
    clicks,
    spendAmount,
    clickThreshold,
    spendThresholdAmount,
    thresholdCrossedOnDay,
    dataThroughDay,
    dataThroughAt,
    viabilityWarningContext,
  } = input;

  const baseFigures = {
    dataThroughAt,
    dataThroughDay,
    clicks,
    spendAmount,
    countedCallCount: countedCalls,
    shorterCallCount: shorterCalls,
    sevenDayLine: STOP_WATCH_SEVEN_DAY_LINE,
    viabilityWarningContext: viabilityWarningContext ?? null,
    paymentChecked: false,
  };

  if (callCheckReadStatus === 'unconfirmed') {
    return {
      recommendation: 'call_check_could_not_be_confirmed',
      storeReport: true,
      pause: false,
      ...baseFigures,
      trigger: null,
    };
  }

  if (
    callCheckReadStatus === 'failed' ||
    customerSuspended === true ||
    adApproved === false
  ) {
    return {
      recommendation: 'learning_cannot_happen',
      storeReport: true,
      pause: false,
      ...baseFigures,
      trigger: null,
    };
  }

  const thresholdsConfigured =
    Number.isFinite(clickThreshold) &&
    Number.isFinite(spendThresholdAmount) &&
    spendThresholdAmount > 0;
  if (!thresholdsConfigured) {
    return {
      recommendation: 'keep_running',
      storeReport: false,
      pause: false,
      updateThresholdCrossedOnDay: null,
      ...baseFigures,
      trigger: null,
    };
  }

  const hasCountedCalls = countedCalls > 0;
  const clicksCrossed = clicks >= clickThreshold;
  const spendCrossed = spendAmount >= spendThresholdAmount;
  const thresholdCrossedWithZeroCalls =
    !hasCountedCalls && (clicksCrossed || spendCrossed);

  if (!thresholdCrossedWithZeroCalls) {
    return {
      recommendation: 'keep_running',
      storeReport: false,
      pause: false,
      updateThresholdCrossedOnDay: null,
      ...baseFigures,
      trigger: null,
    };
  }

  if (!thresholdCrossedOnDay) {
    return {
      recommendation: 'keep_running',
      storeReport: false,
      pause: false,
      updateThresholdCrossedOnDay: dataThroughDay,
      ...baseFigures,
      trigger: null,
    };
  }

  if (dataThroughDay <= thresholdCrossedOnDay) {
    return {
      recommendation: 'keep_running',
      storeReport: false,
      pause: false,
      ...baseFigures,
      trigger: null,
    };
  }

  let trigger = 'clicks';
  if (spendCrossed && (!clicksCrossed || clicks < clickThreshold)) {
    trigger = 'spend';
  } else if (clicksCrossed && spendCrossed) {
    trigger = spendCrossed ? 'spend' : 'clicks';
  } else if (spendCrossed) {
    trigger = 'spend';
  }

  return {
    recommendation: 'stop_rule',
    storeReport: true,
    pause: false,
    ...baseFigures,
    trigger,
  };
}

/**
 * @param {object | null | undefined} plan
 */
function resolveViabilityWarningContext(plan) {
  const flags = Array.isArray(plan?.flags) ? plan.flags : [];
  const acknowledged = plan?.reviewerInputs?.viabilityWarningAcknowledged === true;
  if (!acknowledged) {
    return null;
  }
  const warningFlags = flags.filter((flag) => /viability/i.test(String(flag)));
  return warningFlags.length > 0 ? warningFlags.join(', ') : 'acknowledged';
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} campaignResourceName
 */
async function lockCampaignStopWatchThresholdsForResource(businessId, campaignResourceName) {
  const match = await findBuiltMarketingAiPlanSlotByCampaignResourceName(businessId, campaignResourceName);
  if (!match?.plan || !match.slotKey) {
    return { locked: false, reason: 'not_marketing_ai_plan_build' };
  }

  const slotRow = match.build.slots?.[match.slotKey] ?? {};
  if (
    Number.isFinite(slotRow.stopWatchClickThreshold) &&
    Number.isFinite(slotRow.stopWatchSpendThresholdAmount)
  ) {
    return { locked: true, planId: match.planId, slotKey: match.slotKey, alreadyLocked: true };
  }

  const planSlot = match.plan[match.slotKey];
  const targetCostPerJob = Number(planSlot?.targetCostPerJob);
  if (!Number.isFinite(targetCostPerJob) || targetCostPerJob <= 0) {
    return { locked: false, reason: 'missing_target_cost_per_job' };
  }

  const spendThresholdAmount = targetCostPerJob * CAMPAIGN_STOP_WATCH_SPEND_MULTIPLIER;
  const $set = {
    [`slots.${match.slotKey}.stopWatchClickThreshold`]: CAMPAIGN_STOP_WATCH_CLICK_THRESHOLD,
    [`slots.${match.slotKey}.stopWatchSpendThresholdAmount`]: spendThresholdAmount,
    [`slots.${match.slotKey}.stopWatchSpendThresholdLockedAt`]: new Date(),
  };
  if (!Array.isArray(slotRow.stopWatchJobLedger)) {
    $set[`slots.${match.slotKey}.stopWatchJobLedger`] = [];
  }
  await MarketingAiPlanBuild.updateOne({ planId: match.planId, businessId }, { $set });

  return {
    locked: true,
    planId: match.planId,
    slotKey: match.slotKey,
    spendThresholdAmount,
    clickThreshold: CAMPAIGN_STOP_WATCH_CLICK_THRESHOLD,
  };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} campaignResourceName
 */
async function assertCampaignEnableNotBlockedByStopWatch(businessId, campaignResourceName) {
  void businessId;
  void campaignResourceName;
}

/**
 * @param {object} params
 */
async function recordCampaignStopWatchOperatorReview(params) {
  const { businessId, planId, slotKey } = params;
  const build = await MarketingAiPlanBuild.findOne({ businessId, planId }).lean();
  const slotRow = build?.slots?.[slotKey] ?? {};
  const reports = getStopWatchReports(slotRow);
  const reportIndex = reports.findIndex((row) => !row.operatorReviewRecordedAt);
  if (reportIndex < 0 && reports.length === 0) {
    throw new CampaignStopWatchError('No stop-watch report exists for this slot.', 'stop_watch_report_missing');
  }
  const targetIndex = reportIndex >= 0 ? reportIndex : reports.length - 1;

  const recordedAt = new Date();
  const updatePath =
    Array.isArray(slotRow.stopWatchReports) && slotRow.stopWatchReports.length > 0
      ? `slots.${slotKey}.stopWatchReports.${targetIndex}.operatorReviewRecordedAt`
      : `slots.${slotKey}.stopWatchReport.operatorReviewRecordedAt`;
  await MarketingAiPlanBuild.updateOne(
    { businessId, planId },
    {
      $set: {
        [updatePath]: recordedAt.toISOString(),
      },
    }
  );

  return { recordedAt: recordedAt.toISOString() };
}

/**
 * @param {object} params
 */
async function recordStopWatchLiveStatusLine(params) {
  const { businessId, planId, slotKey, liveStatus, slotRow } = params;
  const status = String(liveStatus ?? '').trim();
  if (!status) {
    return { recorded: false };
  }

  const existingLines = Array.isArray(slotRow?.stopWatchLiveStatusLines)
    ? slotRow.stopWatchLiveStatusLines
    : [];
  const recordedAt = new Date();
  const line = { status, recordedAt };

  if (existingLines.length === 0) {
    await MarketingAiPlanBuild.updateOne(
      { businessId, planId },
      { $set: { [`slots.${slotKey}.stopWatchLiveStatusLines`]: [line] } }
    );
    return { recorded: true, line };
  }

  const lastLine = existingLines[existingLines.length - 1];
  if (lastLine?.status === status) {
    return { recorded: false };
  }

  await MarketingAiPlanBuild.updateOne(
    { businessId, planId },
    { $push: { [`slots.${slotKey}.stopWatchLiveStatusLines`]: line } }
  );
  return { recorded: true, line };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {import('mongoose').Types.ObjectId | string} planId
 * @param {string} slotKey
 */
async function runCampaignStopWatchForBuildSlot(businessId, planId, slotKey) {
  const build = await MarketingAiPlanBuild.findOne({ businessId, planId, status: 'built' }).lean();
  const plan = await MarketingAiPlan.findOne({ _id: planId, businessId }).lean();
  if (!build || !plan) {
    return { outcome: 'skipped_missing_build_or_plan' };
  }

  let slotRow = build.slots?.[slotKey];
  const campaignResourceName = String(slotRow?.campaignResourceName ?? '').trim();
  if (!campaignResourceName) {
    return { outcome: 'skipped_missing_campaign' };
  }

  const live = await getAdsCampaignLiveState({ businessId, campaignResourceName });
  await recordStopWatchLiveStatusLine({
    businessId,
    planId,
    slotKey,
    liveStatus: live.status,
    slotRow,
  });

  if (
    live.status === 'ENABLED' &&
    (!Number.isFinite(slotRow.stopWatchClickThreshold) ||
      !Number.isFinite(slotRow.stopWatchSpendThresholdAmount))
  ) {
    await lockCampaignStopWatchThresholdsForResource(businessId, campaignResourceName);
    const refreshedBuild = await MarketingAiPlanBuild.findOne({ businessId, planId, status: 'built' }).lean();
    slotRow = refreshedBuild?.slots?.[slotKey] ?? slotRow;
  }

  let firstEnabledAt = slotRow.stopWatchFirstEnabledAt
    ? new Date(slotRow.stopWatchFirstEnabledAt)
    : null;
  if (!firstEnabledAt && live.status === 'ENABLED') {
    firstEnabledAt = new Date();
    await MarketingAiPlanBuild.updateOne(
      { businessId, planId },
      { $set: { [`slots.${slotKey}.stopWatchFirstEnabledAt`]: firstEnabledAt } }
    );
  }

  if (!firstEnabledAt) {
    return { outcome: 'skipped_not_enabled_yet', liveStatus: live.status };
  }

  const checkDay = normalizeGaqlDateSegment(new Date().toISOString().slice(0, 10));
  const dataThroughDay = checkDay;
  const dataThroughAt = new Date().toISOString();

  const { customerId } = await requireSetupReadyConnection(businessId, 'google_ads');
  const sinceDay = normalizeGaqlDateSegment(firstEnabledAt.toISOString().slice(0, 10));

  const [conversionProvider, adProvider, callAssetProvider] = await Promise.all([
    MarketingAiPlanProviderId.findOne({
      businessId,
      planId,
      campaignSlot: slotKey,
      objectType: 'conversion_action',
    }).lean(),
    MarketingAiPlanProviderId.findOne({
      businessId,
      planId,
      campaignSlot: slotKey,
      objectType: 'ad',
    }).lean(),
    MarketingAiPlanProviderId.findOne({
      businessId,
      planId,
      campaignSlot: slotKey,
      objectType: 'call_asset',
    }).lean(),
  ]);

  const [metrics, callCounts, callCheck, customerAccount] = await Promise.all([
    fetchCampaignClicksAndSpendSinceDate({
      businessId,
      customerId,
      campaignResourceName,
      sinceDate: sinceDay,
    }),
    fetchCampaignCallReportCountsSince({
      businessId,
      customerId,
      campaignResourceName,
      sinceDate: sinceDay,
      countedCallMinSeconds: CAMPAIGN_STOP_WATCH_COUNTED_CALL_SECONDS,
    }),
    fetchCampaignStopWatchCallCheckRead({
      businessId,
      customerId,
      campaignResourceName,
      conversionResourceName: conversionProvider?.resourceName ?? null,
      callAssetResourceName: callAssetProvider?.resourceName ?? null,
    }),
    fetchCustomerAccountStatus({ businessId, customerId }),
  ]);

  let adApproved = true;
  if (adProvider?.resourceName) {
    try {
      const policy = await fetchAdPolicyStatus({
        businessId,
        customerId,
        adResourceName: adProvider.resourceName,
      });
      adApproved = String(policy.approvalStatus ?? '').toUpperCase() === 'APPROVED';
    } catch (err) {
      stopWatchLog.warn(
        { businessId: businessId.toString(), planId: String(planId), err: err?.message },
        'stop watch ad policy read failed'
      );
      adApproved = false;
    }
  }

  const spendAmount = metrics.costMicros / MICROS_PER_UNIT;
  const lastCheckedAt = dataThroughAt;

  await MarketingAiPlanBuild.updateOne(
    { businessId, planId },
    {
      $set: {
        [`slots.${slotKey}.stopWatchClicks`]: metrics.clicks,
        [`slots.${slotKey}.stopWatchSpendAmount`]: spendAmount,
        [`slots.${slotKey}.stopWatchCountedCallCount`]: callCounts.countedCalls,
        [`slots.${slotKey}.stopWatchShorterCallCount`]: callCounts.shorterCalls,
        [`slots.${slotKey}.lastCheckedAt`]: lastCheckedAt,
      },
    }
  );

  const ownerJobMarkCount = countOwnerJobMarks(slotRow);
  if (ownerJobMarkCount > 0) {
    await MarketingAiPlanBuild.updateOne(
      { businessId, planId },
      {
        $set: {
          [`slots.${slotKey}.shownClicksPerMarkedJob`]: metrics.clicks / ownerJobMarkCount,
        },
      }
    );
  } else {
    await MarketingAiPlanBuild.updateOne(
      { businessId, planId },
      { $unset: { [`slots.${slotKey}.shownClicksPerMarkedJob`]: '' } }
    );
  }

  if (mustStayOnLearningCampaignMode(slotRow, metrics.clicks, ownerJobMarkCount)) {
    await MarketingAiPlan.updateOne(
      { _id: planId, businessId },
      { $set: { [`${slotKey}.campaignMode`]: 'learning' } }
    );
  }

  const clickThreshold = slotRow.stopWatchClickThreshold;
  const spendThresholdAmount = slotRow.stopWatchSpendThresholdAmount;

  const storedReports = getStopWatchReports(slotRow);

  const decision = decideCampaignStopWatch({
    callCheckReadStatus: callCheck.readStatus,
    customerSuspended: String(customerAccount.status ?? '').toUpperCase() === 'SUSPENDED',
    adApproved,
    countedCalls: callCounts.countedCalls,
    shorterCalls: callCounts.shorterCalls,
    clicks: metrics.clicks,
    spendAmount,
    clickThreshold,
    spendThresholdAmount,
    thresholdCrossedOnDay: slotRow.stopWatchThresholdCrossedOnDay ?? null,
    dataThroughDay,
    dataThroughAt,
    viabilityWarningContext: resolveViabilityWarningContext(plan),
  });

  if (decision.updateThresholdCrossedOnDay && !slotRow.stopWatchThresholdCrossedOnDay) {
    await MarketingAiPlanBuild.updateOne(
      {
        businessId,
        planId,
        [`slots.${slotKey}.stopWatchThresholdCrossedOnDay`]: { $exists: false },
      },
      { $set: { [`slots.${slotKey}.stopWatchThresholdCrossedOnDay`]: decision.updateThresholdCrossedOnDay } }
    );
  }

  if (!decision.storeReport) {
    return { outcome: decision.recommendation, decision };
  }

  if (
    stopWatchReportAlreadyStored(
      storedReports,
      decision.recommendation,
      decision.dataThroughDay
    )
  ) {
    return { outcome: 'report_already_stored', decision };
  }

  const reportPayload = {
    recommendation: decision.recommendation,
    trigger: decision.trigger,
    dataThroughAt: decision.dataThroughAt,
    dataThroughDay: decision.dataThroughDay,
    clicks: decision.clicks,
    spendAmount: decision.spendAmount,
    countedCallCount: decision.countedCallCount,
    shorterCallCount: decision.shorterCallCount,
    sevenDayLine: decision.sevenDayLine,
    viabilityWarningContext: decision.viabilityWarningContext,
    paymentChecked: false,
    callCheckRead: callCheck,
    customerStatus: customerAccount.status,
    adApproved,
    createdAt: new Date().toISOString(),
  };

  const reportDedupeQuery = {
    $nor: [
      {
        [`slots.${slotKey}.stopWatchReports`]: {
          $elemMatch: {
            recommendation: decision.recommendation,
            dataThroughDay: decision.dataThroughDay,
          },
        },
      },
    ],
  };

  const committed = await MarketingAiPlanBuild.findOneAndUpdate(
    {
      businessId,
      planId,
      ...reportDedupeQuery,
    },
    {
      $push: { [`slots.${slotKey}.stopWatchReports`]: reportPayload },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!committed) {
    return { outcome: 'report_already_stored', decision };
  }

  await notifyOperatorStopWatchReport(businessId, slotKey, reportPayload);
  return { outcome: decision.recommendation, report: reportPayload, decision };
}

/**
 * @param {import('mongoose').Types.ObjectId | string} businessId
 * @param {string} slotKey
 * @param {object} report
 */
async function notifyOperatorStopWatchReport(businessId, slotKey, report) {
  const notification = {
    type: 'campaign_stop_watch_report',
    slot: slotKey,
    recommendation: report.recommendation,
    trigger: report.trigger ?? null,
    createdAt: new Date(),
  };

  await LeadCampaignSet.updateOne(
    { businessId },
    { $push: { operatorNotifications: notification } },
    { upsert: false }
  );

  const operatorEmail = process.env.OPERATOR_ALERT_EMAIL?.trim();
  if (operatorEmail) {
    try {
      await sendEmail({
        to: operatorEmail,
        subject: `Campaign stop watch — ${report.recommendation} (${businessId.toString()}, ${slotKey})`,
        text: `Recommendation: ${report.recommendation}. Clicks: ${report.clicks}. Spend: ${report.spendAmount}. Counted calls: ${report.countedCallCount}.`,
      });
    } catch (err) {
      stopWatchLog.warn(
        { businessId: businessId.toString(), slotKey, err: err?.message },
        'stop watch operator email failed'
      );
    }
  }
}

/**
 * Daily campaign stop-watch pass for built marketing AI plan campaigns.
 */
async function runCampaignStopWatchDailyForAllBusinesses() {
  const builds = await MarketingAiPlanBuild.find({ status: 'built' }).select('businessId planId slots').lean();
  const results = [];
  for (const build of builds) {
    for (const slotKey of Object.keys(build.slots ?? {})) {
      const row = build.slots[slotKey];
      if (!row?.campaignResourceName) continue;
      try {
        const outcome = await runCampaignStopWatchForBuildSlot(build.businessId, build.planId, slotKey);
        results.push({
          businessId: build.businessId.toString(),
          planId: build.planId.toString(),
          slotKey,
          outcome: outcome.outcome,
        });
      } catch (err) {
        stopWatchLog.warn(
          {
            businessId: build.businessId.toString(),
            planId: build.planId.toString(),
            slotKey,
            err: err?.message,
          },
          'campaign stop watch run failed'
        );
        results.push({
          businessId: build.businessId.toString(),
          planId: build.planId.toString(),
          slotKey,
          outcome: 'error',
          error: err?.message,
        });
      }
    }
  }
  return { runs: results.length, results };
}

module.exports = {
  refreshTrackingStatusForBusiness,
  isTrackingPassedForAction,
  resolveFormTrackingStatus,
  resolveCallTrackingStatus,
  isCallDurationSatisfied,
  CampaignStopWatchError,
  decideCampaignStopWatch,
  getStopWatchReports,
  stopWatchReportAlreadyStored,
  countOwnerJobMarks,
  mustStayOnLearningCampaignMode,
  findBuiltMarketingAiPlanSlotByCampaignResourceName,
  lockCampaignStopWatchThresholdsForResource,
  assertCampaignEnableNotBlockedByStopWatch,
  recordCampaignStopWatchOperatorReview,
  runCampaignStopWatchForBuildSlot,
  runCampaignStopWatchDailyForAllBusinesses,
};
