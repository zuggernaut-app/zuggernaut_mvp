# Measured keyword lookup

**Status:** Build this change only.
**Reads:** the frozen `setup_call_confirmed` snapshot, stored signup-scrape page titles, one Keyword Planner response, optional snapshot key `jobsNotTaken`, and optional snapshot key `clicksPerBookedJob`.
**Writes:** the stored lookup, plan keywords (with `maxCpcMicros`), plan negatives, and plan status. The result is the strategy: what to bid, the max CPC, what to skip, and the budget cap. It does not create a Google Ads campaign.
**Does not:** add a second location, widen the city, read page body text, invent a service, invent the city, the job value, the weekly capacity, a search volume, or a bid, add brand keywords, add competitor negatives, add ad groups, store 12-month volumes, or store three-month or year-over-year change.

The owner's answers are the facts: the offer, the city, how buyers get in touch, the job value, and the weekly capacity. The scrape adds only what is on their site: other ways they describe the job, and a proof line. Competitor names are not scraped. Keyword competition, search volume, and cost per click come from Keyword Planner.

The model may propose seeds only. Code accepts or rejects every seed before Keyword Planner is called. Planner is the only source of volume and bids.

## Runner constraints

Phase id is `keyword-lookup-consulting`. Do not resume `keyword-lookup-measured`. Build the whole consulting step in this phase.

The model proposes the seeds through `completeJson` in `backend/services/ai/llmClient.js`. Code accepts or rejects every proposal, then this step calls Keyword Planner with only the accepted seeds and the one city. Do not add a second model client.

`expandMeasuredKeywordLookupSeeds` is not a fallback. It may only supply candidate phrases inside the model prompt. When `completeJson` is disabled, throws, or returns nothing the gate can read, do not call Keyword Planner and do not send those candidates. That refusal is `keyword_lookup_failed`. When the model returns proposals and the gate accepts none, do not call Keyword Planner. That refusal is `no_keywords`.

`createAdGroupKeyword` sending `maxCpcMicros`, and Search partners turned off, are payload-shape edits to the existing create code. Nothing is created in Google at runtime. Both edits ship in this phase. If a check flags either as a provider mutation, keep both edits.

The snapshot keys are `jobsNotTaken` (a list of terms) and `clicksPerBookedJob` (a plain number). No UI writes them in this phase. Tests pass them on a fixture snapshot. A missing key adds nothing and does not block the plan.

The implementation plan must keep these headings, each with content: `## Files this plan may change`, `## Composer batches`, `## What to click`.

## Replaces

- A seed is no longer the offer plus the city. `buildKeywordLookupSentSeed` in `backend/services/capabilities/businessFactVersionService.js` stops appending the place.
- A phrase no longer has to contain the city, or the entire seed, to be kept or to set the median. That rule is in `buildKeywordLookupPayloadFromIdeas` in `backend/services/capabilities/adsAutoCampaignService.js`.
- A missing median no longer leaves the plan `ready` at the floor. Delete the `offer + place` fallback keyword in `generateImmutableMarketingAiPlan` (`leadCampaignRegenerationService.js`, the branch that runs when `lookup.phrases` is missing).
- `order_value_missing` becomes a blocker. It is a flag today (`constants/leadCampaign.js` and the flag push in `leadCampaignRegenerationService.js`).
- Off-intent phrases are stored as negatives. The plan no longer sets `negatives` to `[]`, and it does not classify them again. `isOffIntentKeyword` in the plan is not a second filter.
- The per-keyword max CPC is the low top-of-page bid. The plan keyword schema is `{ text, source }` today (`backend/models/CampaignPlan.js`). `buildProviderIntentFromMarketingAiPlanSlot` sends `{ text, matchType, index }`. `createAdGroupKeyword` takes no bid. All three must carry `maxCpcMicros`.
- Seeds are chosen by the model through `completeJson`. `expandMeasuredKeywordLookupSeeds` is not the seed path and is not the fallback when the model is disabled or fails. Code is the gate. `KEYWORD_LOOKUP_COMPLETION_VERSION` in `backend/constants/leadCampaign.js` is `measured-v1` today. This change is `measured-v2`.

## Location

First non-empty service area only. One `geoTargetConstants/{id}`. If it does not resolve, return `no_place` and do not call Keyword Planner. Do not try a later area. Do not widen to a metro. Do not put the place text in a seed. A second city is a separate lookup, said in the recommendation, never run from this step.

## Seeds

Add `expand_short_seeds` to `INTELLIGENCE_TEST_STEP_NAMES` after `derive_lookup_seeds` and before `keyword_lookup`.

