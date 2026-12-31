# Guest journey fixes

**Status:** Build this change only.
**Phase id:** `guest-journey-fixes`. Do not resume `guest-operator-call`, `guest-account-handoff`, or `guest-demo-start`.
**Reads:** the locked journey. Guest signup facts. Operator call confirmation. Marketing-plan campaigns. The customer home and dashboard. The operator review screens.
**Writes:** the 24 fixes below, so a guest owner can go from homepage to dashboard and press start on an approved paused campaign.
**Does not:** add a callback system, retire `/register`, release the demo to real visitors, enable Continue with Google, collect country/currency/time zone at guest signup, start the official scrape at registration, copy preview cities into `serviceAreas` at signup, show a daily budget on the plan screen, or deploy.

## Locked journey

First visit: homepage URL, read the site, confirm facts, see the plan, create account, we'll call you, dashboard when a campaign exists.
Return visit: Log in, the same home, the one unfinished step. Never restart the demo.
The owner spends money only when they press start. Campaigns stay paused until then.

## The 24 changes

1. After the call, a guest owner can reach the dashboard when a campaign exists. Home today opens the dashboard only when `questionsCompletedAt` or `confirmedAt` is set. Guest signup sets `signupCompletedAt`. The operator call sets `setupCallConfirmedAt`. Use those facts. Before the call, keep the we'll-call-you page.
2. Count a built marketing-plan campaign as a campaign. Home today looks only at reserved slots. A plan-built campaign must count even when those slots are empty.
3. After setup-call confirmation, run keyword lookup for that business, then allow the marketing plan to be written from that lookup. Do not start spend. Campaigns stay paused. The operator still reviews the plan.
4. The owner who owns the business can start an approved campaign. Keep the subscription, tracking, approval, and budget gates. Remove the operator-only start rule.
5. The operator can approve the campaign the owner will start. Use the existing Accept plan control if that is the live review path. Also make slot approval reachable if a reserved slot is the campaign the dashboard shows.
6. On the we'll-call-you page, also show `Waiting on you` or `We're working on it`. If the owner still owes a website, show `Waiting on you`. Otherwise show `We're working on it`. Keep the we'll-call-you copy.
7. If the preview expired, account creation still succeeds. Do not fail the whole signup because the snapshot save returns not found.
8. After an expired preview, saving the website sets `signupCompletedAt` and `termsAcceptedAt` when terms, phone, and email are already on the account. The owner then lands on we'll call you and appears on the default operator list.
9. Saving the website on `/signup/website` updates the website source and keeps every other `intakeFieldSources` value.
10. Saving `/signup/business-details` does not start the official scrape. The scrape still waits for the operator Save and fetch.
11. If the scrape returns one city as a string, save that string as one preview city. Do not split on commas.
12. Resume compares normalized URLs, including host case, so a refresh of a capitalized domain keeps the same session and edits.
13. `/start` waits until auth loading finishes. A signed-in owner is sent home and does not start a guest session.
14. After a login that returns a guest handoff, clear the saved preview so logout cannot reopen a claimed account step.
15. Show the preview-not-used notice on every signed-in home landing, including the dashboard.
16. Header Log in can attach an in-progress preview. If a saved preview exists, login sends that token. Terms must already be accepted, or login asks for terms before attach.
17. Do not show the owner's job price as the recommended budget. Use the plan recommendation when one exists. Otherwise show no recommended-budget label from the job price.
18. The dashboard Next step button must do the next start action when the start gate allows it. Home must pass the handoff. A dead button is not allowed.
19. The owner can confirm a budget on the start path. Do not hide budget confirmation when the start-gate panel is shown.
20. After the operator edits an answer on the call, the source label matches the new source. Saving call answers marks those edited fields `operator`.
21. If the owner clears a confirm field, claim leaves it blank. Do not refill it from the scrape.
22. The account step links to a Terms page the owner can read. Add `/terms` if it does not exist. Do not invent a long legal contract. The page is the terms the checkbox refers to.
23. Log in links to Forgot password at `/password-reset/request`.
24. After the operator call has saved the five answers, setup-call confirmation does not require those answers to be re-saved on the workspace page. Mark the call-saved answers `operator` when the call records them, or treat the completed call as that review.

## Do not change

- Callback system
- `/register` remaining available by direct link
- Public release of the demo
- Continue with Google staying disabled
- Guest signup still skipping country, currency, and time zone
- Official scrape still not starting at registration
- Preview cities staying apart from `serviceAreas` until the operator saves confirmed places
- Plan screen still showing no daily budget
- `deriveScrapeHints`
- Call step order, snippet, and Tag Manager behavior, except the source-label and confirmation fixes above
- Campaigns staying paused until the owner starts them
- Subscription, tracking, approval, and budget gates on start

