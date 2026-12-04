# AI intelligence layer

**Status:** Build spec.  
**Runs after:** the operator has finished collecting and confirming the business facts.  
**Stops at:** paused campaigns and the dashboard hold on start.  
**Does not:** start spend, enable a campaign, or change the customer's facts.

Strategy thinks once and writes one plan. The keyword step is the consulting layer, and it stops at that plan. It does not create a Google Ads campaign. The model may propose up to 8 short seeds from the confirmed offer and stored page titles. Code accepts or rejects every seed. Keyword Planner is the only source of search volume and bids. The model cannot invent the city, the job value, the weekly capacity, a search volume, or a bid, and it cannot replace the confirmed offer or the city. The rest of strategy is fixed code. The plan has a business half and a marketing half. The reviewer accepts the whole plan. Build reads an accepted plan and creates the paused campaign in Google Ads. Build does not call a model and does not invent a keyword, a headline, a page, or a city. Keyword research follows [`keyword-lookup-measured.md`](./keyword-lookup-measured.md). Where that file and this one disagree on seeds, phrase keeping, the max CPC, or a missing price, that file wins.

## Upstream (before this layer)

The customer signs up first. The operator checks the signup form. Only after that check does the website get read once and stored. Blank answers may be filled as guesses. Customer answers are not overwritten. The operator checks those filled-in answers before the confirmation call. This layer does not scrape again.

## When it runs

All of these are true:

- The operator call is complete and the facts are confirmed: name, offer or offers, place, how buyers get in touch, phone, website, and order value. Order value is a number in the account currency. A range or other text is rejected on the call. Capacity is how many new jobs or enquiries they can take in a normal week, or "not sure." What usually happens next is a call back, a quote, a visit, or a booking, or "not sure." Phase `call-next-facts` adds those two answers to the operator call. The confirmation save copies them into the snapshot before keyword lookup.
- The frozen snapshot is written once when the call is confirmed, not on every save during the call. Later stages read that version only. Saving business answers during the call must not replace that handoff.
- For a call campaign, business hours are recorded when the customer knows them, as days and times in the account time zone. Free text that does not parse is the missing-hours flag. The build does not invent a schedule. A form campaign does not get a schedule.
- The scrape from onboarding is stored. Strategy does not scrape again.
- A Google Ads account is selected, linked to the MCC, and in a supported currency.

The plan stores the fact version, the scrape id, the account id and currency, and the time of the page check when a page was checked.

## What strategy decides

Strategy reads the confirmed facts, the saved scrape, and keyword research when the account can return it. It writes one plan for the recommended campaign and, when one is justified, the alternative.

The business half chooses the offer, whether a second confirmed offer is allowed, and whether the plan is viable. The marketing half chooses the action, the place, the page, the keywords, the ad, the negatives, the bidding, the budget numbers, the networks, how location is interpreted, the language, and the hours when they were confirmed and apply.

The alternative is a second real offer with the same action. The same offer with the other action is allowed only when its keywords do not overlap the recommended campaign. Call phrases and quote phrases are two lists. Overlap is the same phrase after lowercase and trim. A shared word is not an overlap. If any phrase is in both lists, the alternative is not built and the plan records `alternative_keyword_overlap`.

A call phrase contains the whole word `call`, `phone`, or `ring`. A quote phrase contains the whole word `quote`, `estimate`, or `book`. Compare after lowercase and trim. A phrase that is both is an overlap. A phrase that is neither stays on the recommended campaign only. For two different offers, overlap is the same phrase on both lists.

The plan decides the offer, the place, the action, the page, the keywords, the ad, the negatives, the bidding, a recommended budget, the created budget, the learning minimum, the networks, how location is interpreted, the language, and the hours when they were confirmed and apply.

A keyword's source is a confirmed fact, a scrape page with a short excerpt, the stored research run, or the fixed call-to-action list. A headline, description, or proof line's source is a confirmed fact, a scrape page with a short excerpt, or that same list. Calls use `Call now` or `Request a call`. A form uses `Get a quote`. `Book today` is allowed only when what happens next is a booking. Any other answer, including "not sure," does not use it. An item with no source fails the plan.

## Research

### Keywords

One Keyword Planner call for the frozen snapshot. It needs a developer token with at least basic access. Test access does not return real numbers.

Resolve the place and the language to Google's ids before the call: `geoTargetConstants/{id}` and `languageConstants/{id}`. Store those ids on the lookup. Do not send the raw words. The place is the first confirmed area that is not blank. If Google does not resolve that area, do not try a later area and do not call Keyword Planner. That refusal is `no_place`. A language that does not resolve is `no_language`.

