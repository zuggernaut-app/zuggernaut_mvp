# Keyword lookup seed

**Status:** Build this step only.  
**Reads:** one frozen `setup_call_confirmed` fact-version entry.  
**Writes:** nothing.  
**Does not:** call Keyword Planner, resolve `geoTargetConstants`, resolve `languageConstants`, write to the database, or create a campaign.

## Add

- `buildKeywordLookupSeeds` in `backend/services/capabilities/keywordLookupSeed.js`
- Tests in `backend/tests/keywordLookupSeed.test.js`

Use the Jest style in `backend/tests/leadCampaignPlanner.test.js`: `'use strict'`, `describe`, and `it`. Do not export the function from `backend/services/capabilities/index.js`. Do not call it from campaign creation or from `googleAdsGeoTargetClient`.

## Input

The function receives the fact-version entry written by `appendBusinessFactVersion` in `backend/services/capabilities/businessFactVersionService.js`. It does not load that entry.

```js
{
  version: 2,
  fields: {
    services: ['Drain cleaning', 'Water heater repair'],
    serviceAreas: ['Austin', 'Dallas'],
    language: 'Spanish' // optional; usually absent
  }
}
```

Read `services` and `serviceAreas` from `fields`. Read `fields.language` only when choosing the language. Ignore `businessCountry`.

## Success

```js
{
  ok: true,
  factVersion: 2,
  placeText: 'Austin',
  language: 'English',
  seeds: [
    { service: 'Drain cleaning', seed: 'Drain cleaning Austin' },
    { service: 'Water heater repair', seed: 'Water heater repair Austin' }
  ]
}
```

- `factVersion` is `snapshot.version` when that value is a finite number. Otherwise it is `null`.
- `placeText` is the first `serviceAreas` entry whose trim is non-empty.
- `language` is the trimmed `fields.language` when that string is non-empty. Otherwise it is `English`.
- `service` is the confirmed service after trim. Keep its inner spacing. Do not abbreviate or rename it.
- `seed` is that service plus the place, then cut.

## Failure

Return only `{ ok: false }` when there is no non-empty place, or when no seed remains. Do not add a place, a service, or a seed. Do not use a `no_place` code. Geo resolution is the next step.

## Seed cut

For each entry in `fields.services`:

1. Trim it. Skip it when the trim is empty.
2. Build `` `${trimmed} ${placeText}` ``, split on whitespace, and drop empty pieces.
3. Keep the longest prefix that is at most 10 words and whose join with single spaces is at most 80 characters.
4. If that prefix is empty, skip the service. A first word longer than 80 characters is empty after the cut. Do not slice inside a word.
5. Otherwise store `{ service: trimmed, seed: prefix.join(' ') }`.

Always append the place before the cut. If the service already uses the full 10 words or 80 characters, the sent seed may not include the place. Store that sent seed.

## Tests

Use inline snapshots. No Mongo and no network.

- Two services and one place return `ok: true`, `factVersion` from `version`, `language: 'English'`, and two seeds: `'Drain cleaning Austin'` and `'Water heater repair Austin'`.
- A long service is cut on a word boundary, and both strings are stored. The service `'abcdefghij '.repeat(8).trim()` is 8 words and 87 characters. With place `'Austin'`, `service` is that full string and `seed` is `abcdefghij` seven times, joined by spaces (76 characters). Do not slice the 87-character string at 80.
- `services: ['', '  ', 'Roofing']` and `serviceAreas: ['Dallas']` return one seed: `{ service: 'Roofing', seed: 'Roofing Dallas' }`.
- `serviceAreas: ['Chicago', 'Naperville', 'Evanston']` sets `placeText` to `'Chicago'` and uses only Chicago in the seed. A leading blank is not the place: `['', 'Chicago', 'Naperville']` still uses Chicago.
- `services: []` with a place returns `{ ok: false }` only.
- `services: ['Plumbing']` with `serviceAreas: []` or `['  ']` returns `{ ok: false }` only.
- `fields.language: ' Spanish '` returns `language: 'Spanish'`.

Run from `backend`:

```bash
npm test -- tests/keywordLookupSeed.test.js
```