## Files this plan may change

The runner rebuilds this list by searching the code. Before Composer runs, stop and check the list. These paths are the ones this phase expects:

- `frontend/src/pages/HomePage.tsx`
- `frontend/src/pages/HomePage.test.tsx`
- `frontend/src/lib/onboardingRouting.ts`
- `frontend/src/pages/StartFlowPage.tsx`
- `frontend/src/pages/StartFlowPage.test.tsx`
- `frontend/src/pages/LoginPage.tsx`
- `frontend/src/pages/SignupWebsitePage.tsx`
- `frontend/src/pages/CustomerSignupDetailsPage.tsx`
- `frontend/src/pages/TermsPage.tsx`
- `frontend/src/app/router.tsx`
- `frontend/src/components/dashboard/LeadCampaignDashboard.tsx`
- `frontend/src/components/dashboard/LeadCampaignDashboard.test.tsx`
- `frontend/src/pages/admin/AdminOperatorBusinessPage.tsx`
- `frontend/src/pages/admin/AdminOperatorBusinessPage.test.tsx`
- `frontend/src/components/admin/AdminLeadCampaignReviewSection.tsx`
- `frontend/src/components/admin/AdminSetupCallSection.tsx`
- `frontend/src/api/leadCampaigns.ts`
- `frontend/src/api/adminLeadCampaigns.ts`
- `frontend/src/api/auth.ts`
- `backend/api/v1/auth.js`
- `backend/services/onboarding/guestStartService.js`
- `backend/services/onboarding/customerSignupDetailsService.js`
- `backend/services/capabilities/operatorCallWorkflowService.js`
- `backend/services/capabilities/leadCampaignOperatorService.js`
- `backend/services/capabilities/leadCampaignManagementService.js`
- `backend/services/capabilities/leadCampaignRegenerationService.js`
- `backend/services/capabilities/adsAutoCampaignService.js`
- `backend/tests/auth.test.js`
- `backend/tests/guestStartService.test.js`
- `backend/tests/operatorCallWorkflowService.test.js`
- `backend/tests/leadCampaignOperatorService.test.js`
- `backend/tests/leadCampaignRegenerationService.test.js`
- `backend/tests/adsCampaignManagementService.test.js`

## Composer batches

1. Guest path bugs: resume URL compare, auth-loading wait, expired-preview signup, website save sources and `signupCompletedAt`, string preview cities, cleared fields stay blank, login clears resume, header login attach, preview-not-used notice, terms page and link, forgot-password link.
2. Stop the details page from starting the official scrape.
3. Home after the call: load campaigns for a guest business after confirmation, count a built plan campaign, show waiting states, keep we'll call you before a campaign exists.
4. After setup-call confirmation, run keyword lookup and allow plan write. Do not start spend.
5. Operator approval reachable. Owner can start an approved campaign. Keep the other start gates. Wire Next step and budget confirm.
6. Call edits mark sources `operator`. Setup-call confirmation does not require a second workspace save of the five answers.
7. Tests for the dashboard gate, owner start, expired preview, scrape not starting from details, string cities, and resume URL compare.

## What to click

1. Finish a normal guest signup. Home says we'll call you and shows We're working on it.
2. Refresh `/start` with a capitalized domain. The same step and edits return.
3. Sign up after the preview expired. The account is created and the website question opens. After the website is saved, home says we'll call you.
4. Log in from the header during an unfinished preview. The preview attaches only when the business has no facts yet.
5. As operator, finish the call without re-saving the five answers on the workspace. Confirmation can be recorded.
6. After confirmation and a built paused campaign, the owner home opens the dashboard.
7. The owner can confirm a budget and start only after approval, subscription, and tracking gates pass. The campaign stays paused until that start.

## Check

- A guest owner with a built campaign is not stuck on we'll call you.
- Home counts a plan-built campaign even when reserved slots are empty.
- Setup-call confirmation can run keyword lookup. Campaigns stay paused.
- The owning customer can start an approved campaign. An operator-only start rule is gone. Other start gates remain.
- Expired preview still creates the account.
- Details save does not start the official scrape.
- A string city is stored in preview cities.
- Resume survives a capitalized domain refresh.
- Job price is not shown as the recommended budget.
- `/register` still works by direct link.
- Registration still does not start the official scrape.
