# Campaign stop watch

**Status:** Next phase. Do not build this while the one watched campaign from this test has not been created paused and confirmed paused by Google.
**Phase id:** `campaign-stop-watch`. Do not resume `intelligence-test-campaign-preview`, `operator-gross-profit`, or `keyword-lookup-learning-bid`.
**Reads:** the one campaign, from the first time a person turned it on. Impressions, clicks, spend, calls of at least 60 seconds, and shorter calls from that same call report. The two stop thresholds and the job ledger stored before turn-on. A fresh Google read of the call check. Account status and ad approval. The time the numbers run through.
**Writes:** one stored report when a decision fires. A pause in Google only for the stop rule, after Google shows the campaign paused. The operator reads that report.
**Does not:** enable a campaign, raise a bid, add a keyword, write the next plan, change `targetCostPerJob`, invent `clicksPerBookedJob`, read historical Google Ads conversions, watch a form campaign, or write the "learning can be replaced" report.

## Scope

One campaign. It was created paused from an accepted plan by the creation module. After a person turns it on, that same campaign is the learning campaign. There is no second campaign.

This phase starts only after the call check has passed and a person has turned that campaign on. The call check is: the conversion exists and is active, call reporting is on, the call button is on the campaign, and the phone number is verified. This phase does not build that first check and does not turn the campaign on.

A person still reads the ad before accept. This phase does not accept a plan.

The pause is the only change this phase makes in Google. Only the stop rule pauses.

## Stored before turn-on

Before a person turns the campaign on, store these on the marketing AI plan build for that campaign (`campaignResourceName` on the build slot in `backend/models/CampaignPlan.js`):

- 25 clicks
- spend of 2 times `targetCostPerJob`, as a fixed amount from the plan at that moment. On a $350 job, `targetCostPerJob` is $70, so the stored amount is $140
- an empty job ledger for the owner's later marks of which counted calls became jobs

Do not recompute the dollar amount from a later job value. The 7-day impression trigger has no number. Leave it unnamed. A category prior of about 10 is not stored.

`learningClickDivisor` 5 stays the assumption the first bid was built on. It is not a measured close rate.

There is no enable timestamp today. `desiredState` on the lead-campaign set is not one. The first watcher run that reads the live campaign as `ENABLED` stores that time as the first enable. Counts start there. A later resume does not replace it.

## The daily report

Run once a day for that one campaign. Clicks, spend, and calls accumulate from the first enable, including across a resume. Time the campaign spends paused by this watcher does not count toward the 7-day line. Resuming does not zero the totals.

A counted call is a call on a call report for this campaign whose duration is at least 60 seconds. Shorter calls from that same report are shown and are not counted. `metrics.conversions` is not a counted call. `fetchCampaignPerformanceMetrics` in `backend/services/integrations/googleAdsReportClient.js` returns impressions, clicks, `costMicros`, and conversions for `LAST_30_DAYS`. Do not use it for this decision. Its window is wrong, and its conversions are not calls.

`resolveCallTrackingStatus` in `backend/services/capabilities/leadCampaignTrackingService.js` reads stored artifacts and a stored `phoneCallDurationSeconds`. That duration is the conversion's setting, not a list of calls. Do not use that function as a post-launch failure. Before the stop rule, re-read from Google that the conversion is active, call reporting is on, the call button is on the campaign, and the phone number is verified.

`customer.status` is the suspension read. `fetchAdPolicyStatus` is the ad-approval read. No billing read exists. Payment is reported as not checked. An unchecked payment does not pause the campaign and does not block the stop rule.

Decide in this order:

1. **Call check could not be confirmed.** The Google re-read did not return all four conditions. Do not fire the stop rule. Do not pause. The report says the call check could not be confirmed.
2. **Learning cannot happen.** The re-read says the call check failed, `customer.status` is suspended, or the ad is not approved. Notify the operator on the report. Do not pause. Do not fire the stop rule. Google is not serving, so a pause changes nothing.
3. **Stop rule.** The call check re-read passed. Pause only when a later pull still shows zero counted calls, and that pull's data-through time is after the day the clicks or the spend crossed the threshold. The pull that first shows the crossing does not pause. Google can still add a call to that day. Whichever comes first: about 25 clicks with zero counted calls, or spend reaching the stored dollar amount with zero counted calls. Show the actual spend. A daily check may pass the stored amount by up to one day's spend. Then pause, store the report, and wait. The pause is thin evidence and a review. On a $14 bid the dollar trigger arrives around 10 clicks, before 25. Do not declare the campaign a failure.
4. **Keep running.** Neither of the above is true. Do not store a daily report for this.

