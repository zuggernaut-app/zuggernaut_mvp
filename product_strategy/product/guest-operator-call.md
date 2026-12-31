# Guest operator call

**Status:** Build this change only.
**Phase id:** `guest-operator-call`. Do not resume `guest-account-handoff` or `guest-demo-start`.
**Reads:** a finished guest signup. `signupCompletedAt`. The confirmed preview answers. `previewCities`. `intakeFieldSources`. The existing operator list and operator call context.
**Writes:** the operator call context, so it includes `previewCities` and `intakeFieldSources`. The before-call review and the business-answers step, so the operator can see every preview city and whether each answer was confirmed by the owner or left as a site guess.
**Does not:** rebuild the demo, change claim or login attach, start the official scrape at registration, copy `previewCities` into `serviceAreas`, collect country, currency, or time zone at guest signup, change call step order or save rules, build a campaign, add a callback system, or deploy.

## Operator path

A finished guest signup already sets `signupCompletedAt`. That business is `signup_complete` and already appears on the default operator list. This phase keeps that.

The operator opens `/admin/businesses/:businessId/operator`. The before-call review still shows the customer answers already on that page. It also shows every city in `previewCities`, labeled as cities from the preview, separate from the confirmed places in `serviceAreas`. When `previewCities` is empty, that list says none were saved.

On the same review, each of these answers shows whether it was confirmed by the owner or left as a site guess: business name, what they sell, where they serve, how buyers get in touch, and typical order value. Use `intakeFieldSources`. `customer` means the owner confirmed or edited it. `ai_guess` means the site suggested it and the owner left it. A missing source, or a blank answer, stays unlabeled as a guess. Phone, email, and website stay the customer's values from signup.

The business-answers step still saves `serviceAreas` from the places field. That field still starts from the confirmed places only. The preview cities stay visible beside it so the operator can ask about them. Saving this step does not copy `previewCities` into `serviceAreas`. A city becomes a confirmed place only when the operator saves it in the places field.

Country, currency, and time zone stay blank after guest signup. The operator still sets them on the first call step.

The official scrape still waits until the operator uses Save and fetch on the website step.

## Do not change

- The demo waiting, confirm, plan, and account behavior from `guest-demo-start` and `guest-account-handoff`
- `claimGuestSessionForUser` and login attach
- `deriveScrapeHints`
- Guest signup still skipping country, currency, and time zone
- Call step order, save rules, snippet, and Tag Manager behavior
- The campaign dashboard
- `/register`

## Files this plan may change

The runner rebuilds this list by searching the code. Before Composer runs, stop and check the list. These paths are the ones this phase expects:

- `frontend/src/pages/admin/AdminOperatorBusinessPage.tsx`
- `frontend/src/pages/admin/AdminOperatorBusinessPage.test.tsx`
- `frontend/src/api/adminOperatorCall.ts`
- `backend/services/capabilities/operatorCallWorkflowService.js`
- `backend/tests/operatorCallWorkflowService.test.js`

## Composer batches

1. Operator call context returns `previewCities` and `intakeFieldSources`. A finished guest signup still lists as `signup_complete`.
2. Before-call review shows every preview city apart from the confirmed places, and labels owner-confirmed answers and site guesses.
3. Business-answers step shows the same preview cities beside the places field. The places field still starts from the confirmed places only. Saving does not copy preview cities into confirmed places.
4. Tests cover the context fields, the list status, the preview-city display, and the guess labels.

## What to click

1. Finish a guest signup with a site that found more than one city. The business appears on the default operator list as signup complete.
2. Open that business on the operator call. Before the call, the confirmed place is the one city from the confirm box. Every preview city is also shown, apart from the confirmed places.
3. On that same review, a name or service left as the site suggested it is labeled as a site guess. An answer the owner edited is labeled as confirmed by the owner.
4. Start the call. On business answers, the places field still holds only the confirmed place. The preview cities are visible beside it. Saving without adding a city leaves the other preview cities out of the confirmed places.
5. Country, currency, and time zone are still blank until the operator saves the first call step. The official scrape has still not started.

## Check

- A finished guest signup is not `signup_not_finished`.
- Operator call context includes `previewCities` and `intakeFieldSources`.
- The operator page shows every preview city apart from `serviceAreas`.
- A field marked `ai_guess` is shown as a site guess. A field marked `customer` is shown as confirmed by the owner.
- Saving business answers does not copy `previewCities` into `serviceAreas`.
- Guest signup still does not collect country, currency, or time zone.
- Registration still does not start the official scrape.