The city they entered is the Keyword Planner location. It is not part of the seed text. The model proposes 1 to 8 short seeds for the first confirmed service. Code sends a seed only when it is grounded in the confirmed offer or a stored page title, does not contain the city or the business name, and does not name a service the site never names. A single-word offer may be the one 1-word seed. Store accepted seeds and rejected seeds with the reason. If none are accepted, do not call Keyword Planner. That refusal is `no_keywords`.

Planner returns the volume, the average cost per click, the low and high top-of-page bids, and the competition label. Keep a phrase when it is high intent and has monthly searches, a low top-of-page bid, and a high top-of-page bid. Those bids are the price of the top ad block. They do not set the max CPC, and a low bid over 20% of the job value does not drop the phrase. A single-word offer, such as `plumber`, is not a keyword. Fewer than 3 kept phrases stores the lookup and the plan refuses with `insufficient_measured_keywords`. Google returning no idea texts is `keyword_lookup_failed`. Do not keep the offer plus the city as an unmeasured fallback keyword.

Sum the monthly searches of the kept phrases and show that sum next to weekly capacity as search volume. Searches are not clicks or jobs. If it is below weekly capacity times 4, say this city cannot fill that capacity from these searches, and that searches are not jobs. A larger search total does not mean the searches cover the jobs. Do not change the dollar recommendation from that sum, and do not widen the city. The median of the high top-of-page bids is market context on a learning plan. It does not set the bid or the budget. The same low and high bids on two phrases are a Planner grouping note, not an error.

### First campaign

Gross profit is half the plain-number job value until the owner enters `grossProfitPerJob`. Store `assumedGrossMargin` `0.5` and `estimatedGrossProfit`. The target cost to win one booked job is 20% of the job value. Store it as `targetCostPerJob`. On a $350 job that is $70, about 40% of the $175 gross profit. That figure is the cost of one job, not the cost of one click. When a plain-number gross profit is known and `targetCostPerJob` is above that profit, store a loud warning. The warning does not refuse the plan and does not choose the profit share. Until that share is named, `targetCostPerJob` stays 20% of the job value.

The lookup stores Planner prices and which phrases were kept. It does not store the max CPC. `generateImmutableMarketingAiPlan` sets `maxCpcMicros` and `campaignMode` from the snapshot. `KEYWORD_LOOKUP_COMPLETION_VERSION` for this change is `measured-v4`. A phrase with no low bid or no high bid is not kept.

When `clicksPerBookedJob` is missing, the plan is `campaignMode: learning`. Do not invent a measured click count. Store `learningClickDivisor` 5, `learningClicksPerDay` 3, and `viabilityBidFraction` 0.25, and show them. `lowestLowTopOfPageBid` is the lowest low top-of-page bid among kept phrases. The learning max CPC is `min(lowestLowTopOfPageBid, targetCostPerJob / 5)`. The learning daily budget is `min(learning max CPC * 3, targetCostPerJob)`. On a $350 job and a $530 low bid, the bid is $14 and the daily budget is $42, about 3 clicks a day. A low bid of $8 bids $8. `maxCpcMicros` and `bidCapMicros` are that learning max CPC. They are not raised to the $5 floor. The recommendation and the learning minimum are the learning daily budget. The created budget is the learning daily budget, raised to the floor only when the formula is below it. That raise does not change the bid. Do not cap the learning budget at the starter ceiling, and do not add `budget_below_ceiling` when $42 exceeds a $10 ceiling. Do not show the $10 ceiling as a second recommendation. When the learning max CPC is under 25% of the cheapest low top-of-page bid, store `viabilityWarning`. On the $530 case, $14 is about 2.6% of $530, so the warning is stored. It states the low top-of-page bid, its currency, the job value, that the campaign may get few or no impressions, and that no impressions means no learning. The warning does not refuse the plan. The review screen requires an explicit acknowledgment before the plan is treated as accepted. Show the currency code beside every bid. A bid currency that differs from the job-value currency refuses with `bid_currency_mismatch`. A missing order value, including "Not sure", remains `order_value_missing`. Do not invent a job value. `generateImmutableMarketingAiPlan` applies the learning formulas above using `LEARNING_CLICK_DIVISOR` and `LEARNING_CLICKS_PER_DAY` from `backend/constants/leadCampaign.js`; it does not use the daily floor as the bid or cap the learning recommendation at the starter ceiling.

When `clicksPerBookedJob` is a plain number on the snapshot, the plan is `campaignMode: measured`. This phase does not read historical Google Ads conversions. `maxCpcMicros` and `bidCapMicros` are `targetCostPerJob` divided by that count. A low top-of-page bid above that max CPC still keeps the phrase. A measured bid above the daily ceiling does not refuse the plan and does not add `budget_below_ceiling`. Show clicks per day as the capped recommendation divided by that bid, including a fraction below 1. Seven clicks on a $350 starter job is a $10 bid and 1 click a day. Five clicks is a $14 bid and less than one click a day. Both stay `ready`. A later real gross profit replaces the 50% assumption and does not change this formula. The running code still drops phrases on the old 20% rule until this section is built.