The report that fires stores the trigger, the data-through time, the click count, the spend, the counted-call count, and the shorter-call count. The same inputs produce the same recommendation.

The 7-day line says "cannot be evaluated" until a person names how many impressions are meaningful. When the plan has an acknowledged viability warning, show it on that line as context. It is not its own recommendation.

The pause calls `pauseAdsCampaign` with the build slot's `campaignResourceName`, then reads the live status. Store the pause and notify the operator only when the live status is `PAUSED`. `skipped_api_disabled` is not a pause. Do not pause through `pauseCampaignSlotForBusiness`. That function requires a user id and an `ads_campaign` artifact with `metadata.slot` on the lead-campaign set. This campaign is the marketing AI plan build.

While that report is waiting, this phase does not call `enableAdsCampaign` and does not clear the wait. The enable paths in `leadCampaignManagementService.js` and `adsCampaignManagementService.js` refuse this campaign resource until the operator records the review on the report. Recording the review does not turn the campaign on. A person does that later. This phase does not.

## After booked jobs exist

The empty ledger is stored before turn-on. This phase does not add the screen the owner uses to mark jobs, and it does not report that learning can be replaced. When `clicksPerBookedJob` is a plain number from this business's own clicks and those marks, creation writes the next plan and replaces the learning bid on this same campaign. The measured bid is `targetCostPerJob` divided by that count. No minimum job count is named. Do not invent one.

A bid-changing optimizer is out of this phase. It waits until that counted history exists.

The gross-profit share is not named. Do not pick one. `targetCostPerJob` stays 20% of the job value.

## Files this plan may change

- A new watcher module under `backend/services/capabilities/` — the daily decision above, for the one watched campaign. Pause through `pauseAdsCampaign` in `backend/services/integrations/googleAdsCampaignClient.js`, then confirm the live status.
- `backend/models/CampaignPlan.js` — on the marketing AI plan build, store the two thresholds, the empty job ledger, the first enable time, and a report when a decision fires.
- `backend/services/capabilities/leadCampaignManagementService.js` and `backend/services/capabilities/adsCampaignManagementService.js` — refuse `enableAdsCampaign` for this campaign resource while the watcher review is waiting.
- Tests for the decision order, the data-through delay, the 60-second count, the cumulative totals after a resume, and the enable refusal.

Do not change `adsAutoCampaignService.js`, `llmClient.js`, or `KEYWORD_LOOKUP_COMPLETION_VERSION`. Do not add an enable button. Do not query form submissions. Do not call `fetchCampaignPerformanceMetrics` or `resolveCallTrackingStatus` for this decision.

## Composer batches

1. Store the two thresholds and the empty job ledger on the build before turn-on. Record the first enable time on the first live `ENABLED` read.
2. Implement the decision order. Counted calls come from a call report for this campaign since first enable. Pause only for the stop rule, and only after a later pull confirms zero counted calls. Store the trigger and the figures. Refuse enable while that review is waiting.

## What to click

1. With the thresholds and the empty ledger stored, and the one campaign already enabled, run a day under 25 clicks and under the stored dollar amount. There is no new report. Google shows the campaign still enabled.
2. Run the pull that first crosses the stored dollar amount, or 25 clicks, with zero counted calls. It does not pause. A later pull, with a data-through time after that day and still zero counted calls, pauses. The report shows the trigger, the actual spend, the click count, and the data-through time. The live status is `PAUSED`. A second run does not pause again. Enable is refused until the operator records the review.
3. Run a day where the call check cannot be re-read, or the ad is not approved, with zero calls. The report says so. The campaign stays enabled. The stop rule is not fired.
4. After a person turns the campaign back on, the next pull keeps the earlier clicks and spend. The totals do not start over.

## Check

- A report with no fresh call-check read and 25 clicks says the call check could not be confirmed and does not recommend the stop rule.
- A suspended account or an unapproved ad recommends "learning cannot happen" and does not pause.
- The pull that first reaches the stored dollar amount with zero counted calls does not pause. A later pull with a data-through time after that day, still with zero counted calls, does.
- Calls under 60 seconds do not increment the counted-call total. `metrics.conversions` is not that total.
- The 7-day line is "cannot be evaluated".
- Clicks and spend after a resume include the totals from before the pause.
- Two runs with the same stored inputs return the same recommendation.
- Enable is refused while the watcher review is waiting, and this phase does not call `enableAdsCampaign`.

## What this phase does not decide

- The number of impressions that counts as meaningful.
- A stop rule for form submissions.
- How many booked jobs make `clicksPerBookedJob` a plain number. The rules name no minimum.
- How creation copies `clicksPerBookedJob` onto the next plan.
- The "learning can be replaced" report.
