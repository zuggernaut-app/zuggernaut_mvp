# AI intelligence layer

**Status:** Build spec.  
**Runs after:** the operator has finished collecting and confirming the business facts.  
**Stops at:** one accepted plan. Creation of one or two paused search campaigns follows that accept.  
**Does not:** start spend, or change the customer's facts.

Strategy thinks once and writes one plan. The plan has a business half and a marketing half. The reviewer accepts the whole plan. Build reads an accepted plan and creates it in Google Ads. Build does not call a model and does not invent a keyword, a headline, a page, or a city.

## When it runs

All of these are true:

- The operator call is complete and the facts are confirmed: name, offer or offers, place, how buyers get in touch, phone, website, and order value. Order value is a number in the account currency. A range or other text is rejected on the call. Capacity is how many new jobs or enquiries they can take in a normal week, or "not sure." What usually happens next is a call back, a quote, a visit, or a booking, or "not sure."
- For a call campaign, business hours are recorded when the customer knows them, as days and times in the account time zone. Free text that does not parse is the missing-hours flag. The build does not invent a schedule. A form campaign does not get a schedule.
- The scrape from onboarding is stored. Strategy does not scrape again.
- A Google Ads account is selected, linked to the MCC, and in a supported currency.

The plan stores the fact version, the scrape id, and the account id and currency it was written against.

## What strategy decides

Strategy reads the confirmed facts, the saved scrape, and keyword research when the account can return it. It writes one plan for the recommended campaign and, when one is justified, the alternative.

The business half chooses the offer, whether a second confirmed offer is allowed, and whether the plan is viable. The marketing half chooses the action, the place, the page, the keywords, the ad, the negatives, the bidding, the budget numbers, the networks, how location is interpreted, the language, and the hours when they were confirmed and apply.

The alternative is a second real offer with the same action. The same offer with the other action is allowed only when its keywords do not overlap the recommended campaign. Call phrases and quote phrases are two lists. Overlap is the same phrase after lowercase and trim. A shared word is not an overlap. If any phrase is in both lists, the alternative is not built and the plan records `alternative_keyword_overlap`.

The plan decides the offer, the place, the action, the page, the keywords, the ad, the negatives, the bidding, a recommended budget, the created budget, the learning minimum, the networks, how location is interpreted, the language, and the hours when they were confirmed and apply.

A keyword's source is a confirmed fact, a scrape page with a short excerpt, the stored research run, or the fixed call-to-action list. A headline, description, or proof line's source is a confirmed fact, a scrape page with a short excerpt, or that same list. Calls use `Call now` or `Request a call`. A form uses `Get a quote`. `Book today` is allowed only when what happens next is a booking. Any other answer, including "not sure," does not use it. An item with no source fails the plan.

## Research

### Keywords

One Keyword Planner call for the frozen snapshot. It needs a developer token with at least basic access. Test access does not return real numbers.

Resolve the place and the language to Google's ids before the call: `geoTargetConstants/{id}` and `languageConstants/{id}`. Cache those ids. Do not send the raw words. If the call confirmed more than one area, use the first area Google resolves, and store that place. Do not attach the other areas to the same request. If none resolve, do not call Google. That refusal is `no_place`.

Send every confirmed offer with that one place name as the seeds. A seed is cut on a word boundary to at most 80 characters and 10 words. Store the seed that was sent. Do not invent a different service name. If nothing remains after the cut, skip that offer's seed.

When research is missing or unmeasured, keep the phrases, rank measured ones first, and add the flag `keyword_research_unmeasured`. Do not drop a phrase because its volume is zero or missing. Do not refuse the plan because Google returned no cost. The reviewer sees that flag before anything is created. Drop a phrase only when it is off intent: how-to, DIY, jobs, hiring, salary, training, courses, wholesale, or wikipedia.

Keep 5 to 20 phrases when that many exist. Fewer than 5 is the flag `few_keywords`. Zero on-intent phrases is the blocker `no_keywords`. A broad on-intent phrase such as "plumbing" may stay in that list. The median cost per click is taken only from measured phrases that include both the confirmed service and the place. A broad phrase does not set the cost, the recommendation, the learning minimum, or the bid cap. The average is not used.

### Budget

Three numbers. A month is 30 days. The 30 clicks are per campaign.

- The floor only lets the paused campaign exist. Do not use the floor as the recommendation. The created budget is the floor.
- The recommendation is advice. The dashboard shows it, and it is not the amount required to start. Compute it from the median cost per click of the measured service-and-place phrases, starting at 10 clicks a day. Do not use the average. When the order value is a number, do not recommend more per day than that order spread over 30 days, and do not go below the floor. Cap the recommendation at the plan ceiling and say so. "Not sure" for capacity does not raise the recommendation.
- The learning minimum is the amount required to start. It is that same median times 30 clicks, divided by 30 days. It is set only when that median exists. This spec does not start spend. The dashboard shows it beside the recommendation and blocks the customer's start while the budget is below it, and says the campaign cannot learn on less. A missing cost does not refuse the plan.

