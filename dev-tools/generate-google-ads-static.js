const fs = require('fs');
const path = require('path');

const src = path.join(
  process.env.USERPROFILE || '',
  '.cursor/projects/c-Users-RK-Desktop-zuggernaut-mvp/agent-tools/a47b8fbf-f2d1-4c54-8684-d663f9f95c83.txt'
);
const t = fs.readFileSync(src, 'utf8');
const cur = t.match(/### Currency codes[\s\S]*?### Locales/)[0];
const codes = [...cur.matchAll(/^\| ([A-Z]{3}) \|/gm)].map((m) => m[1]);
const tzSec = t.match(/### Timezone IDs[\s\S]*/)[0];
const tz = [...tzSec.matchAll(/^\| ([A-Za-z0-9_]+\/[A-Za-z0-9_]+) \|/gm)].map((m) => m[1]);

const out = `/** Google Ads API currency codes (ISO 4217). */
export const GOOGLE_ADS_CURRENCY_CODES: readonly string[] = ${JSON.stringify(codes, null, 2)};

/** Google Ads API customer time zone IDs. */
export const GOOGLE_ADS_TIME_ZONE_IDS: readonly string[] = ${JSON.stringify(tz, null, 2)};

export function getBrowserTimeZoneId(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return '';
  }
}

export function defaultGoogleAdsTimeZoneSelection(): string {
  const browser = getBrowserTimeZoneId();
  if (browser && GOOGLE_ADS_TIME_ZONE_IDS.includes(browser)) {
    return browser;
  }
  return '';
}
`;

const dest = path.join(__dirname, '../frontend/src/lib/googleAdsStaticData.ts');
fs.writeFileSync(dest, out);
console.log('wrote', dest, codes.length, tz.length);