### Budget

Three numbers. A month is 30 days. The 30 clicks are per campaign.

- The floor only lets the paused campaign exist. Do not use the floor as the bid or as the recommendation. Raise the created budget to the floor only when the learning or measured formula is below it. That raise does not change the max CPC. When it happens, the review screen says the floor raised the budget only.
- The recommendation is advice. The dashboard shows it, and it is not the amount required to start. On a learning plan it is the learning daily budget from the First campaign section, not the plan ceiling. On a measured plan, start from the measured max CPC times 10 clicks a day, then stop at `targetCostPerJob`. Do not use the high top-of-page bid or the average. Do not cap either recommendation at the starter ceiling, and do not show that ceiling as a second recommendation. Show clicks per day as that recommendation divided by the max CPC. Also show about 30 times the daily amount as the month, and say Google may spend up to 2 times the daily budget on a single day. Also stop at weekly capacity when a measured clicks-per-booked-job exists. Store that count and show it. If it is not measured, the plan stays a learning plan. Do not invent it and do not convert capacity into a dollar cap. "Not sure" for capacity does not raise the recommendation. A missing capacity does not raise it either. Search volume is not a job count.
- On a learning plan the learning minimum is the learning daily budget. On a measured plan the learning minimum is the measured max CPC per day, and a bid above the starter ceiling does not refuse the plan. When fewer than 3 phrases are kept, or the order value is missing, the plan is refused. This spec does not start spend.

Do not refuse `budget_below_ceiling` because a learning budget or a measured max CPC is above the starter ceiling. Also refuse for `insufficient_measured_keywords` and `order_value_missing`. The customer's budget confirmation is the next product step. The recommendation is what the dashboard shows. Creating the paused campaign waits until the reviewer accepts the plan.

### Landing page

A page is required when the action is a form, or when a website was confirmed. The check uses the stored scrape. It does not fetch again. A homepage is valid when the offer is in the stored text. A call campaign with no website has no page to check. No usable scrape, when a page is required, refuses the plan. That refusal is not `no_offer`.

### Hours and language

Confirmed hours that parse as days and times go on a call campaign's schedule and call asset. A form campaign does not get a schedule. Every country uses English unless the confirmed facts name another language.

On a learning plan the per-keyword max CPC is `min(lowestLowTopOfPageBid, targetCostPerJob / 5)`. On a measured plan it is `targetCostPerJob` divided by the measured clicks per booked job. A broad single-word offer does not set it. Do not invent a measured click count. The low top-of-page bid stays on the phrase as the price of the top block and is not itself the bid.

## Blockers and flags

Blockers stop the plan. The customer sees "We're working on it." The operator owns the next step.

| Code | When |
| --- | --- |
| `no_offer` | No confirmed offer |
| `no_place` | No place, or the first non-blank area cannot be resolved |
| `no_language` | The language cannot be resolved |
| `no_ads_account` | No selected Google Ads account, not linked to the manager account, or not in a supported currency |
| `page_unreachable` | A page is required and the stored scrape has no usable page |
| `page_missing_offer` | A checked page does not state the offer |
| `form_without_website` | The action is a form and there is no website |
| `restricted_category` | Cannabis, firearms, gambling, cryptocurrency, or adult services |
| `insufficient_headlines` | Fewer than Google's minimum of 3 headlines |
| `insufficient_descriptions` | Fewer than Google's minimum of 2 descriptions |
| `no_keywords` | No seed was accepted |
| `insufficient_measured_keywords` | Fewer than 3 priced high-intent phrases were kept |
| `order_value_missing` | The order value is missing or is not a plain number in the account currency |
| `bid_currency_mismatch` | A bid's currency code differs from the currency of the job value |
| `negatives_missing` | The negative list is empty after the baseline list is applied |
| `budget_below_ceiling` | Not used when the only cause is a top-of-page price, a learning budget, or a measured max CPC above the daily ceiling. Show clicks per day instead |

`keyword_lookup_failed` is not a blocker. Nothing is stored and no plan is written. The lookup may run again for the same fact version. The customer sees "We're working on it."

Flags stay on a plan that is still `ready`. The reviewer sees them: not HTTPS, phone layout not confirmed, form not found in the HTML, fewer than 8 headlines, a possible trademark, missing hours, missing capacity (`capacity_missing`), missing what usually happens next (`next_step_missing`), calls changed to a form (`call_downgraded_to_form`), or no page check yet (`page_not_verified`). A learning plan shows the top-of-page bids and does not flag a phrase for them. A missing order value is the blocker `order_value_missing`, not a flag. "Not sure" is an answer and sets neither `capacity_missing` nor `next_step_missing`. A missing capacity does not raise the recommendation. A missing next step does not allow `Book today`. An optional owner list of jobs they do not take becomes extra negatives. An empty list adds nothing and does not block the plan.