The model proposes 1 to 8 seeds for the first confirmed service only, through `completeJson` in `backend/services/ai/llmClient.js`. Each proposal is grounded in the confirmed offer and stored page titles. `expandMeasuredKeywordLookupSeeds` may only supply candidate phrases inside that prompt. It is not a fallback. Pages have `url`, `title`, and `text`. The model may read titles. It must not read `text`. It must not look for headings. It must not replace the confirmed offer or the city.

When `completeJson` is disabled, throws, or returns nothing the gate can read, do not call Keyword Planner and do not send the candidate phrases. That refusal is `keyword_lookup_failed`. It is not handed to the plan. It may run again for the same fact version.

Code checks every proposal before it is sent:

- 2–4 words, except the confirmed offer itself when that offer is a single word such as `plumber`. That one 1-word seed may be sent.
- Contains a word from the confirmed offer or from a stored page title.
- Does not contain the city.
- Does not contain the business name.
- Does not name a service the offer and the page titles never name.

Drop duplicates. No brand seeds. Send fewer than 8 rather than invent a phrase. Store each accepted seed and each rejected seed with the reason. Call Keyword Planner with only the accepted seeds. When the model returns proposals and the gate accepts none, do not call Keyword Planner. Hand `no_keywords` to the plan.

## Lookup cache

`findStoredKeywordLookupCompletion` matches fact version, account, currency, geo, language, and `lookupVersion`. A stored one-phrase lookup, or a `measured-v1` completion, must not be reused. This change stores `lookupVersion: measured-v2`.

## What to store on each idea

From `keywordIdeaMetrics`, in the account currency:

| Field | Source |
| --- | --- |
| monthlySearches | `avgMonthlySearches`, else null |
| averageCpc | `averageCpcMicros` |
| lowTopOfPageBid | `lowTopOfPageBidMicros` |
| highTopOfPageBid | `highTopOfPageBidMicros` |
| competition | `LOW`, `MEDIUM`, or `HIGH` only. Null for `UNSPECIFIED` and `UNKNOWN` |

One `generateKeywordIdeas` request, `keywordPlanNetwork: GOOGLE_SEARCH`, one geo target, first page, 50 ideas. Currency does not change search volume. The model must not estimate volume or a bid.

## Classify once, in this order

Do this only in `buildKeywordLookupPayloadFromIdeas`. Stem match is a prefix, so `plumber` matches `plumbers` and `plumbing`. Whole-word match is wrong for those.

1. **Negative.** The phrase contains a whole word from `how to`, `diy`, `jobs`, `hiring`, `salary`, `training`, `courses`, `parts`, `wholesale`, `wikipedia`, or `free`. Record the matched term once (`diy`, `parts`), not the full idea text. A stored negative of `how to unclog a drain` does not block `diy drain cleaning`.
2. **Bare head term.** The phrase equals the offer and the offer is a single word, such as `plumber`. It is not a keyword and not a negative. A multi-word offer, such as `drain cleaning` or `water heater repair`, is not a bare head term.
3. **Irrelevant.** No prefix stem from the offer or from a sent seed. Drop it. The word `service` alone is not a stem.
4. **High intent.** What remains, and it contains `near me`, `emergency`, `24 hour`, `repair`, `replacement`, or `service`, or it equals a sent seed other than a single-word bare offer.

A phrase is kept only when it is high intent and has monthly searches, a high top-of-page bid, and a low top-of-page bid. Match type stays `PHRASE`. Max CPC is the low bid, stored as `maxCpcMicros`. Do not set it from the high bid. Do not scale it by a close rate.

When the order value is a plain number in the account currency and the low bid is more than 20% of it, store the phrase on `flagged` and do not keep it. When the low bid is within 20% and the high top-of-page bid is more than 20% of that order value, keep the phrase and record `high_bid_above_job_share` on it. That flag does not change `maxCpcMicros` and does not drop the phrase. Parse the order value as a plain number. `Number.parseFloat("1,500")` is `1` and must not be used. A value that is not a plain number is a missing order value.

The budget median is the median of the high top-of-page bids of the kept phrases. Do not require the city in the phrase text.

If Google returns no idea texts, keep the existing `keyword_lookup_failed` refusal. If Google returns ideas and fewer than 3 are kept, store the lookup as ok and let the plan refuse.

## Plan

Keywords are the kept phrases, each with its source, `maxCpcMicros`, and `high_bid_above_job_share` when that flag applies. Negatives are the matched terms.

Optional snapshot key `jobsNotTaken` is a list of terms for jobs they do not take, such as `water heater` for a plumber who does not install them. Each term is a negative. An empty or missing key adds nothing and does not block the plan. The model does not invent these terms. No UI writes `jobsNotTaken` in this phase. Tests pass it on a fixture snapshot.

