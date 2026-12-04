'use strict';

const axios = require('axios');
const { withProviderRateLimit } = require('../../lib/providerRateLimit');
const { getFreshGoogleAccessToken } = require('./googleTokenService');
const { ADS_INTENT_CODES } = require('../../constants/adsCampaignIntent');
const {
  GoogleAdsApiError,
  buildGoogleAdsApiUrl,
  buildGoogleAdsHeaders,
  createGoogleAdsApiErrorFromResponse,
  extractGoogleAdsErrorDetails,
  getGoogleAdsRequestTimeoutMs,
  normalizeCustomerId,
} = require('./googleAdsApiConfig');

const DEFAULT_GEO_SUGGEST_LOCALE = 'en';
const DEFAULT_GEO_SUGGEST_COUNTRY = 'US';
const GEO_SUGGEST_FALLBACK_LABEL = 'United States';
const GEO_SUGGEST_ALTERNATIVE_LABELS_FOR_US = ['United States of America', 'USA'];

class GeoTargetResolutionError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   */
  constructor(message, code = ADS_INTENT_CODES.UNRESOLVED_GEO) {
    super(message);
    this.name = 'GeoTargetResolutionError';
    this.code = code;
  }
}

/**
 * @param {string | undefined | null} value
 */
function normalizeLabelForMatch(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

/**
 * @param {string | undefined | null} value
 */
function normalizeGeoComparable(value) {
  return normalizeLabelForMatch(value).replace(/[,\s]+/g, ' ').trim();
}

/**
 * @param {string} label
 */
function mockGeoTargetSlug(label) {
  const slug = normalizeGeoComparable(label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug || 'unknown';
}

/**
 * @param {string} label
 */
function buildMockGeoTarget(label) {
  const trimmed = String(label ?? '').trim();
  return {
    resourceName: `geoTargetConstants/mock-geo-${mockGeoTargetSlug(trimmed)}`,
    label: trimmed,
    canonicalName: `${trimmed}, United States`,
    targetType: 'City',
    countryCode: DEFAULT_GEO_SUGGEST_COUNTRY,
  };
}

/**
 * @param {Array<{ geoTargetConstant?: object, searchTerm?: string }>} suggestions
 * @param {string} label
 * @param {string} [targetCountryCode]
 * @returns {object | null}
 */
function pickBestGeoSuggestion(suggestions, label, targetCountryCode) {
  const normalizedLabel = normalizeGeoComparable(label);
  if (!Array.isArray(suggestions) || suggestions.length < 1) {
    return null;
  }

  const enabled = suggestions.filter(
    (row) => !row.geoTargetConstant?.status || row.geoTargetConstant.status === 'ENABLED'
  );
  const pool = enabled.length > 0 ? enabled : suggestions;
  if (pool.length === 1) {
    return pool[0].geoTargetConstant ?? null;
  }

  const exactMatches = pool.filter((row) => {
    const gtc = row.geoTargetConstant ?? {};
    const name = normalizeGeoComparable(gtc.name);
    const canonical = normalizeGeoComparable(gtc.canonicalName);
    return (
      name === normalizedLabel ||
      canonical === normalizedLabel ||
      canonical.startsWith(`${normalizedLabel},`) ||
      canonical.startsWith(`${normalizedLabel} `)
    );
  });

  const candidates = exactMatches.length > 0 ? exactMatches : pool;

  const cityMatches = candidates.filter((row) => row.geoTargetConstant?.targetType === 'City');
  const finalPool = cityMatches.length > 0 ? cityMatches : candidates;

  if (finalPool.length === 1) {
    return finalPool[0].geoTargetConstant ?? null;
  }

  if (targetCountryCode) {
    const inCountry = finalPool.filter((row) => row.geoTargetConstant?.countryCode === targetCountryCode);
    if (inCountry.length === 1) {
      return inCountry[0].geoTargetConstant ?? null;
    }
    if (inCountry.length > 1) {
      return inCountry[0].geoTargetConstant ?? null;
    }
  }

  return finalPool[0]?.geoTargetConstant ?? null;
}

/**
 * Strict keyword-lookup mode: one suggestion row only; no ambiguous multi-match pick.
 *
 * @param {Array<{ geoTargetConstant?: object, searchTerm?: string }>} suggestions
 * @param {string} label
 * @param {string} [targetCountryCode]
 * @returns {object | null}
 */
function pickStrictGeoSuggestion(suggestions, label, targetCountryCode) {
  const normalizedLabel = normalizeGeoComparable(label);
  if (!Array.isArray(suggestions) || suggestions.length < 1) {
    return null;
  }

  const enabled = suggestions.filter(
    (row) => !row.geoTargetConstant?.status || row.geoTargetConstant.status === 'ENABLED'
  );
  const pool = enabled.length > 0 ? enabled : suggestions;
  if (pool.length === 1) {
    return pool[0].geoTargetConstant ?? null;
  }

  const exactMatches = pool.filter((row) => {
    const gtc = row.geoTargetConstant ?? {};
    const name = normalizeGeoComparable(gtc.name);
    const canonical = normalizeGeoComparable(gtc.canonicalName);
    return (
      name === normalizedLabel ||
      canonical === normalizedLabel ||
      canonical.startsWith(`${normalizedLabel},`) ||
      canonical.startsWith(`${normalizedLabel} `)
    );
  });

  const candidates = exactMatches.length > 0 ? exactMatches : [];
  const cityMatches = candidates.filter((row) => row.geoTargetConstant?.targetType === 'City');
  const chosen =
    candidates.length === 1 ? candidates[0] : cityMatches.length === 1 ? cityMatches[0] : null;
  if (!chosen) {
    return null;
  }

  const gtc = chosen.geoTargetConstant ?? {};
  if (targetCountryCode && gtc.countryCode && gtc.countryCode !== targetCountryCode) {
    return null;
  }

  return gtc.resourceName ? gtc : null;
}

/**
 * @param {string} languageLabel
 * @returns {string | null}
 */
function languageLabelToCode(languageLabel) {
  const normalized = normalizeLabelForMatch(languageLabel);
  if (!normalized) {
    return null;
  }

  if (/^[a-z]{2}(-[a-z]{2})?$/.test(normalized)) {
    return normalized.split('-')[0];
  }

  /** @type {Record<string, string>} */
  const byName = {
    english: 'en',
    spanish: 'es',
    french: 'fr',
    german: 'de',
    italian: 'it',
    portuguese: 'pt',
    dutch: 'nl',
    japanese: 'ja',
    korean: 'ko',
    chinese: 'zh',
    hindi: 'hi',
    arabic: 'ar',
    russian: 'ru',
    polish: 'pl',
    turkish: 'tr',
    swedish: 'sv',
    danish: 'da',
    norwegian: 'no',
    finnish: 'fi',
  };

  return byName[normalized] ?? null;
}

/**
 * @param {string} label
 */
function mockLanguageConstantSlug(label) {
  const slug = normalizeLabelForMatch(label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug || 'unknown';
}

/**
 * @param {string} code
 */
function buildMockLanguageConstant(code) {
  const trimmed = String(code ?? '').trim().toLowerCase();
  return {
    resourceName: `languageConstants/mock-lang-${mockLanguageConstantSlug(trimmed)}`,
  };
}

/**
 * @param {object} geoTargetConstant
 * @param {string} label
 */
function toResolvedGeoTarget(geoTargetConstant, label) {
  const resourceName = String(geoTargetConstant?.resourceName ?? '').trim();
  if (!resourceName) {
    throw new GeoTargetResolutionError(
      `Could not resolve geographic target for "${label}".`,
      ADS_INTENT_CODES.UNRESOLVED_GEO
    );
  }

  return {
    resourceName,
    label: String(label ?? '').trim() || String(geoTargetConstant?.name ?? '').trim(),
    canonicalName: String(geoTargetConstant?.canonicalName ?? '').trim() || null,
    targetType: geoTargetConstant?.targetType ?? null,
    countryCode: geoTargetConstant?.countryCode ?? null,
  };
}

/**
 * @param {string} accessToken
 * @param {string} customerId
 * @param {string} suggestLabel
 */
async function postGeoTargetSuggest(accessToken, customerId, suggestLabel) {
  const url = buildGoogleAdsApiUrl('geoTargetConstants:suggest');
  return axios.post(
    url,
    {
      locale: DEFAULT_GEO_SUGGEST_LOCALE,
      countryCode: DEFAULT_GEO_SUGGEST_COUNTRY,
      locationNames: {
        names: [suggestLabel],
      },
    },
    {
      headers: buildGoogleAdsHeaders(accessToken),
      timeout: getGoogleAdsRequestTimeoutMs(),
      validateStatus: () => true,
    }
  );
}

/**
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId | string} ctx.businessId
 * @param {string} ctx.customerId
 * @param {string} ctx.label
 */
async function resolvePrimaryGeoTargetConstant(ctx) {
  const label = String(ctx.label ?? '').trim();
  if (!label) {
    throw new GeoTargetResolutionError(
      'Primary service area label is required for geographic targeting.',
      ADS_INTENT_CODES.MISSING_GEO_TARGET_LABELS
    );
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    return buildMockGeoTarget(label);
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new GeoTargetResolutionError(
      'Google Ads API is not enabled (set GOOGLE_ADS_API_ENABLED=true after configuring credentials).',
      'GOOGLE_ADS_API_NOT_ENABLED'
    );
  }

  const customerId = normalizeCustomerId(ctx.customerId);
  if (!customerId) {
    throw new GeoTargetResolutionError('Google Ads customer id is required for geo resolution.');
  }

  const tokenBusinessId = ctx.tokenBusinessId ?? ctx.businessId;
  const accessToken = await getFreshGoogleAccessToken({ businessId: tokenBusinessId, provider: 'google_ads' });
  let res = await postGeoTargetSuggest(accessToken, customerId, label);

  if (res.status === 404) {
    const labelNorm = label.toLowerCase();
    const candidates =
      labelNorm === GEO_SUGGEST_FALLBACK_LABEL.toLowerCase() ? GEO_SUGGEST_ALTERNATIVE_LABELS_FOR_US : [GEO_SUGGEST_FALLBACK_LABEL];

    for (const candidateLabel of candidates) {
      const candidateRes = await postGeoTargetSuggest(accessToken, customerId, candidateLabel);

      if (candidateRes.status >= 200 && candidateRes.status < 300) {
        const candidateSuggestions = Array.isArray(candidateRes.data?.geoTargetConstantSuggestions)
          ? candidateRes.data.geoTargetConstantSuggestions
          : [];
        const candidatePicked = pickBestGeoSuggestion(
          candidateSuggestions,
          candidateLabel,
          DEFAULT_GEO_SUGGEST_COUNTRY
        );

        if (candidatePicked) {
          return toResolvedGeoTarget(candidatePicked, label);
        }
      }

      // If candidate fails, continue to next candidate. Preserve last response for error details.
      res = candidateRes;
    }
  }

  if (res.status < 200 || res.status >= 300) {
    throw createGoogleAdsApiErrorFromResponse(
      res.status,
      res.data,
      'GOOGLE_ADS_GEO_SUGGEST_FAILED',
      {
        label: 'Google Ads geo target suggest',
        action: 'geoTargetConstants:suggest',
        customerIds: [customerId],
      }
    );
  }

  const suggestions = Array.isArray(res.data?.geoTargetConstantSuggestions)
    ? res.data.geoTargetConstantSuggestions
    : [];
  const picked = pickBestGeoSuggestion(suggestions, label, DEFAULT_GEO_SUGGEST_COUNTRY);
  if (!picked) {
    throw new GeoTargetResolutionError(
      `Could not resolve a unique geographic target for "${label}". Provide a more specific service area.`,
      ADS_INTENT_CODES.UNRESOLVED_GEO
    );
  }

  return toResolvedGeoTarget(picked, label);
}

/**
 * @param {string} accessToken
 * @param {string} customerId
 * @param {string} languageCode
 */
async function postLanguageConstantSearch(accessToken, customerId, languageCode) {
  const url = buildGoogleAdsApiUrl(`customers/${normalizeCustomerId(customerId)}/googleAds:search`);
  const safeCode = String(languageCode ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!safeCode) {
    return { status: 400, data: {} };
  }

  return axios.post(
    url,
    {
      query: `SELECT language_constant.resource_name, language_constant.code FROM language_constant WHERE language_constant.code = '${safeCode}'`,
    },
    {
      headers: buildGoogleAdsHeaders(accessToken),
      timeout: getGoogleAdsRequestTimeoutMs(),
      validateStatus: () => true,
    }
  );
}

/**
 * Keyword lookup: resolve one trimmed place to geoTargetConstants/{id}; no fallbacks.
 *
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId | string} [ctx.businessId]
 * @param {string} [ctx.customerId]
 * @param {string} ctx.label
 * @returns {Promise<{ ok: true, resourceName: string, place: string } | { ok: false, code: 'no_place' }>}
 */
async function resolveStrictGeoTargetConstant(ctx) {
  const place = String(ctx.label ?? '').trim();
  if (!place) {
    return { ok: false, code: 'no_place', reason: 'empty_place' };
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    const mock = buildMockGeoTarget(place);
    return {
      ok: true,
      resourceName: mock.resourceName,
      place,
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    return { ok: false, code: 'no_place', reason: 'api_disabled' };
  }

  const customerId = normalizeCustomerId(ctx.customerId);
  if (!customerId || !ctx.businessId) {
    return { ok: false, code: 'no_place', reason: 'missing_customer_or_business' };
  }

  try {
    const tokenBusinessId = ctx.tokenBusinessId ?? ctx.businessId;
    const accessToken = await getFreshGoogleAccessToken({ businessId: tokenBusinessId, provider: 'google_ads' });
    const res = await postGeoTargetSuggest(accessToken, customerId, place);

    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        code: 'no_place',
        reason: 'google_http_error',
        googleStatus: res.status,
        suggestionCount: 0,
      };
    }

    const suggestions = Array.isArray(res.data?.geoTargetConstantSuggestions)
      ? res.data.geoTargetConstantSuggestions
      : [];
    const picked = pickStrictGeoSuggestion(suggestions, place);
    if (!picked?.resourceName) {
      return {
        ok: false,
        code: 'no_place',
        reason: 'no_unique_match',
        googleStatus: res.status,
        suggestionCount: suggestions.length,
        suggestions: suggestions.slice(0, 8).map((row) => {
          const gtc = row?.geoTargetConstant ?? {};
          return {
            name: gtc.name ?? null,
            canonicalName: gtc.canonicalName ?? null,
            targetType: gtc.targetType ?? null,
          };
        }),
      };
    }

    return {
      ok: true,
      resourceName: String(picked.resourceName).trim(),
      place,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'no_place',
      reason: 'exception',
      googleStatus: null,
      message: typeof err?.message === 'string' ? err.message : null,
    };
  }
}

/**
 * Keyword lookup: resolve seed language to languageConstants/{id}; country does not choose language.
 *
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId | string} [ctx.businessId]
 * @param {string} [ctx.customerId]
 * @param {string} ctx.language
 * @returns {Promise<{ ok: true, resourceName: string } | { ok: false, code: 'no_language' }>}
 */
async function resolveStrictLanguageConstant(ctx) {
  const languageCode = languageLabelToCode(String(ctx.language ?? '').trim());
  if (!languageCode) {
    return { ok: false, code: 'no_language' };
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    return {
      ok: true,
      resourceName: buildMockLanguageConstant(languageCode).resourceName,
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    return { ok: false, code: 'no_language' };
  }

  const customerId = normalizeCustomerId(ctx.customerId);
  if (!customerId || !ctx.businessId) {
    return { ok: false, code: 'no_language' };
  }

  try {
    const tokenBusinessId = ctx.tokenBusinessId ?? ctx.businessId;
    const accessToken = await getFreshGoogleAccessToken({ businessId: tokenBusinessId, provider: 'google_ads' });
    const res = await postLanguageConstantSearch(accessToken, customerId, languageCode);

    if (res.status < 200 || res.status >= 300) {
      return { ok: false, code: 'no_language' };
    }

    const results = Array.isArray(res.data?.results) ? res.data.results : [];
    if (results.length !== 1) {
      return { ok: false, code: 'no_language' };
    }

    const resourceName = String(results[0]?.languageConstant?.resourceName ?? '').trim();
    if (!resourceName) {
      return { ok: false, code: 'no_language' };
    }

    return { ok: true, resourceName };
  } catch {
    return { ok: false, code: 'no_language' };
  }
}

const KEYWORD_IDEAS_PAGE_SIZE = 50;

/**
 * @param {import('axios').AxiosResponse | null | undefined} res
 * @param {string} reason
 */
function keywordIdeasFailureFromResponse(res, reason) {
  const body = res?.data;
  const message =
    body && typeof body.error?.message === 'string' ? body.error.message.trim() : null;
  const { requestId } = body ? extractGoogleAdsErrorDetails(body) : { requestId: null };
  return {
    ok: false,
    reason,
    googleStatus: res?.status ?? null,
    message,
    requestId: requestId ?? null,
  };
}

/**
 * @param {string[]} seedTexts
 * @returns {object[]}
 */
function buildMockKeywordIdeas(seedTexts) {
  const seeds = Array.isArray(seedTexts)
    ? seedTexts.map((t) => String(t ?? '').trim()).filter(Boolean)
    : [];
  const ideas = [];
  let order = 0;
  for (const seed of seeds) {
    ideas.push({
      text: seed,
      googleOrder: order++,
      keywordIdeaMetrics: {
        avgMonthlySearches: 120 - order,
        averageCpcMicros: 2_500_000,
        lowTopOfPageBidMicros: 1_800_000,
        highTopOfPageBidMicros: 4_000_000,
        competition: 'MEDIUM',
      },
    });
    ideas.push({
      text: `${seed} near me`,
      googleOrder: order++,
      keywordIdeaMetrics: {
        avgMonthlySearches: 90,
        averageCpcMicros: 2_000_000,
        lowTopOfPageBidMicros: 1_500_000,
        highTopOfPageBidMicros: 3_500_000,
        competition: 'LOW',
      },
    });
  }
  if (ideas.length < 1 && seeds.length > 0) {
    ideas.push({
      text: seeds[0],
      googleOrder: 0,
      keywordIdeaMetrics: {},
    });
  }
  return ideas.slice(0, KEYWORD_IDEAS_PAGE_SIZE);
}

/**
 * @param {string} accessToken
 * @param {string} customerId
 * @param {object} body
 */
async function postGenerateKeywordIdeas(accessToken, customerId, body) {
  const url = buildGoogleAdsApiUrl(`customers/${normalizeCustomerId(customerId)}:generateKeywordIdeas`);
  return axios.post(url, body, {
    headers: buildGoogleAdsHeaders(accessToken),
    timeout: getGoogleAdsRequestTimeoutMs(),
    validateStatus: () => true,
  });
}

/**
 * One Keyword Planner ideas request (first page, 50 ideas, Google Search only).
 *
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId | string} ctx.businessId
 * @param {string} ctx.customerId
 * @param {string[]} ctx.seedTexts
 * @param {string} ctx.geoTargetResourceName
 * @param {string} ctx.languageResourceName
 * @returns {Promise<{ ok: true, ideas: object[] } | { ok: false }>}
 */
async function generateKeywordPlannerIdeas(ctx) {
  const seedTexts = Array.isArray(ctx.seedTexts)
    ? ctx.seedTexts.map((t) => String(t ?? '').trim()).filter(Boolean)
    : [];
  const geoTargetResourceName = String(ctx.geoTargetResourceName ?? '').trim();
  const languageResourceName = String(ctx.languageResourceName ?? '').trim();

  if (seedTexts.length < 1 || !geoTargetResourceName || !languageResourceName) {
    return { ok: false, reason: 'missing_inputs' };
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    return { ok: true, ideas: buildMockKeywordIdeas(seedTexts) };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    return { ok: false, reason: 'api_disabled' };
  }

  const customerId = normalizeCustomerId(ctx.customerId);
  if (!customerId || !ctx.businessId) {
    return { ok: false, reason: 'missing_customer_or_business' };
  }

  try {
    const tokenBusinessId = ctx.tokenBusinessId ?? ctx.businessId;
    const accessToken = await getFreshGoogleAccessToken({ businessId: tokenBusinessId, provider: 'google_ads' });
    const res = await postGenerateKeywordIdeas(accessToken, customerId, {
      language: languageResourceName,
      geoTargetConstants: [geoTargetResourceName],
      keywordPlanNetwork: 'GOOGLE_SEARCH',
      includeAdultKeywords: false,
      pageSize: KEYWORD_IDEAS_PAGE_SIZE,
      keywordSeed: {
        keywords: seedTexts,
      },
    });

    if (res.status < 200 || res.status >= 300) {
      return keywordIdeasFailureFromResponse(res, 'google_http_error');
    }

    const rawResults = Array.isArray(res.data?.results) ? res.data.results : [];
    if (rawResults.length < 1 && res.data && !res.data.results) {
      return keywordIdeasFailureFromResponse(res, 'empty_response_shape');
    }

    const ideas = rawResults.map((row, index) => ({
      text: String(row.text ?? row.keywordIdeaMetrics?.text ?? '').trim(),
      googleOrder: index,
      keywordIdeaMetrics: row.keywordIdeaMetrics ?? {},
    }));

    const filtered = ideas.filter((row) => row.text);
    if (filtered.length < 1) {
      return keywordIdeasFailureFromResponse(res, 'no_usable_ideas');
    }

    return { ok: true, ideas: filtered };
  } catch (err) {
    return {
      ok: false,
      reason: 'exception',
      googleStatus: null,
      message: typeof err?.message === 'string' ? err.message : null,
    };
  }
}

module.exports = {
  GeoTargetResolutionError,
  pickBestGeoSuggestion,
  pickStrictGeoSuggestion,
  languageLabelToCode,
  KEYWORD_IDEAS_PAGE_SIZE,
  resolvePrimaryGeoTargetConstant: (ctx) =>
    withProviderRateLimit('google_ads', () => resolvePrimaryGeoTargetConstant(ctx)),
  resolveStrictGeoTargetConstant: (ctx) =>
    withProviderRateLimit('google_ads', () => resolveStrictGeoTargetConstant(ctx)),
  resolveStrictLanguageConstant: (ctx) =>
    withProviderRateLimit('google_ads', () => resolveStrictLanguageConstant(ctx)),
  generateKeywordPlannerIdeas: (ctx) =>
    withProviderRateLimit('google_ads', () => generateKeywordPlannerIdeas(ctx)),
};