## Plan status

| Status | Who sets it |
| --- | --- |
| `refused` | Strategy, when a blocker fires |
| `ready` | Strategy, when the plan has no blocker |
| `sent_back` | The reviewer, from `ready` before build or `internal_review` after build. Strategy rewrites the plan when the reason permits a same-fact rewrite. |
| `accepted` | The reviewer, for the whole plan |
| `built` | Build, after the paused campaign is created |
| `stale` | A change of fact version, scrape id, or account id and currency. A plan is also `stale` 14 days after its page check. A call campaign with no page check does not expire on that rule. |
| `internal_review` | Read-back, when the campaign does not match the plan |

Every review or build action checks staleness when it acts; it does not trust the stored status. A stale plan is not accepted, sent back, or built. It remains stale and the operator owns reconfirming the facts. No phase writes a replacement for the same fact version. Reconfirmation writes a new fact version, which runs keyword lookup again and then writes a new plan.

Build runs only for `accepted`. One current plan is stored on the business for each fact version. A sent-back plan and a stale plan are kept. A rewrite is a new plan that points at the sent-back plan and the reason. The old plan is not overwritten and is not built. The reviewer sees the newest plan. An older plan is not actionable.

## Read-back

After the last create, read the campaign back and compare networks, location interpretation, language, schedule, the created budget, bidding, keywords, final URL, headlines, and descriptions. Compare the created budget, which is the floor. Read back that the campaign, the ad group, and the ad are paused. Do not compare or write the recommendation. Lowercase keywords, ignore a trailing slash on a URL, and sort lists before comparing. A difference that is only normalization is not a failure.

When one field still differs, reapply that field from the plan and read it back again. When more than one field differs, or the same field differs after the reapply, the slot goes to internal review. Do not keep editing it. A plan is `internal_review` when any of its campaign slots is in internal review.

## Send-back and stale facts

A send-back reason limits what the next plan may change. A new plan may change only the fields named for that reason. Any other difference is rejected. If the offer or the action changes, the alternative is decided again.

For `ad_copy_off_brand` and `other`, the reviewer marks at least one item id to remove. The ids must be items on that plan and must be within the fields named for the reason. The reviewer does not supply free text, replacement values, or new facts. For `proof_line_weak`, the reviewer marks the proof-line item id. A first plan stores every sourced candidate headline, description, proof line, keyword, and usable scrape page with a stable id and fixed rank. The rewrite removes every marked item in its send-back chain and backfills from the next-ranked unmarked candidate. An exhausted candidate list uses the existing blocker. This applies only to the fields that the reason allows.

For `offer_not_clear`, strategy chooses the next eligible confirmed offer after the prior plan's offer in frozen snapshot order. A later `offer_not_clear` continues after the offer selected by the prior rewrite; it never wraps to an earlier offer. For `wrong_action`, strategy chooses the other action only when the frozen facts support it. For `page_mismatch`, strategy chooses the next-ranked usable page after the prior plan's selected page from the stored scrape that states the offer; it never returns to an earlier page in that send-back chain. If those rules cannot produce the required item, the existing applicable blocker fires. `place_not_clear` has no same-fact rewrite: write-plan hands it to the operator as `reconfirmation_required`, writes no child plan, and the sent-back plan remains until reconfirmation makes it stale.

`readback_mismatch` is a send-back reason only from `internal_review`. It allows no fields to change. Strategy writes an exact child plan pointing to the prior plan. After the reviewer accepts it, build reapplies that plan to the existing paused campaign. It does not create another campaign.

Before build, the reviewer sets `sent_back` from `ready` and nothing exists in Google Ads. After build, the reviewer sets `sent_back` from `internal_review`; a new plan updates the existing paused campaign. Keywords and ads that are not in the new plan are removed from that campaign. It does not create another campaign.

| Reason | Fields the next plan may change |
| --- | --- |
| `offer_not_clear` | offer, keywords, headlines, descriptions, final URL |
| `place_not_clear` | place, keywords, geo |
| `wrong_action` | action, keywords, headlines, descriptions, call asset |
| `page_mismatch` | final URL, headlines, descriptions |
| `proof_line_weak` | proof line, headlines, descriptions |
| `ad_copy_off_brand` | headlines, descriptions |
| `other` | headlines, descriptions, keywords |
| `readback_mismatch` | no fields; exact child plan |