Store `keptMonthlySearches`, the sum of monthly searches of the kept phrases. Show it next to weekly capacity. If the owner gave a weekly capacity and `keptMonthlySearches` is below that capacity times 4, the recommendation says this city cannot fill that capacity and a second city is a separate lookup. Do not change the dollar recommendation from that sum. Do not widen the geo.

Blockers, added in `constants/leadCampaign.js`:

- `insufficient_measured_keywords` when fewer than 3 phrases are kept.
- `order_value_missing` when the order value is missing. Remove it from the flag list.
- `no_keywords` when no seed is accepted.

Any of these refuses the plan. Do not write a keyword and do not use the $5 floor as the recommendation.

When the plan is ready, the recommendation uses this median where the old service-and-place median was used. The created budget stays the floor. The learning minimum uses this median and exists only when the median exists.

A dollar recommendation may also stop at weekly capacity only when snapshot key `clicksPerBookedJob` is a plain number. Store that assumption and show it. The owner can change it on a later fact version. If the key is missing, do not invent it and do not convert capacity into a dollar cap. No UI writes `clicksPerBookedJob` in this phase. Tests pass it on a fixture snapshot. "Not sure" for capacity does not raise the recommendation. Do not invent a close rate to set the max CPC.

`createAdGroupKeyword` in `backend/services/integrations/googleAdsCampaignClient.js` must send `maxCpcMicros` on the keyword criterion. Read-back must compare it. A keyword list that matches with a different bid is not a match. These are payload-shape edits to the existing create code. Nothing is created in Google at runtime. The bid edit and the network edit ship in this phase. Creating the paused campaign remains a later accepted-plan build.

## Networks

Google Search on. Search partners off. Display off. Update all of these. The validator alone is not enough.

- `DEFAULT_NETWORK_SETTINGS` in `backend/constants/adsCampaignIntent.js` (`targetSearchNetwork` is `true` at line 87).
- The validator in `backend/services/capabilities/adsCampaignIntentService.js` (it requires `targetSearchNetwork === true`).
- `buildSearchCampaignCreatePayload` in `backend/services/integrations/googleAdsCampaignClient.js` (it sets `targetSearchNetwork: true`).
- `backend/tests/googleAdsCampaignClient.test.js`, which asserts `targetSearchNetwork: true`.

## Show

On the intelligence-test `keyword_lookup` step, show the place text, the geo id, the account currency, the accepted seeds, the rejected seeds with reasons, and for each phrase the searches, average CPC, low bid, high bid, and competition. Show kept, negatives, and flagged separately. On a kept phrase, show `high_bid_above_job_share` when it is set. Show `keptMonthlySearches` next to weekly capacity, the city-too-small note when it applies, and the clicks-per-booked-job assumption when the owner set one.

## Tests

- Seeds do not contain the place or the business name.
- A seed that names a service absent from the offer and the page titles is rejected and stored with the reason.
- The single-word offer `plumber` may be accepted. A different 1-word seed is rejected.
- Title words may be accepted. Body text is not a source.
- `water heater repair parts` contributes the negative `parts` and is not a keyword.
- Fixture snapshot `jobsNotTaken: ['water heater']` adds the negative `water heater`. A missing `jobsNotTaken` adds nothing and does not block.
- Fixture snapshot `clicksPerBookedJob` is stored and shown. A missing `clicksPerBookedJob` does not invent a capacity dollar cap.
- `completeJson` disabled, throwing, or returning nothing the gate can read stores `keyword_lookup_failed`. Keyword Planner is not called. `expandMeasuredKeywordLookupSeeds` is not sent as the seeds.
- A mixed proposal calls Keyword Planner with only the accepted seeds.
- `plumber` is neither a keyword nor a negative. `drain cleaning` can be kept.
- `plumbers near me` matches the stem `plumber`.
- A high bid with no low bid is not kept.
- A low bid over 20% of a plain-number order value is flagged and excluded.
- A low bid within 20% and a high bid over 20% is kept with `high_bid_above_job_share`, and `maxCpcMicros` stays the low bid.
- Order value `1,500` does not parse as `1`.
- Two kept phrases store an ok lookup and the plan refuses with `insufficient_measured_keywords`.
- The median is the median high bid and does not require the city in the text.
- `keptMonthlySearches` below weekly capacity times 4 adds the city note and does not change the dollar recommendation.
- A `measured-v1` cached lookup is not reused.
- Mock ideas in `googleAdsCampaignClient` / `googleAdsGeoTargetClient.js` include a low bid and competition.
- The campaign create payload has `targetSearchNetwork: false`.
- A created keyword is read back with the same `maxCpcMicros`.

Do not add a monthly-search minimum. Do not add competitor-name detection. Do not add heading extraction. Do not widen the city from the search sum.