Refuse only when the plan ceiling is below the learning minimum. That code is `budget_below_ceiling`. When the median cost per click is missing, do not refuse on this rule. The campaign is still created at the floor until the customer confirms a budget. The recommendation is what the dashboard shows.

### Landing page

A page is required when the action is a form, or when a website was confirmed. The check uses the stored scrape. It does not fetch again. A homepage is valid when the offer is in the stored text. A call campaign with no website has no page to check. No usable scrape, when a page is required, refuses the plan. That refusal is not `no_offer`.

### Hours and language

Confirmed hours that parse as days and times go on a call campaign's schedule and call asset. A form campaign does not get a schedule. Every country uses English unless the confirmed facts name another language.

The bid cap is the top-of-page bid from research when that number exists, otherwise the same median cost per click. A broad phrase does not set it.

## Blockers and flags

Blockers stop the plan. The customer sees "We're working on it." The operator owns the next step.

| Code | When |
| --- | --- |
| `no_offer` | No confirmed offer |
| `no_place` | No place, or the place cannot be resolved |
| `page_unreachable` | A page is required and the stored scrape has no usable page |
| `page_missing_offer` | A checked page does not state the offer |
| `form_without_website` | The action is a form and there is no website |
| `restricted_category` | Cannabis, firearms, gambling, cryptocurrency, or adult services |
| `insufficient_headlines` | Fewer than Google's minimum of 3 headlines |
| `insufficient_descriptions` | Fewer than Google's minimum of 2 descriptions |
| `no_keywords` | No on-intent phrase remains |
| `budget_below_ceiling` | The plan ceiling is below the learning minimum |

Flags stay on a plan that is still `ready`. The reviewer sees them: not HTTPS, phone layout not confirmed, form not found in the HTML, fewer than 8 headlines, a possible trademark, missing hours, missing order value (`order_value_missing`), calls changed to a form (`call_downgraded_to_form`), unmeasured keyword research, fewer than 5 keywords, or no page check yet (`page_not_verified`). A missing order value does not invent a cap. The recommendation then has no order-value cap.

## Plan status

| Status | Who sets it |
| --- | --- |
| `refused` | Strategy, when a blocker fires |
| `ready` | Strategy, when the plan has no blocker |
| `sent_back` | The reviewer, before build. Nothing exists in Google Ads. Strategy rewrites the plan, and the reviewer sees the new one. |
| `accepted` | The reviewer, for the whole plan |
| `built` | Build, after the paused campaign is created |
| `stale` | A change of fact version, scrape id, or account id and currency. A plan is also `stale` 14 days after its page check. A call campaign with no page check does not expire on that rule. |
| `internal_review` | Read-back, when the campaign does not match the plan |

Build runs only for `accepted`. A `stale` plan is not built.

## Read-back

After the last create, read the campaign back and compare networks, location interpretation, language, schedule, the created budget, bidding, keywords, final URL, headlines, and descriptions. Compare the created budget, which is the floor. Do not compare or write the recommendation. Lowercase keywords, ignore a trailing slash on a URL, and sort lists before comparing. A difference that is only normalization is not a failure.

When one field still differs, reapply that field from the plan and read it back again. When more than one field differs, or the same field differs after the reapply, the slot goes to internal review. Do not keep editing it.

## Send-back and stale facts

A send-back reason limits what the next plan may change. A new plan may change only the fields named for that reason. Any other difference is rejected. If the offer or the action changes, the alternative is decided again. Before build, the reviewer sets `sent_back` and nothing exists in Google Ads. Strategy rewrites the plan, and the reviewer sees the new one. After build, the new plan updates those fields on the paused campaign. Keywords and ads that are not in the new plan are removed from that campaign. It does not create another campaign.

| Reason | Fields the next plan may change |
| --- | --- |
| `offer_not_clear` | offer, keywords, headlines, descriptions, final URL |
| `place_not_clear` | place, keywords, geo |
| `wrong_action` | action, keywords, headlines, descriptions, call asset |
| `page_mismatch` | final URL, headlines, descriptions |
| `proof_line_weak` | proof line, headlines, descriptions |
| `ad_copy_off_brand` | headlines, descriptions |
| `other` | headlines, descriptions, keywords |

Replacing the ad does not satisfy a send-back whose scope is the place, the action, or the keywords. That send-back needs a new plan. The plan is stale when the fact version, the scrape id, or the account id and currency differ from the values stored on the plan. A stale plan is not built.

## Build order

Build runs only for a plan in `accepted`. It refuses a stale plan, a plan with a blocker, or a plan whose account id or currency differs from the stored values. It creates each object once and reuses the stored id on retry. It copies networks, presence targeting, language, negatives, keywords, the ad, the call asset, and the created budget from the plan. Search Partners stay off. People merely interested in the location stay off. If a step fails, it stops without substituting a different headline, keyword, or city.

