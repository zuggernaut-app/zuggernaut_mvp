# Intelligence test campaign preview

**Status:** Build this change only.
**Phase id:** `intelligence-test-campaign-preview`. Do not resume `operator-gross-profit` or `keyword-lookup-learning-bid`.
**Reads:** the plan already written by `generate_immutable_plan` in an intelligence test. That plan is the business and marketing strategy.
**Writes:** a campaign preview on that same plan step. It does not write a second plan and it does not write a campaign JSON file.
**Does not:** call Google, set the plan to `accepted`, change the learning bid, the lookup, the scrape, seed prompts, `llmClient.js`, or `KEYWORD_LOOKUP_COMPLETION_VERSION`. Do not add the viability warning, the copy filter, or the baseline skip list. Those stay on the plan writer. A ready plan whose ad lines are scraped navigation still previews. The preview does not clean the lines.

## What to show

After `generate_immutable_plan`, the intelligence test shows the campaign that stored plan would create, as of this test run. A later send-back does not update this preview.

Build the preview with `buildProviderIntentFromMarketingAiPlanSlot` in `backend/services/capabilities/adsAutoCampaignService.js`. That is the same mapping the product uses when a person later accepts the plan. The function exists and is not exported. Export it. Do not change what it returns. Call it from the `generate_immutable_plan` branch in `backend/services/capabilities/businessFactVersionService.js` and store the result on the step. The screen reads that result. It does not invent another plan.

Skip the builder when the plan status is `refused` or the recommended slot is missing. The builder reads `createdBudgetMicros` on the slot and throws when the slot is null. That throw would fail the test step as `runner_error`. Enforce the skip on the server. Do not rely on the screen to hide the preview.

Drop `planSlot` before saving the preview. That field is the whole stored slot again.

Show these fields from the builder:

- Campaign name, from the business name and the offer
- Daily budget, from `createdBudgetMicros`
- Keywords, each with its max CPC
- Headlines and descriptions
- Final URL
- Location and language, when the plan has them
- Negatives

The builder does not return a status or a network. Print "Paused. Search only." as fixed text on the preview. Do not present that sentence as builder output. The phone number and the call button are not in this builder. Leave them out of this preview. The later create step still adds the call asset. This phase does not.

When the plan status is `refused`, show the blockers and do not show a campaign that can be created. When the status is `ready`, say the campaign is reviewable. Do not say a person can approve it. A ready plan can still contain scraped navigation. This phase has no approve button. The plan status stays `ready`. `adsProviderIdsCreated` stays 0. No new Google campaign is created.

The keywords, budget, and ad lines in the preview are the same ones in the marketing strategy above it.

## Files this plan may change

- `backend/services/capabilities/adsAutoCampaignService.js` — export `buildProviderIntentFromMarketingAiPlanSlot`. Do not change what it returns.
- `backend/services/capabilities/businessFactVersionService.js` — on `generate_immutable_plan`, store the preview from that builder on the step result. Skip the builder when the plan is refused or the recommended slot is missing. Omit `planSlot`.
- `frontend/src/components/admin/IntelligenceTestRunResults.tsx` — show the campaign section under the readable strategies. Label it as of this test run. Print "Paused. Search only." as fixed text.
- Tests for that step and that screen.

## Composer batches

1. Export the existing builder and store its result on the plan step. Skip it for a refused plan or a missing recommended slot. Omit `planSlot`. Do not call Google.
2. Render the campaign section from that stored result. A refused plan shows blockers only. A ready plan says the campaign is reviewable.

## What to click

1. Start an intelligence test that finishes `ready`. The plan step shows the campaign block as of this test run: name, the fixed line "Paused. Search only.", daily budget, keywords with max CPC, headlines, descriptions, final URL, and negatives. Those lines match the marketing strategy above. The screen does not say a person can approve it.
2. A `refused` plan shows blockers and does not present a campaign that can be created. The test step still succeeds.
3. The Google Ads account has no new campaign. The plan status is still `ready`.

## Check

For a ready plan, the test asserts three equalities:

- Preview keywords and their bids equal `recommended.keywords`.
- Preview budget equals `recommended.createdBudgetMicros`.
- Preview headlines and descriptions equal `recommended.headlines` and `recommended.descriptions`.
