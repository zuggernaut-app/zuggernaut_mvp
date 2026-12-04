# Operator gross profit

**Status:** Next phase. Do not build this while `keyword-lookup-learning-bid` is the decisions file.
**Phase id:** `operator-gross-profit`. Do not resume `keyword-lookup-learning-bid`.
**Reads:** the operator-call answers and the frozen `setup_call_confirmed` snapshot, including the plain-number job value.
**Writes:** `grossProfitPerJob` and `grossProfitStatus` on the call answers and on the snapshot. The plan reads them when it sets `estimatedGrossProfit`, `assumedGrossMargin`, and the assumption label. It does not write a lookup.
**Does not:** call Keyword Planner, send this number in a seed or a Planner request, change `KEYWORD_LOOKUP_COMPLETION_VERSION`, change seed prompts, the scrape, the offer-stem gate, the lookup keep rules, `adsAutoCampaignService.js`, or `llmClient.js`, invent `clicksPerBookedJob`, or set the gross-profit share.

## Question

Ask one question on the operator call, beside job value.

After parts and labor, about how many dollars do you keep on a typical job?

The answer is a plain number in the job-value currency, or "Not sure." Parse it with the same plain-number reader as the order value. `Number.parseFloat("1,500")` is `1` and must not be used. A range or other text is not a plain number. Store that as not sure. Do not turn it into a number.

"Not sure" stores `grossProfitStatus: not_sure` and leaves `grossProfitPerJob` empty. A plain number stores `grossProfitStatus: known` and `grossProfitPerJob` as that number. `0` is a plain number. It is not "Not sure."

Save the answer with the call's business answers. The setup-call confirmation copies it into the snapshot it writes. Do not write to a snapshot after it is frozen.

## What the number changes

A plain number replaces the 50% gross-profit assumption. `estimatedGrossProfit` is `grossProfitPerJob`. `assumedGrossMargin` is that number divided by the plain-number job value. The review screen states the dollars the owner keeps. It does not call that figure an assumption.

"Not sure" keeps the assumption. `estimatedGrossProfit` is half the plain-number job value. `assumedGrossMargin` is `0.5`. The review screen must say this is an assumption. A missing answer is the same as "Not sure" until the call collects it. It does not refuse the plan. A missing job value is still `order_value_missing`. Do not invent a job value, and do not invent a gross profit to avoid that blocker.

## Target

The target cost per booked job becomes the lower of 20% of the job value and a share of `estimatedGrossProfit`. The share is not locked. Do not choose one. Do not use 40% because a $70 target on a $175 assumed gross profit is about 40% of that gross profit. That sentence describes today's 20% rule. It is not the share.

Until the share is named, `targetCostPerJob` stays 20% of the job value. Store the formula shape on the plan as not yet applied. Do not apply `min(20% of job value, share of gross profit)` with a stand-in share. A named share is a later edit to this file, then a new runner. It is not part of the first build of this phase. When a plain-number gross profit is known and `targetCostPerJob` is above that profit, store a loud warning. The warning does not refuse the plan and does not choose the profit share.

The learning bid and the learning daily budget stay on that target. They still use `learningClickDivisor` 5 and `learningClicksPerDay` 3. A lower target, once the share exists, lowers the bid and the daily budget through the formulas already in `keyword-lookup-learning-bid`. This phase does not add a second formula.

## Clicks per booked job

Leave `clicksPerBookedJob` unset. The review screen keeps showing the learning assumption of 5. That 5 is `learningClickDivisor`. It is not a measured close rate. Replace it only when this business's clicks and booked jobs are stored. A category prior of about 10 is safer later, and only after bookings are recorded. More customers improve the next similar business only after those bookings exist. Do not invent the count. Do not read historical Google Ads conversions.

## Keyword Planner

Do not send `grossProfitPerJob`, `grossProfitStatus`, or `estimatedGrossProfit` to Keyword Planner. Do not put them in a seed. A change in this answer does not require a new lookup version. The next plan reads the new snapshot. The stored lookup can stay.

## Review screen

Show the job value and this answer together. When the status is known, show the dollars kept after parts and labor, with the job-value currency code. When the status is not sure, show half the job value and the words that it is an assumption. Show the target as 20% of the job value, and say the gross-profit share is not applied yet. When the known profit is below that target, show the loud warning. The warning does not refuse the plan. Keep the learning-campaign lines from `keyword-lookup-learning-bid`: no bookings yet, the top-of-page price is not the bid, the daily amount, the monthly amount, and that Google may spend up to 2 times the daily budget on one day.

## Files this plan may change

- `product_strategy/product/operator-gross-profit.md` — this phase.
- The operator-call question beside job value, and the confirmation copy into the snapshot.
- `backend/services/capabilities/leadCampaignRegenerationService.js` — read `grossProfitStatus` and `grossProfitPerJob`. Set `estimatedGrossProfit` and `assumedGrossMargin` from the known number, or from half the job value when the answer is not sure. Label the 50% case as an assumption. Leave `targetCostPerJob` at 20% of the job value.
- `backend/models/CampaignPlan.js` — store the gross-profit status, the assumption label, and that the share is not applied.
- The intelligence-test plan step — show the lines in the Review screen section.

Do not change `adsAutoCampaignService.js`, `llmClient.js`, or `KEYWORD_LOOKUP_COMPLETION_VERSION`.

## What this phase does not decide

- The share of gross profit.
- Whether a gross profit of `0`, or a gross profit above the job value, refuses the plan.
- The category prior of about 10.
- When booked jobs replace the shown assumption of 5.