Replacing the ad does not satisfy a send-back whose scope is the place, the action, or the keywords. That send-back needs a new plan. The plan is stale when the fact version, the scrape id, or the account id and currency differ from the values stored on the plan. A stale plan is not built.

## Build order

Build runs only for a plan in `accepted`. It refuses a stale plan, a plan with a blocker, or a plan whose account id or currency differs from the stored values. It creates each object once and reuses the stored id on retry. It copies networks, presence targeting, language, negatives, keywords, the ad, the call asset, and the created budget from the plan. Search Partners stay off. The Display Network stays off. Search is the only channel. People merely interested in the location stay off. If a step fails, it stops without substituting a different headline, keyword, or city.

The current create path still turns Search Partners on in `backend/constants/adsCampaignIntent.js`. Applying this spec means every create path reads the plan. A campaign is not created without an `accepted` plan.

## Procedure

The rules above are the contract. If a procedure step and a rule disagree, the rule wins. These steps are the order strategy and build follow. A step looks only at the facts named in that step.

### Strategy, in order

1. **Stop if the facts are not confirmed.** Look at name, offer, place, contact method, phone, website, order value, capacity, and what usually happens next. Missing offer or place refuses the plan. A missing order value is the blocker `order_value_missing`. A missing capacity is `capacity_missing`. A missing next step is `next_step_missing`. Anything else that can wait becomes a flag.
2. **Pick one offer.** Use the confirmed list. Keep an offer only when it appears in the stored scrape, or, for a call campaign with no site, when the customer confirmed it. A missing scrape when a page is required is `page_unreachable`, not `no_offer`.
3. **Pick one place.** Use the place and the ids stored on the lookup. Do not resolve again. Do not call Keyword Planner again.
4. **Pick one action.** Use how buyers reach the business. Calls only when the country allows them and a valid phone is present. If buyers phone but the country or the phone cannot support calls, the action is a form and the plan is flagged `call_downgraded_to_form`. Strategy does not write a call campaign without a valid phone. A form with no website is `form_without_website`.
5. **Check the category.** Refuse cannabis, firearms, gambling, cryptocurrency, and adult services.
6. **Check the page.** Use the stored scrape when a page is required. Do not fetch again. Refuse when it has no usable page or does not state the offer. Flag HTTP, an unclear phone layout, or a form that was not in the HTML. A call campaign with no site skips this step.
7. **Choose keywords.** Read the stored lookup. Use its kept phrases and its negatives. Do not read a max CPC from the lookup. Do not drop a phrase for a high top-of-page bid. Do not call Keyword Planner again. Do not call a model again. Fewer than 3 kept phrases refuses the plan with `insufficient_measured_keywords`. Do not write the offer plus the city as a fallback keyword.
8. **Decide the alternative.** Prefer a second offer. For the same offer and the other action, split call phrases from quote phrases using the word lists above. Overlap is the same phrase after lowercase and trim. If any phrase is in both lists, do not build the alternative.
9. **Write the ad.** Headlines and descriptions come from the offer, the place, one proof line, and the call-to-action list for that action. Drop a headline longer than 30 characters, a description or proof line longer than 90 characters, a line cut mid-word, navigation text, and a phone number run into the sentence. Drop a price, a guarantee, "same-day," or a license unless the owner or the stored page says it. Do not cut a line to make it fit. After that filter, refuse fewer than three headlines or fewer than two descriptions. A proof line that fails the same checks refuses the plan. Flag fewer than eight headlines only when the minimum already survived. Scraped navigation is not a reviewable ad.
10. **Set the budget numbers.** Read kept phrases from the lookup and set `maxCpcMicros` here. On a learning plan set `maxCpcMicros` and `bidCapMicros` to `min(lowestLowTopOfPageBid, targetCostPerJob / 5)`. Do not raise that bid to the $5 floor. Set the recommendation and the learning minimum to `min(that bid * 3, targetCostPerJob)`. Set the created budget to the same amount, and raise only the created budget to the floor when the formula is below it. Show `learningClickDivisor` 5, `learningClicksPerDay` 3, and `viabilityBidFraction` 0.25. When the bid is under 25% of the cheapest low top-of-page bid, store `viabilityWarning` and require an explicit acknowledgment before the plan is treated as accepted. On a measured plan set `maxCpcMicros` and `bidCapMicros` from `targetCostPerJob` divided by the measured click count, and the recommendation from that max CPC times 10 clicks a day, capped at `targetCostPerJob`. Do not use the high top-of-page bid or the average as the bid. Do not cap either budget at the starter ceiling and do not show that ceiling as a second recommendation. A result above that ceiling does not refuse the plan. Show clicks per day as the recommendation divided by the max CPC, the monthly total as about 30 times the daily amount, and that Google may spend up to 2 times the daily budget on a single day. The readable strategy says this is a learning campaign when no click count is known, and that the top-of-page price is not the bid. Apply the baseline negatives `septic`, `jobs`, `careers`, `diy`, `free`, `how to`, and `parts`, then remove a term the client sells. An empty list refuses with `negatives_missing`. Store the stop rule: pause for human review, whichever comes first, after about 25 clicks with zero calls, after spend of about 2 times `targetCostPerJob` with zero calls, or after about 7 days with no meaningful impressions. A later watcher reads clicks, spend, calls, and impressions and notifies a person. "Meaningful impressions" stays unnamed until that number is set. Calls shorter than 60 seconds are shown in the review and are not counted. The counted call length stays 60 seconds. When a plain-number gross profit is known and `targetCostPerJob` is above that profit, store a loud warning. The warning does not refuse the plan and does not choose the profit share. Show the currency code beside every bid. Apply a weekly-capacity dollar cap only when clicks per booked job is measured, and show that count. Show the kept search total next to capacity as searches, not as jobs. Show `assumedGrossMargin`, `estimatedGrossProfit`, and `targetCostPerJob`. List rejected seeds and phrases with searches but no bid as research gaps. They are not blockers. Name Local Services Ads as an option when the viability warning is present. Do not set them up. Also refuse when fewer than 3 phrases were kept, when the order value is missing, or when a bid currency differs from the job-value currency.
11. **Write the plan.** Any blocker makes the status `refused` and names the operator as the owner. Flags stay on a `ready` plan. Store the fact version, the scrape id, the account id and currency, and the time of the page check when a page was checked.

