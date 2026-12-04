# Campaign watch mode

**Status:** Build this change only.
**Phase id:** `campaign-watch-mode`. Do not resume `campaign-stop-watch`.
**Reads:** each built marketing AI plan campaign that has a `campaignResourceName`. Cumulative clicks, spend, and calls since the stored first enabled day. Owner job marks already stored on that build. The live status. The existing call-check re-read, account status, and ad approval.
**Writes:** another report when a new decision fires. A status line when the live status changes. A shown ratio only when job marks are already stored.
**Does not:** pause, enable, raise a bid, add a keyword, write the next plan, name the three learned minimums, store a minimum of 1, or write `clicksPerBookedJob` on the snapshot or the plan slot.

## One campaign

The watch follows the stored facts. `campaignMode` on the plan is the bid that was written. It does not choose the mode. There is no second campaign.

The campaign stays learning while the three learned minimums are unnamed. It also stays learning when a click minimum is 1, a job minimum is 1, or a spend minimum is $1. Do not store a stand-in for those minimums. One click, one booked job, or both, stays learning.

`clicksPerBookedJob` on the frozen snapshot is what creation reads. Do not write it. When the build already has owner job marks and cumulative clicks, store the shown ratio on the build as `shownClicksPerMarkedJob`. That number is cumulative clicks divided by those marks. It does not end learning. Zero marks stores nothing. The divisor 5 is not this number. Do not read historical Google Ads conversions.

This phase does not compare spend per booked job with `targetCostPerJob`. That comparison waits until the three minimums are named. `targetCostPerJob` stays 20% of the job value.

## Daily check

Run once a day for every built slot that has a `campaignResourceName`. Do not skip a slot because the stop thresholds are missing. The first time the live status is `ENABLED` and the thresholds are missing, store the named learning stop: 25 clicks, and spend of 2 times `targetCostPerJob` from the plan at that moment. Those are the learning stop. They are not the learned minimums.

Clicks, spend, and calls stay cumulative from the stored first enabled day, including paused days. A counted call lasts at least 60 seconds. Shorter calls are shown and are not counted. `metrics.conversions` is not a counted call. Do not use `fetchCampaignPerformanceMetrics`.

The data-through day is the date of this check. It advances when Google returns no rows for the days after a threshold crossing. Do not use the latest segment date in the rows as the data-through day.

Before the learning stop:

1. The existing call-check re-read did not return all four conditions. Append a report that the call check could not be confirmed. Stop this slot.
2. The call check failed, the account is suspended, or the ad is not approved. Append a report. Stop this slot. Payment stays not checked and decides nothing.

**Learning stop.** Fire only for zero counted calls, whichever comes first: 25 clicks, or the stored spend amount. The check whose data-through day is the crossing day does not append the stop report. A later check, with a data-through day after that day and still zero counted calls, appends it. The 7-day line stays "cannot be evaluated." Under the limits, append nothing.

The shipped check stores one `stopWatchReport` and, when one exists, skips every later decision. Replace that with a list. A new decision appends. The same recommendation on the same data-through day does not append twice. An earlier report does not hide a later one.

Do not call `pauseAdsCampaign`. Do not set `stopWatchPauseClaim`. Do not set `pauseStatus`. A report does not refuse enable. `assertCampaignEnableNotBlockedByStopWatch` must not throw because a report exists. A person pauses. This phase does not.

## On and off

Each daily check reads the live status. The first check for that campaign stores the status and the time. A later check appends a line only when the status differs from the last line. The time between two lines counts as the earlier status. A switch that turns on and back off between two checks is not stored. This record does not change the click, spend, or call totals.

## Schedule

`campaignStopWatchDailyActivity` is not exported from `backend/activities/index.js` and has no workflow. Export it. Add a workflow beside `backend/workflows/disapprovalPoll.workflow.js` that calls that activity. Register it once a day in `backend/scripts/register-temporal-schedules.js`, cron `0 6 * * *`. Do not poll more often than once a day.

## Files this plan may change

- `backend/services/capabilities/leadCampaignTrackingService.js` — append reports, stop pausing, stop writing a pause claim, use the check date as the data-through day, keep unnamed or invalid minimums on learning, store `shownClicksPerMarkedJob` only when marks exist, append status lines.
- `backend/models/CampaignPlan.js` — the report list and the status lines on the marketing AI plan build.
- `backend/activities/index.js`, a new workflow beside `disapprovalPoll.workflow.js`, and `backend/scripts/register-temporal-schedules.js` — the daily run.
- Tests for a second report after the first, a quiet day after the crossing, no pause and no enable refusal from a report, unnamed minimums, a minimum of 1, one click and one booked job, and a status change between two checks.

Do not change `adsAutoCampaignService.js`, `llmClient.js`, or `KEYWORD_LOOKUP_COMPLETION_VERSION`. Do not add a screen for job marks.

## Composer batches

1. Append reports. Remove the one-report short circuit, the pause call, and the new pause claim. A report does not refuse enable. The data-through day is the date of the check.
2. Keep the mode on learning when the minimums are unnamed or any of them is 1. Store `shownClicksPerMarkedJob` only when marks already exist. Do not write `clicksPerBookedJob`.
3. Append a status line when the live status changes. Run the check once a day through the worker schedule.

## What to click

1. A learning campaign under 25 clicks and under the stored spend appends nothing and stays enabled.
2. The check that first crosses 25 clicks or the stored spend with zero counted calls does not append the stop report. A later check, including one where Google returns no newer rows, still has a later data-through day and appends the stop report. Google stays enabled. Enable is not refused.
3. A call-check report, then a later stop-rule check, leaves both reports stored.
4. One booked job, or one click, stays learning. No `clicksPerBookedJob` field is written on the snapshot.
5. Two daily checks with the same live status store one status line. A change of status stores a second line. Click and spend totals are unchanged.

## Check

- An existing report does not skip the next decision. The same recommendation on the same data-through day is stored once.
- A crossing day with no later metric rows still produces a later data-through day on the next check, and that check appends the stop report when counted calls are still zero.
- The stop report does not call `pauseAdsCampaign` and does not set a pause claim. Enable is not refused because the report exists.
- Unnamed minimums, and a minimum of 1 on either side, stay learning.
- 1 click and 1 booked job stay learning.
- `shownClicksPerMarkedJob` is absent when there are no job marks.
- The learned spend comparison is not implemented.
- The 7-day line is "cannot be evaluated".
- The schedule cron is `0 6 * * *`.

## What this phase does not decide

- The click minimum, the spend minimum, and the job minimum.
- The number of impressions that counts as meaningful.
- How creation copies a click count onto the next plan.
- The screen the owner uses to mark jobs.
