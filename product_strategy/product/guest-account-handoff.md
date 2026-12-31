# Guest account handoff

**Status:** Build this change only.
**Phase id:** `guest-account-handoff`. Do not resume `guest-demo-start`.
**Reads:** the guest session token saved in the same browser. The claimed or unclaimed guest session. The signed-in user's primary business. Whether that business already has `signupCompletedAt` or a business name.
**Writes:** the claimed guest session. The business phone, email, website, and the confirmed preview answers. Every preview city, stored apart from `serviceAreas`. `signupCompletedAt` and `termsAcceptedAt` when the account step is finished. The signed-in home that says the team will call.
**Does not:** rebuild the demo screens, start the official scrape, run the operator call, copy preview cities into `serviceAreas`, add a callback system, build a campaign, or retire `/register`.

## Account path

The plan screen still opens the existing account step. That step asks for email, mobile phone, password, and confirm password. It also asks the owner to accept the terms. No card.

On success, claim the guest session onto the new account. Save phone, email, and website. Save the one city from the confirm box as the confirmed place. Save every city from the preview read on the business, separate from `serviceAreas`, so those cities are not ad locations yet. A field the owner edited or confirmed is a customer fact. A field left as the site suggested it is `ai_guess`. An untouched contact choice is not saved as the owner's answer.

Set `signupCompletedAt` and `termsAcceptedAt` when phone, email, website, and terms are saved. Do not send the owner to `/signup/business-details`. Send them to the signed-in home that says the team will call, about 30 minutes, and what to have ready.

If the guest session is missing or expired at signup, still create the account. Tell the owner the preview expired, and send them to the website question while signed in.

If register says the email already exists, Log in must be able to attach this preview. Login accepts the guest session token. Attach the preview only when the account's business has no `signupCompletedAt` and no business name. If the account already has a business, keep that business, do not claim the preview, and say the new preview was not used.

A signed-in owner who opens `/start` does not start a new demo. A returning owner lands on the one unfinished step: the website question if no website is saved, the call waiting page if signup is complete and no campaign exists, or the dashboard if a campaign exists.

`/signup/business-details` stays available from the edit link. This phase does not make it the page after signup.

Registration does not start the official scrape. That scrape still waits until the operator has checked the form.

## Do not change

- The demo waiting, confirm, and plan behavior from `guest-demo-start`, except the account step and what happens after it
- `deriveScrapeHints`
- The operator call screens
- The campaign dashboard
- `/register`, except that a successful guest signup no longer depends on it

## Files this plan may change

The runner rebuilds this list by searching the code. Before Composer runs, stop and check the list. These paths are the ones this phase expects:

- `frontend/src/pages/StartFlowPage.tsx`
- `frontend/src/pages/LoginPage.tsx`
- `frontend/src/pages/HomePage.tsx`
- `frontend/src/api/auth.ts`
- `frontend/src/hooks/useAuth.tsx`
- `frontend/src/lib/onboardingRouting.ts`
- `frontend/src/app/router.tsx`
- `backend/api/v1/auth.js`
- `backend/services/onboarding/guestStartService.js`
- `backend/models/BusinessContext.js`
- `backend/models/GuestStartSession.js`
- Tests for claim saving every preview city apart from `serviceAreas`, login attaching a preview only when the business has no facts yet, signup setting `signupCompletedAt`, and home showing the call page instead of `/signup/business-details`.

## Composer batches

1. Claim saves the confirmed preview answers, every preview city apart from `serviceAreas`, and marks untouched suggestions `ai_guess`. Set `signupCompletedAt` and `termsAcceptedAt` when phone, email, website, and terms are saved. Do not start the official scrape at registration.
2. Account step asks for terms. After signup, home shows the call page. An expired preview still creates the account, says the preview expired, and asks for the website again.
3. Login accepts the guest session token. Attach the preview only when the business has no `signupCompletedAt` and no business name. Otherwise keep the existing business and say the preview was not used.
4. Signed-in home sends the owner to the one unfinished step. `/signup/business-details` stays the edit page, not the page after signup.

## What to click

1. Finish the demo, accept the terms, and create an account. Home says the team will call. The longer details form does not open.
2. With the AI on, a site with several cities leaves every preview city on the business, and `serviceAreas` still holds only the confirmed city.
3. Create an account with an email that already exists, then log in from that step. If that account has no business facts yet, the preview is attached. If it already has a business, the old business stays and the page says the preview was not used.
4. Sign up after the preview has expired. The account is created, the page says the preview expired, and the website question opens.
5. A returning signed-in owner does not restart the demo.

## Check

- Guest signup sets `signupCompletedAt` and does not open `/signup/business-details`.
- Every preview city is stored on the business apart from `serviceAreas`.
- An untouched preview suggestion is not marked `customer`.
- Login can attach an in-progress preview only when the business has no facts yet.
- Registration does not start the official scrape.
- The operator list does not treat a finished guest signup as `signup_not_finished`.