### Build, in order

1. **Read an accepted plan.** Refuse a stale plan, a plan with a blocker, or a plan whose account id or currency differs. Do not read the website again.
2. **Create or reuse** the conversion, the paused campaign at the created budget, the negatives, one ad group, the keywords, one ad, and the call asset. Copy each field from the plan. Set location to presence only when the paused campaign is created. Search Partners stay off. The Display Network stays off. People merely interested in the location stay off. On a retry, reuse the stored id. Build the recommended campaign, and the alternative when the plan has one. Each campaign is its own slot. When an accepted plan replaces a built plan, update the existing paused campaign. Remove keywords and ads that are not in the new plan. Do not create another campaign. A client open 24/7 keeps the all-day schedule.
3. **Read the campaign back.** Compare the created budget. Read back that the campaign, the ad group, and the ad are paused. Ignore lowercase and a trailing slash. One remaining difference is reapplied once. Two differences, or the same difference after the reapply, send the slot to `internal_review`.
4. **Stop.** Set the plan to `built`. The campaign stays paused. Before turn-on, call tracking is a setup check: the conversion exists and is active, call reporting is on, the call button is on the campaign, and the phone number is verified. A real counted call is the first-days check after turn-on, and the counted length stays 60 seconds. A form campaign still needs a test submission before turn-on. The account also needs a working payment method, must not be suspended, and the ad must be approved. Phase `start-gate` holds the customer's start. When a learning minimum exists, the dashboard shows it beside the recommendation and holds start below that amount. When it does not exist, start uses the floor and the ceiling only. The button that enables the campaign is the next product step, and it does not enable the campaign until that setup check has passed.

## Added rules

These four rules are added. They do not replace a rule above.

1. **No invented close rate.** Do not ask how many clicks become a booked job on the first call, and do not invent that count. Until it is measured, the plan is a learning plan and the max CPC is `min(lowestLowTopOfPageBid, targetCostPerJob / 5)`. The 5 and the 3 clicks a day are shown assumptions. Gross profit is assumed at half the job value until the owner enters a real gross profit per job. The target cost of one booked job is 20% of the job value and is not a per-click bid. When `clicksPerBookedJob` is a plain number on the snapshot, the next plan divides that target by the count. This phase does not read historical Google Ads conversions. The learning campaign pauses for human review, whichever comes first: about 25 clicks with zero calls, spend of about 2 times the target cost with zero calls, or about 7 days with no meaningful impressions. A later watcher reads clicks, spend, calls, and impressions and notifies a person. "Meaningful impressions" stays unnamed until that number is set. Calls shorter than 60 seconds are shown in the review and are not counted.
2. **The first plan does not correct rough research or jobs versus leads.** Capacity is the confirmed weekly number, or "not sure." "Not sure" does not raise the recommendation. Search terms, cost, and leads from the live campaign are what improve the next plan.
3. **This product stops at a lead.** A result is a call or a form. Whether that lead becomes a paid job is outside this plan. The page check stays: the ad still has to open a page that states the offer.
4. **A learning plan starts at the learning daily budget.** That budget is `min(learning max CPC * 3, targetCostPerJob)`, and the max CPC is `min(lowestLowTopOfPageBid, targetCostPerJob / 5)`. The $5 floor may raise the created budget only, and it must not raise the bid. Show clicks per day beside the budget, the monthly total, and that Google may spend up to 2 times the daily budget on a single day. Do not replace those amounts with the $10 ceiling, and do not show that ceiling as a second recommendation. When the bid is under 25% of the cheapest low top-of-page bid, the review screen shows the viability warning and requires an explicit acknowledgment. That warning does not refuse the plan. `ready` means review, not launch. On a measured plan, do not refuse because the measured max CPC is above the starter ceiling. The reviewer accepts the whole plan before anything is created. The learning plan is replaced when clicks per booked job is measured.

