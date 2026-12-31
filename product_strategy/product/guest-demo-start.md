# Guest demo start

**Status:** Build this change only. Do not release it to real visitors until the account phase ships.
**Phase id:** `guest-demo-start`. Do not resume `campaign-performance-report`.
**Reads:** the website URL from the homepage or `/start`. The guest session. The preview scrape suggestions, including every service area already stored on that session.
**Writes:** the guest session, the one city shown on the confirm screen, and the resume state for the same browser.
**Does not:** create an account, claim the guest session, change `claimGuestSessionForUser`, change `deriveScrapeHints`, start the official scrape, show a daily budget amount, build a campaign, add a callback system, or retire `/register`.

## Demo path

The homepage asks only for the website. Start and Sign up open `/start`. A bad link stays on the field. A link with no `https://`, such as `www.yourbusiness.com`, is accepted and `https://` is added.

A logged-out person on the app home reaches the same website question. `/register` still works by direct link. This phase does not retire it.

`/start` reads the site and shows a waiting screen with the site name. A failed or empty read still opens the confirm screen. After about 20 seconds, the owner can continue with what has been found. Fields stay blank only where nothing was found. After 60 seconds the waiting screen stops checking and keeps Continue on screen. If the read cannot start, the owner returns to the website screen with the link still filled in.

The confirm screen shows business name, main service, one city box, how customers reach them, and an optional job price. How customers reach them starts with nothing selected. Blank optional fields still continue. See your ad plan saves the answers. An untouched contact choice is not saved as the owner's answer.

The preview read already stores every service area it finds on the guest session. Do not rebuild that storage. Do not drop the other cities. The confirm screen still shows one city box. Copying that list onto the business is the account phase, not this phase.

The plan screen uses the confirmed service and city. It shows no daily budget amount. It does not say that a job price will show a budget. It says the budget is recommended after the call. It does not promise a call campaign. Back returns to the confirm screen with the answers kept.

The account step that already follows the plan screen stays as it works today. Do not change it and do not remove it.

In the same browser, for 48 hours, the owner returns to the step they reached, with their edits. A new tab in that browser does the same. Another device starts again from the website.

A signed-in owner who opens `/start` does not start a new demo.

## Do not change

- `claimGuestSessionForUser` in `backend/services/onboarding/guestStartService.js`
- `deriveScrapeHints` in `backend/services/capabilities/leadCampaignContentService.js`
- `backend/api/v1/auth.js`
- `backend/services/onboarding/customerSignupDetailsService.js`
- The account step on `frontend/src/pages/StartFlowPage.tsx`
- The operator call
- `/register`

## Files this plan may change

The runner rebuilds this list by searching the code. Before Composer runs, stop and check the list. These paths are the ones this phase expects:

- `marketing/src/index.html`
- `marketing/src/hero-url.js`
- `frontend/src/pages/StartFlowPage.tsx`
- `frontend/src/pages/HomePage.tsx`
- `frontend/src/api/guestStart.ts`
- `frontend/src/app/router.tsx`
- `backend/services/onboarding/guestStartService.js`
- `backend/api/v1/publicGuestStart.js`
- `backend/models/GuestStartSession.js`
- `backend/tests/guestStartService.test.js`
- `frontend/src/pages/StartFlowPage.test.tsx`

`backend/services/capabilities/leadCampaignContentService.js` stays unchanged, because `deriveScrapeHints` must not change.

## Composer batches

1. Waiting screen: a failed or empty read continues. After about 20 seconds the owner can continue with what was found. After 60 seconds checking stops and Continue stays on screen. A read that cannot start returns to the website screen with the link kept.
2. Accept a website with no `https://`. Resume the same browser for 48 hours, including a new tab. Leave how customers reach them unselected until the owner chooses.
3. Keep every scraped city on the guest session. Do not rebuild that storage. Add a test that the full list is still stored. The confirm screen still saves the one city box.
4. Plan screen: no budget amount, no line that a job price will show a budget, and no call-campaign promise. Leave the existing account step unchanged.

## What to click

1. Paste `www.yourbusiness.com`. The waiting screen shows that site. The confirm screen opens.
2. A site that cannot be read still opens the confirm screen with blanks.
3. After about 20 seconds on a slow read, Continue opens the confirm screen with whatever was found.
4. With the AI on, a site with several cities still has every city stored on the guest session. The confirm screen still shows one city box.
5. The plan screen shows the service and city, and no daily budget amount. The existing account step is still there.
6. Refresh, and a new tab in the same browser, return to the same step with the same edits.

## Check

- A failed preview read does not return the owner to a dead end.
- A website with no `https://` starts the demo.
- Every city from the preview read is still stored on the guest session.
- The plan screen shows no dollar or rupee budget, and no promise that a job price will show one.
- How customers reach them is not preselected.
- This phase does not register a user, claim the guest session, or change `claimGuestSessionForUser` or `deriveScrapeHints`.
- The several-cities click check needs the AI on. With the AI off, blanks still continue.
