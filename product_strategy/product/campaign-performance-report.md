# Campaign performance report

**Status:** Build this change only.
**Phase id:** `campaign-performance-report`. Do not resume `campaign-watch-mode`.
**Reads:** the one built campaign on the marketing AI plan build, matched by `campaignResourceName`. The latest stored totals. `lastCheckedAt`. The report list. The on/off lines. The live status.
**Writes:** the latest totals and `lastCheckedAt` on every daily check, including a quiet day. Nothing to Google. Nothing on the plan slot. No `clicksPerBookedJob` on the snapshot.
**Does not:** pause, enable, change a bid, mark a job, name the three learned minimums, add a pause button, or call a model.

## What a check stores

`campaign-watch-mode` appends a report only when a decision fires. A quiet day stores no clicks, spend, or calls. This phase stores those totals on every check.

On every run of the daily check, after the numbers are read, store on that build slot:

- clicks
- spend
- counted calls of at least 60 seconds
- shorter calls
- `lastCheckedAt`

Store them when no report is appended. Do not append a report on a quiet day. Do not change which rule fires. Do not call `pauseAdsCampaign`.

`lastCheckedAt` missing means the check has never run. A stored `lastCheckedAt` and an empty report list means the check ran and no rule fired.

## Two screens

There is one campaign. Match it by `campaignResourceName` on the marketing AI plan build. Do not require an `ads_campaign` artifact with `metadata.slot`.

The admin sees performance and the monitoring reports. The admin route is `GET /businesses/:businessId/lead-campaigns` in `backend/api/v1/admin/index.js`.

Performance: clicks, spend, counted calls, shorter calls, cost per counted call, on or paused, and the on/off lines with their times. The as-of time is `lastCheckedAt`.

Each stored report is shown as written: the rule that fired, the data-through day, the clicks, the spend, the counted calls, and the shorter calls. A call-check report and a stop report both stay on the list. No report, with `lastCheckedAt` set, means no rule has fired. No `lastCheckedAt` means no check has been stored.

`operatorNotifications` of type `campaign_stop_watch_report` are not disapproval alerts. `AdminLeadCampaignReviewSection.tsx` today renders every notification under "Disapproval alerts." Leave `ad_disapproved` there. Do not render a stop-watch notification as a policy issue.

The customer sees performance only, from `getLeadCampaignDashboard`: spend, counted calls, cost per counted call, and on or paused. The as-of time is `lastCheckedAt`. Zero counted calls shows the spend and zero calls and does not show a cost. The customer does not see the report list, the call-check result, the stop rule, shorter calls, thresholds, or a pause claim.

`getLeadCampaignDashboard` currently returns `marketingAiPlanBuild` with the build slots unchanged. Strip the report list, the pause claim, and the stop thresholds from that customer payload.

Do not use `fetchCampaignPerformanceMetrics` or `getCampaignPerformanceForBusiness` for either screen. That is the last 30 days, and its conversions are not counted calls. `LeadCampaignDashboard.tsx` shows that line today. Replace it. Do not leave the customer screen calling `getAdsCampaignPerformance` for this count.

## Files this plan may change

- `backend/services/capabilities/leadCampaignTrackingService.js` — store the totals and `lastCheckedAt` on every check, including a quiet day.
- `backend/api/v1/admin/index.js` — add the admin performance and the report list to `GET /businesses/:businessId/lead-campaigns`.
- `backend/services/capabilities/leadCampaignManagementService.js` — customer totals only. Strip watch reports, the pause claim, and the stop thresholds from the customer payload.
- `frontend/src/components/admin/AdminLeadCampaignReviewSection.tsx` — show performance, `lastCheckedAt`, the on/off lines, and the report list. Keep disapproval alerts limited to `ad_disapproved`.
- `frontend/src/components/dashboard/LeadCampaignDashboard.tsx` — show the customer totals. Remove the last-30-days conversion line.
- Tests for no `lastCheckedAt`, a quiet day with totals and no report, a stop report visible only on the admin payload, and a customer view with spend and zero counted calls.

Do not change `adsAutoCampaignService.js`, `llmClient.js`, or `KEYWORD_LOOKUP_COMPLETION_VERSION`.

## Composer batches

1. Store totals and `lastCheckedAt` on every daily check. A quiet day still stores them and appends no report.
2. Admin route returns performance, the on/off lines, and the report list for the one campaign resource. Customer route returns totals only, with the watch fields stripped.
3. Show the admin screen. Replace the customer performance line and stop calling `getAdsCampaignPerformance` for this count.

## What to click

1. Before any check, `lastCheckedAt` is missing. The admin says no check has been stored. The customer sees no 30-day conversion count.
2. After a check under the limits, both screens show the same spend and counted calls, with `lastCheckedAt`. The report list is empty. The admin shows the on/off line. The customer does not see a report.
3. After a stop report is stored, the admin sees that report. The customer still sees spend, counted calls, and on or paused. The customer payload has no report list. The campaign stays as the person left it.

## Check

- A quiet check stores clicks, spend, counted calls, shorter calls, and `lastCheckedAt`, and does not append a report.
- The customer payload has no report list, no stop-rule text, no pause claim, and no stop thresholds.
- The admin payload from `GET /businesses/:businessId/lead-campaigns` includes the report list, the on/off lines, and `lastCheckedAt`.
- Cost per counted call is blank when counted calls are zero.
- Neither screen reads `metrics.conversions`.
- An `ad_disapproved` notification still shows as a disapproval alert. A `campaign_stop_watch_report` notification does not.

## What this phase does not decide

- The click minimum, the spend minimum, and the job minimum.
- How the owner marks a call as a job.
- Who pauses the campaign. A person does. This screen does not add a pause button.