## Phases

The runner implements one phase at a time. A phase may be large. Do not split a phase into smaller phases. A phase implements only the rules named for it. If a phase and a rule above disagree, the rule wins.

The only model call in strategy is the seed proposal inside keyword lookup. Code accepts or rejects every seed and decides which phrases are kept, the max CPC, the negatives, and the budget. The code also decides the offer, the place, the action, the page, the category, the alternative, the hours, the language, and the status. Headlines and descriptions are assembled from the offer, the place, one proof line from the stored scrape, and the call-to-action list. Each line keeps its source. A line with no source fails the plan. The reviewer is the human judgment. Build does not call a model.

| Phase | Id | Starts when | Writes |
| --- | --- | --- | --- |
| 1 | `call-next-facts` | The operator saves the call answers | Capacity and what usually happens next. The confirmation save copies them into the snapshot |
| 2 | `keyword-lookup-seed` | Called by phase 4 | Nothing. Returns the seeds |
| 3 | `keyword-lookup-place` | Called by phase 4 | Nothing. Returns the ids |
| 4 | `keyword-lookup-ideas` | The confirmation writes `setup_call_confirmed` | One stored lookup, or a refusal code |
| 5 | `write-plan` | A stored lookup or a lookup refusal; a `sent_back` plan; a new fact version | One plan, `ready` or `refused` |
| 6 | `review-plan` | A reviewer opens the current `ready` plan or an `internal_review` plan | `accepted` or `sent_back` |
| 7 | `build-plan` | The plan becomes `accepted` | The paused campaign or campaigns, then `built` or `internal_review` |
| 8 | `start-gate` | The customer opens the start screen for a `built` plan | The dashboard hold. The campaign stays paused |

Phase 1 is built before phase 4 runs on real businesses. Phase 5 waits for phase 1 and phase 4.

### 1. `call-next-facts`

Ask two questions on the operator call. Capacity is how many new jobs or enquiries they can take in a normal week, or "not sure." What usually happens next is a call back, a quote, a visit, or a booking, or "not sure." Store "not sure" as not sure. Do not turn it into a number.

Save both answers with the call's business answers. The setup-call confirmation copies them into the snapshot it writes. Do not write to a snapshot after it is frozen.

Do not ask how many enquiries become paying jobs, or how much a job leaves after direct costs. Order value and hours stay as they are. Do not call Google. Do not write a plan.

### 2. `keyword-lookup-seed`

Follow [`keyword-lookup-measured.md`](./keyword-lookup-measured.md). The model may propose the seeds. Code accepts or rejects each one. Return the fact version, the place text, the language word, the accepted seeds, and the rejected seeds with reasons. Do not resolve an id, call Keyword Planner, or store anything. Do not send a seed that contains the city.

### 3. `keyword-lookup-place`

Follow `keyword-lookup-place.md`. Return the fact version, the place text, the seeds unchanged, the geo target resource name, and the language resource name. Do not call Keyword Planner. Do not store anything.

### 4. `keyword-lookup-ideas`

Run once when the confirmation writes `setup_call_confirmed`. Read that snapshot. Run phase 2, then phase 3, then follow [`keyword-lookup-measured.md`](./keyword-lookup-measured.md) for the Planner call, the stored prices, and the classification. Planner is the only source of volume and bids.

When phase 2 is not ok, phase 3 returns `no_place` or `no_language`, the account check returns `no_ads_account`, or the seed gate accepts nothing and returns `no_keywords`, hand that code to phase 5. Do not call Keyword Planner and do not store a lookup. `keyword_lookup_failed`, including a disabled or failed `completeJson` call, is not handed on. It may run again for the same fact version.

The stored lookup holds the geo and language ids. Later phases do not resolve them again. Do not write the plan or create a campaign.

### 5. `write-plan`

Run **Strategy, in order**, steps 1 to 11. Read the frozen snapshot, the saved scrape, and the stored lookup. Use the lookup's kept phrases and negatives. Set the max CPC in the budget step. Do not call Keyword Planner again. Do not scrape again. Do not call a model. The seed proposal already happened in keyword lookup.