The current create path still turns Search Partners on in `backend/constants/adsCampaignIntent.js`. Applying this spec means that create path reads the plan instead of that default.

## Procedure

The rules above are the contract. If a procedure step and a rule disagree, the rule wins. These steps are the order strategy and build follow. A step looks only at the facts named in that step.

### Strategy, in order

1. **Stop if the facts are not confirmed.** Look at name, offer, place, contact method, phone, website, order value, capacity, and what usually happens next. Missing offer or place refuses the plan. A missing order value is the flag `order_value_missing`. Anything else that can wait becomes a flag.
2. **Pick one offer.** Use the confirmed list. Keep an offer only when it appears in the stored scrape, or, for a call campaign with no site, when the customer confirmed it. A missing scrape when a page is required is `page_unreachable`, not `no_offer`.
3. **Pick one place.** Use the place stored by the keyword lookup: the first confirmed area Google resolves. Refuse when none resolve. Do not call Keyword Planner again.
4. **Pick one action.** Use how buyers reach the business. Calls only when the country allows them and a valid phone is present. If buyers phone but the country or the phone cannot support calls, the action is a form and the plan is flagged `call_downgraded_to_form`. Strategy does not write a call campaign without a valid phone. A form with no website is `form_without_website`.
5. **Check the category.** Refuse cannabis, firearms, gambling, cryptocurrency, and adult services.
6. **Check the page.** Use the stored scrape when a page is required. Do not fetch again. Refuse when it has no usable page or does not state the offer. Flag HTTP, an unclear phone layout, or a form that was not in the HTML. A call campaign with no site skips this step.
7. **Choose keywords.** Read the stored lookup. Do not call Keyword Planner again. Drop off-intent phrases only. Keep zero-volume phrases and rank measured ones first. The median uses only measured phrases that include the confirmed service and the place. Flag unmeasured research and a list shorter than five. Refuse an empty list. A missing cost does not refuse the plan.
8. **Decide the alternative.** Prefer a second offer. For the same offer and the other action, split phone phrases from quote phrases. Overlap is the same phrase after lowercase and trim. If any phrase is in both lists, do not build the alternative.
9. **Write the ad.** Headlines and descriptions come from the offer, the place, the proof line on the site, and the call-to-action list for that action. Refuse fewer than three headlines or fewer than two descriptions. Flag fewer than eight headlines.
10. **Set the budget numbers.** Set the created budget to the floor, the recommendation from the service-and-place median cost per click, 10 clicks a day, and the order value, and the learning minimum from that same median and 30 clicks. Do not use the average. Cap the recommendation at the plan ceiling. Refuse only when that ceiling is below the learning minimum. A missing median does not refuse the plan. The campaign is still created at the floor.
11. **Write the plan.** Any blocker makes the status `refused` and names the operator as the owner. Flags stay on a `ready` plan. Store the fact version, the scrape id, and the account id and currency.

### Build, in order

1. **Read an accepted plan.** Refuse a stale plan, a plan with a blocker, or a plan whose account id or currency differs. Do not read the website again.
2. **Create or reuse** the conversion, the paused campaign at the created budget, the negatives, one ad group, the keywords, one ad, and the call asset. Copy each field from the plan. On a retry, reuse the stored id.
3. **Read the campaign back.** Compare the created budget. Ignore lowercase and a trailing slash. One remaining difference is reapplied once. Two differences, or the same difference after the reapply, send the slot to `internal_review`.
4. **Stop.** Set the plan to `built`. The customer's start is the next product step, not this one. The dashboard holds that start below the learning minimum.

## Added rules

These four rules are added. They do not replace a rule above.

1. **Close rate and margin wait.** Do not ask how many enquiries become paying jobs, or how much a job leaves after direct costs, on the first call. Ask those once the business has real enquiries. The first plan uses the confirmed facts, the saved scrape, and the keyword research.
2. **The first plan does not correct rough research or jobs versus leads.** Capacity is the confirmed weekly number, or "not sure." "Not sure" does not raise the recommendation. Search terms, cost, and leads from the live campaign are what improve the next plan.
3. **This product stops at a lead.** A result is a call or a form. Whether that lead becomes a paid job is outside this plan. The page check stays: the ad still has to open a page that states the offer.
4. **Do not start spend below the learning minimum.** The floor only lets the campaign exist. The learning minimum is the median cost per click times 30, divided by 30 days, per campaign, and only when that cost exists. If the customer will not spend that, the campaign stays paused and the dashboard says it cannot learn on less. The reviewer accepts the whole plan before anything is created, because the first recommendation can be wrong.

## Related docs

- [`lead-campaign-mvp.md`](./lead-campaign-mvp.md) — product invariants and customer flow.
