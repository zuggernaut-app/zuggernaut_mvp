'use strict';

const axios = require('axios');
const {
  resolvePrimaryGeoTargetConstant,
  resolveStrictGeoTargetConstant,
  resolveStrictLanguageConstant,
  generateKeywordPlannerIdeas,
  pickBestGeoSuggestion,
  pickStrictGeoSuggestion,
  languageLabelToCode,
  GeoTargetResolutionError,
  KEYWORD_IDEAS_PAGE_SIZE,
} = require('../services/integrations/googleAdsGeoTargetClient');
const { ADS_INTENT_CODES } = require('../constants/adsCampaignIntent');

jest.mock('axios');
jest.mock('../services/integrations/googleTokenService', () => ({
  getFreshGoogleAccessToken: jest.fn().mockResolvedValue('test-access-token'),
}));

describe('googleAdsGeoTargetClient', () => {
  const prevMock = process.env.GOOGLE_ADS_API_MOCK;
  const prevEnabled = process.env.GOOGLE_ADS_API_ENABLED;

  beforeEach(() => {
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN = 'test-dev-token';
  });

  afterEach(() => {
    process.env.GOOGLE_ADS_API_MOCK = prevMock;
    process.env.GOOGLE_ADS_API_ENABLED = prevEnabled;
    jest.clearAllMocks();
  });

  it('resolvePrimaryGeoTargetConstant returns deterministic mock geo in mock mode', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'true';

    const result = await resolvePrimaryGeoTargetConstant({
      businessId: '507f1f77bcf86cd799439011',
      customerId: '1234567890',
      label: 'Springfield',
    });

    expect(result).toEqual({
      resourceName: 'geoTargetConstants/mock-geo-springfield',
      label: 'Springfield',
      canonicalName: 'Springfield, United States',
      targetType: 'City',
      countryCode: 'US',
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('pickBestGeoSuggestion selects a single suggestion', () => {
    const picked = pickBestGeoSuggestion(
      [
        {
          searchTerm: 'Springfield',
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014044',
            name: 'Springfield',
            canonicalName: 'Springfield,Illinois,United States',
            targetType: 'City',
            status: 'ENABLED',
          },
        },
      ],
      'Springfield',
      'US'
    );

    expect(picked?.resourceName).toBe('geoTargetConstants/1014044');
  });

  it('pickBestGeoSuggestion resolves exact canonical match when multiple suggestions exist', () => {
    const picked = pickBestGeoSuggestion(
      [
        {
          searchTerm: 'Springfield',
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014044',
            name: 'Springfield',
            canonicalName: 'Springfield,Illinois,United States',
            targetType: 'City',
            status: 'ENABLED',
          },
        },
        {
          searchTerm: 'Springfield',
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014045',
            name: 'Springfield',
            canonicalName: 'Springfield,Massachusetts,United States',
            targetType: 'City',
            status: 'ENABLED',
          },
        },
      ],
      'Springfield, Illinois',
      'US'
    );

    expect(picked?.resourceName).toBe('geoTargetConstants/1014044');
  });

  it('pickBestGeoSuggestion picks first relevant city when name is ambiguous', () => {
    const picked = pickBestGeoSuggestion(
      [
        {
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014044',
            name: 'Springfield',
            canonicalName: 'Springfield,Illinois,United States',
            targetType: 'City',
            countryCode: 'US',
            status: 'ENABLED',
          },
        },
        {
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014045',
            name: 'Springfield',
            canonicalName: 'Springfield,Massachusetts,United States',
            targetType: 'City',
            countryCode: 'US',
            status: 'ENABLED',
          },
        },
      ],
      'Springfield',
      'US'
    );

    expect(picked?.resourceName).toBe('geoTargetConstants/1014044');
  });

  it('pickBestGeoSuggestion resolves ambiguous Mountain View cities in target country', () => {
    const picked = pickBestGeoSuggestion(
      [
        {
          searchTerm: 'Mountain View',
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014044',
            name: 'Mountain View',
            canonicalName: 'Mountain View,California,United States',
            targetType: 'City',
            countryCode: 'US',
            status: 'ENABLED',
          },
        },
        {
          searchTerm: 'Mountain View',
          geoTargetConstant: {
            resourceName: 'geoTargetConstants/1014999',
            name: 'Mountain View',
            canonicalName: 'Mountain View,Arkansas,United States',
            targetType: 'City',
            countryCode: 'US',
            status: 'ENABLED',
          },
        },
      ],
      'Mountain View',
      'US'
    );

    expect(picked?.resourceName).toBe('geoTargetConstants/1014044');
  });

  it('resolvePrimaryGeoTargetConstant fails with UNRESOLVED_GEO when suggest returns no match', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'false';
    process.env.GOOGLE_ADS_API_ENABLED = 'true';

    axios.post.mockResolvedValueOnce({
      status: 200,
      data: {
        geoTargetConstantSuggestions: [],
      },
    });

    await expect(
      resolvePrimaryGeoTargetConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        label: 'Springfield',
      })
    ).rejects.toMatchObject({
      code: ADS_INTENT_CODES.UNRESOLVED_GEO,
    });
  });

  it('resolvePrimaryGeoTargetConstant resolves ambiguous Springfield suggestions', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'false';
    process.env.GOOGLE_ADS_API_ENABLED = 'true';

    axios.post.mockResolvedValueOnce({
      status: 200,
      data: {
        geoTargetConstantSuggestions: [
          {
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/1014044',
              name: 'Springfield',
              canonicalName: 'Springfield,Illinois,United States',
              targetType: 'City',
              countryCode: 'US',
              status: 'ENABLED',
            },
          },
          {
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/1014045',
              name: 'Springfield',
              canonicalName: 'Springfield,Massachusetts,United States',
              targetType: 'City',
              countryCode: 'US',
              status: 'ENABLED',
            },
          },
        ],
      },
    });

    const result = await resolvePrimaryGeoTargetConstant({
      businessId: '507f1f77bcf86cd799439011',
      customerId: '1234567890',
      label: 'Springfield',
    });

    expect(result.resourceName).toBe('geoTargetConstants/1014044');
    expect(result.label).toBe('Springfield');
  });

  it('resolvePrimaryGeoTargetConstant fails when label is empty', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'true';

    await expect(
      resolvePrimaryGeoTargetConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        label: '   ',
      })
    ).rejects.toBeInstanceOf(GeoTargetResolutionError);
  });

  it('resolvePrimaryGeoTargetConstant falls back to United States when suggest returns 404', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'false';
    process.env.GOOGLE_ADS_API_ENABLED = 'true';

    axios.post
      .mockResolvedValueOnce({ status: 404, data: {} })
      .mockResolvedValueOnce({
        status: 200,
        data: {
          geoTargetConstantSuggestions: [
            {
              searchTerm: 'United States',
              geoTargetConstant: {
                resourceName: 'geoTargetConstants/2840',
                name: 'United States',
                canonicalName: 'United States',
                targetType: 'Country',
                countryCode: 'US',
                status: 'ENABLED',
              },
            },
          ],
        },
      });

    const result = await resolvePrimaryGeoTargetConstant({
      businessId: '507f1f77bcf86cd799439011',
      customerId: '1234567890',
      label: 'miosalon.com area',
    });

    expect(result.resourceName).toBe('geoTargetConstants/2840');
    expect(result.label).toBe('miosalon.com area');
    expect(axios.post).toHaveBeenCalledTimes(2);
  });

  it('uses geoTargetConstants:suggest without a customer-scoped path prefix', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'false';
    process.env.GOOGLE_ADS_API_ENABLED = 'true';

    axios.post.mockImplementation((url) => {
      expect(url).toMatch(/\/geoTargetConstants:suggest$/);
      expect(url).not.toMatch(/\/customers\/[^/]+\/geoTargetConstants:suggest$/);
      return Promise.resolve({
        status: 200,
        data: {
          geoTargetConstantSuggestions: [
            {
              geoTargetConstant: {
                resourceName: 'geoTargetConstants/2840',
                name: 'United States',
                canonicalName: 'United States',
                targetType: 'Country',
                countryCode: 'US',
                status: 'ENABLED',
              },
            },
          ],
        },
      });
    });

    await resolvePrimaryGeoTargetConstant({
      businessId: '507f1f77bcf86cd799439011',
      customerId: '7809414862',
      label: 'United States',
    });
  });

  it('retries alternative US labels on 404 when label is already United States', async () => {
    process.env.GOOGLE_ADS_API_MOCK = 'false';
    process.env.GOOGLE_ADS_API_ENABLED = 'true';

    axios.post.mockImplementation((_url, body) => {
      const label = body?.locationNames?.names?.[0];

      if (label === 'United States') {
        return Promise.resolve({ status: 404, data: {} });
      }

      if (label === 'United States of America') {
        return Promise.resolve({
          status: 200,
          data: {
            geoTargetConstantSuggestions: [
              {
                geoTargetConstant: {
                  resourceName: 'geoTargetConstants/2840',
                  name: 'United States',
                  canonicalName: 'United States',
                  targetType: 'Country',
                  countryCode: 'US',
                  status: 'ENABLED',
                },
              },
            ],
          },
        });
      }

      return Promise.resolve({ status: 404, data: {} });
    });

    const out = await resolvePrimaryGeoTargetConstant({
      businessId: '507f1f77bcf86cd799439011',
      customerId: '7809414862',
      label: 'United States',
    });

    expect(out.resourceName).toBe('geoTargetConstants/2840');
    expect(out.label).toBe('United States');
    expect(axios.post).toHaveBeenCalledTimes(2);
  });

  describe('strict keyword-lookup resolution', () => {
    it('resolveStrictGeoTargetConstant preserves exact trimmed place text in mock mode', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'true';

      const result = await resolveStrictGeoTargetConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        label: '  Oakland Hills  ',
      });

      expect(result).toEqual({
        ok: true,
        resourceName: 'geoTargetConstants/mock-geo-oakland-hills',
        place: 'Oakland Hills',
      });
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('resolveStrictGeoTargetConstant returns no_place without US fallback on 404', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'false';
      process.env.GOOGLE_ADS_API_ENABLED = 'true';

      axios.post.mockResolvedValueOnce({ status: 404, data: {} });

      const result = await resolveStrictGeoTargetConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        label: 'miosalon.com area',
      });

      expect(result).toEqual({
        ok: false,
        code: 'no_place',
        reason: 'google_http_error',
        googleStatus: 404,
        suggestionCount: 0,
      });
      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('pickStrictGeoSuggestion returns null for ambiguous Springfield matches', () => {
      const picked = pickStrictGeoSuggestion(
        [
          {
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/1014044',
              name: 'Springfield',
              canonicalName: 'Springfield,Illinois,United States',
              targetType: 'City',
              status: 'ENABLED',
            },
          },
          {
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/1014045',
              name: 'Springfield',
              canonicalName: 'Springfield,Massachusetts,United States',
              targetType: 'City',
              status: 'ENABLED',
            },
          },
        ],
        'Springfield'
      );

      expect(picked).toBeNull();
    });

    it('pickStrictGeoSuggestion keeps the one city when another type shares the place name', () => {
      const picked = pickStrictGeoSuggestion(
        [
          {
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/1026339',
              name: 'Round Rock',
              canonicalName: 'Round Rock,Texas,United States',
              targetType: 'City',
              status: 'ENABLED',
            },
          },
          {
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/9026339',
              name: 'Round Rock',
              canonicalName: 'Round Rock,Texas,United States',
              targetType: 'Municipality',
              status: 'ENABLED',
            },
          },
        ],
        'Round Rock, Texas'
      );

      expect(picked?.resourceName).toBe('geoTargetConstants/1026339');
    });

    it('resolveStrictGeoTargetConstant returns no_place when suggestions are ambiguous', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'false';
      process.env.GOOGLE_ADS_API_ENABLED = 'true';

      axios.post.mockResolvedValueOnce({
        status: 200,
        data: {
          geoTargetConstantSuggestions: [
            {
              geoTargetConstant: {
                resourceName: 'geoTargetConstants/1014044',
                name: 'Springfield',
                canonicalName: 'Springfield,Illinois,United States',
                targetType: 'City',
                status: 'ENABLED',
              },
            },
            {
              geoTargetConstant: {
                resourceName: 'geoTargetConstants/1014045',
                name: 'Springfield',
                canonicalName: 'Springfield,Massachusetts,United States',
                targetType: 'City',
                status: 'ENABLED',
              },
            },
          ],
        },
      });

      const result = await resolveStrictGeoTargetConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        label: 'Springfield',
      });

      expect(result).toMatchObject({
        ok: false,
        code: 'no_place',
        reason: 'no_unique_match',
        googleStatus: 200,
        suggestionCount: 2,
      });
      expect(result.suggestions).toEqual([
        {
          name: 'Springfield',
          canonicalName: 'Springfield,Illinois,United States',
          targetType: 'City',
        },
        {
          name: 'Springfield',
          canonicalName: 'Springfield,Massachusetts,United States',
          targetType: 'City',
        },
      ]);
    });

    it('resolveStrictLanguageConstant returns languageConstants resource in mock mode', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'true';

      const result = await resolveStrictLanguageConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        language: 'English',
      });

      expect(result).toEqual({
        ok: true,
        resourceName: 'languageConstants/mock-lang-en',
      });
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('resolveStrictLanguageConstant returns no_language for unknown language label', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'true';

      const result = await resolveStrictLanguageConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        language: 'Klingon',
      });

      expect(result).toEqual({ ok: false, code: 'no_language' });
    });

    it('languageLabelToCode maps display names locally without provider call', () => {
      expect(languageLabelToCode('English')).toBe('en');
      expect(languageLabelToCode('EN')).toBe('en');
    });

    it('resolveStrictLanguageConstant returns no_language when search returns zero rows', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'false';
      process.env.GOOGLE_ADS_API_ENABLED = 'true';

      axios.post.mockResolvedValueOnce({
        status: 200,
        data: { results: [] },
      });

      const result = await resolveStrictLanguageConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        language: 'English',
      });

      expect(result).toEqual({ ok: false, code: 'no_language' });
    });

    it('generateKeywordPlannerIdeas returns mock ideas without HTTP in mock mode', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'true';

      const result = await generateKeywordPlannerIdeas({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        seedTexts: ['Plumbing repair Austin'],
        geoTargetResourceName: 'geoTargetConstants/2001',
        languageResourceName: 'languageConstants/1000',
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.ideas.length).toBeGreaterThan(0);
      expect(result.ideas.length).toBeLessThanOrEqual(KEYWORD_IDEAS_PAGE_SIZE);
      expect(result.ideas[0]?.keywordIdeaMetrics?.lowTopOfPageBidMicros).toBeDefined();
      expect(result.ideas[0]?.keywordIdeaMetrics?.competition).toBeDefined();
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('generateKeywordPlannerIdeas returns google_http_error detail on non-2xx', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'false';
      process.env.GOOGLE_ADS_API_ENABLED = 'true';

      axios.post.mockResolvedValueOnce({
        status: 403,
        data: {
          error: {
            code: 403,
            message: 'The developer token is only approved for test accounts.',
            status: 'PERMISSION_DENIED',
          },
        },
      });

      const result = await generateKeywordPlannerIdeas({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        seedTexts: ['Salon software Round Rock'],
        geoTargetResourceName: 'geoTargetConstants/2001',
        languageResourceName: 'languageConstants/1000',
      });

      expect(result).toMatchObject({
        ok: false,
        reason: 'google_http_error',
        googleStatus: 403,
        message: 'The developer token is only approved for test accounts.',
      });
    });

    it('generateKeywordPlannerIdeas posts first-page Google Search request with 50 ideas', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'false';
      process.env.GOOGLE_ADS_API_ENABLED = 'true';

      axios.post.mockResolvedValueOnce({
        status: 200,
        data: {
          results: [{ text: 'Plumbing repair Austin', keywordIdeaMetrics: { avgMonthlySearches: 40 } }],
        },
      });

      const result = await generateKeywordPlannerIdeas({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        seedTexts: ['Plumbing repair Austin'],
        geoTargetResourceName: 'geoTargetConstants/2001',
        languageResourceName: 'languageConstants/1000',
      });

      expect(result.ok).toBe(true);
      const [, body] = axios.post.mock.calls[0];
      expect(body).toMatchObject({
        language: 'languageConstants/1000',
        geoTargetConstants: ['geoTargetConstants/2001'],
        keywordPlanNetwork: 'GOOGLE_SEARCH',
        includeAdultKeywords: false,
        pageSize: KEYWORD_IDEAS_PAGE_SIZE,
        keywordSeed: { keywords: ['Plumbing repair Austin'] },
      });
      expect(body.historicalMetricsOptions).toBeUndefined();
    });

    it('resolveStrictLanguageConstant returns resource name on single search hit', async () => {
      process.env.GOOGLE_ADS_API_MOCK = 'false';
      process.env.GOOGLE_ADS_API_ENABLED = 'true';

      axios.post.mockResolvedValueOnce({
        status: 200,
        data: {
          results: [
            {
              languageConstant: {
                resourceName: 'languageConstants/1000',
                code: 'en',
              },
            },
          ],
        },
      });

      const result = await resolveStrictLanguageConstant({
        businessId: '507f1f77bcf86cd799439011',
        customerId: '1234567890',
        language: 'en',
      });

      expect(result).toEqual({
        ok: true,
        resourceName: 'languageConstants/1000',
      });
    });
  });
});