When phase 4 hands on a refusal code, write a `refused` plan with that code. The operator owns it.

Apply **What strategy decides**, **Budget**, **Landing page**, **Hours and language**, **Blockers and flags**, and **Plan status**. Store the fact version, the scrape id, the account id and currency, and the time of the page check.

On a `sent_back` plan, read that plan, its reason, and its marked item ids where that reason permits them. Store ranked, sourced candidates on every first plan. Follow **Send-back and stale facts** for the one permitted rewrite. `place_not_clear` writes no child plan and hands the plan to the operator as `reconfirmation_required`. `readback_mismatch` writes an exact child plan. Any other difference is rejected. If the offer or the action changes, decide the alternative again.

Mark a plan `stale` when its fact version, scrape id, or account id and currency no longer match, or 14 days after its page check. A call campaign with no page check does not expire on that rule. A stale plan has no same-fact replacement. The operator reconfirms, creating a new fact version, which is looked up again in phase 4 and then planned here.

Keep every plan. Do not overwrite a sent-back or stale plan. The reviewer sees the newest plan for that fact version. Do not create anything in Google Ads. Do not accept the plan.

### 6. `review-plan`

The reviewer sees the current, newest `ready` plan, including its flags, or an `internal_review` plan after read-back. Before an action, compare the plan's stored fact version, scrape id, account id, currency, and page-check age with the current values. A stale plan is marked `stale`, is not accepted or sent back, and goes to the operator for reconfirmation.

From `ready`, accept sets `accepted` for the whole plan or send back sets `sent_back` with one reason from **Send-back and stale facts** other than `readback_mismatch`. `ad_copy_off_brand` and `other` require one or more valid marked item ids; `proof_line_weak` requires a valid marked proof-line id. From `internal_review`, the reviewer may send back with `readback_mismatch` or an existing reason when the plan content needs correction. `readback_mismatch` has no marked ids. There is no partial acceptance. Nothing accepts a plan automatically.

An accept request for `accepted` returns that status without another side effect. Review actions for `refused`, `sent_back`, `built`, stale, or non-current plans are rejected and return their current status. The runner observes only the `ready` to `accepted` transition to start build, and only a permitted transition to `sent_back` to start write-plan.

A `refused` plan goes to the operator, not the reviewer. The operator corrects the facts and confirms again. That is a new fact version.

Before build, nothing exists in Google Ads. After an `internal_review` send-back, the existing paused campaign remains the target. This phase does not create a campaign.

### 7. `build-plan`

Run **Build order** and **Build, in order**, steps 1 to 4. Build only an `accepted` plan. Refuse a stale plan, a plan with a blocker, or a plan whose account id or currency differs. Do not call a model. Do not read the website again.

Build the recommended campaign. Build the alternative when the plan has one. Each campaign is read back on its own.

Create each object once and reuse the stored id on retry. Copy the fields from the plan. The created budget is the floor. Search Partners stay off. The Display Network stays off. People merely interested in the location stay off. Every create path reads the plan. A campaign is not created without an `accepted` plan. Read back that the campaign, the ad group, and the ad are paused.

When an accepted plan replaces a built plan or `internal_review` plan, update the existing paused campaign using the provider ids in its parent-plan chain. Remove keywords and ads that are not in the new plan. Do not create another campaign.

Read each campaign back. One remaining difference is reapplied once. Two differences, or the same difference after the reapply, set that campaign and its plan to `internal_review`. Do not retry it or edit it again. The reviewer sends the plan back. Set the plan to `built` only when every campaign slot matches. When one slot is built and another is internal review, preserve the built slot and leave the plan `internal_review`.

Do not start spend. Do not change the recommendation.

### 8. `start-gate`

Read a `built` plan. The campaign stays paused. Show the recommendation, clicks per day, the assumed gross margin, the estimated gross profit, and the target cost per job. A learning plan shows the $14-style bid and the learning daily budget, and a high top-of-page price does not block that start. A measured plan whose max CPC is above the starter ceiling may also start.

This phase does not enable the campaign and does not spend. The customer's budget confirmation and the button that enables the campaign belong to the next product step. Before turn-on, call tracking is a setup check: the conversion exists and is active, call reporting is on, the call button is on the campaign, and the phone number is verified. A real counted call is the first-days check after turn-on. A form campaign still needs a test submission before turn-on. The account needs a working payment method, must not be suspended, and the ad must be approved. Calls shorter than 60 seconds are shown in the review and are not counted. The counted call length stays 60 seconds.

## Related docs

- [`lead-campaign-mvp.md`](./lead-campaign-mvp.md) — product invariants and customer flow.
- [`keyword-lookup-measured.md`](./keyword-lookup-measured.md) — the consulting keyword step. It wins on seeds, phrase keeping, the max CPC, and a missing price.
