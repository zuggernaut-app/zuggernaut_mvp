'use strict';

const { proxyActivities } = require('@temporalio/workflow');

const { campaignStopWatchDailyActivity } = proxyActivities({
  startToCloseTimeout: '30 minutes',
  retry: { maximumAttempts: 3 },
});

/**
 * Daily campaign watch pass for built marketing AI plan campaigns with a live resource name.
 */
async function campaignStopWatchDailyWorkflow() {
  return campaignStopWatchDailyActivity();
}

module.exports = { campaignStopWatchDailyWorkflow };