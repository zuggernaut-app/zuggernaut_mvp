'use strict';

const { withProviderRateLimit } = require('../../lib/providerRateLimit');
const { createLogger } = require('../../lib/observability/logger');
const { resolveGoogleAdsCustomerAuth } = require('./googleAdsCustomerAuth');
const {
  GoogleAdsApiError,
  buildGoogleAdsApiUrl,
  buildGoogleAdsHeaders,
  createGoogleAdsApiErrorFromResponse,
  getGoogleAdsRequestTimeoutMs,
  googleAdsPost,
  normalizeCustomerId,
} = require('./googleAdsApiConfig');

const log = createLogger({ name: 'googleAdsReportClient' });

/**
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId | string} ctx.businessId
 * @param {string} ctx.customerId
 * @param {string} ctx.campaignResourceName
 */
async function fetchCampaignPerformanceMetrics(ctx) {
  const { businessId, customerId, campaignResourceName } = ctx;
  const normalizedCustomerId = normalizeCustomerId(customerId);
  if (!normalizedCustomerId) {
    throw new GoogleAdsApiError('Invalid Google Ads customer id.', 'GOOGLE_ADS_INVALID_CUSTOMER');
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    return {
      impressions: 1200,
      clicks: 84,
      costMicros: 45_000_000,
      conversions: 6,
      dateRangeDays: 30,
      source: 'google_ads_api_mock',
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new GoogleAdsApiError(
      'Google Ads API is not enabled (set GOOGLE_ADS_API_ENABLED=true after configuring credentials).',
      'GOOGLE_ADS_API_NOT_ENABLED'
    );
  }

  const query = `
    SELECT
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions
    FROM campaign
    WHERE campaign.resource_name = '${campaignResourceName.replace(/'/g, "\\'")}'
      AND segments.date DURING LAST_30_DAYS
  `;

  const { accessToken, headerOpts } = await resolveGoogleAdsCustomerAuth(businessId, normalizedCustomerId);
  const url = buildGoogleAdsApiUrl(`customers/${normalizedCustomerId}/googleAds:search`);
  const res = await withProviderRateLimit('google_ads', () =>
    googleAdsPost(
      url,
      { query },
      {
        headers: buildGoogleAdsHeaders(accessToken, headerOpts),
        timeout: getGoogleAdsRequestTimeoutMs(),
        validateStatus: () => true,
      }
    )
  );

  if (res.status < 200 || res.status >= 300) {
    throw await createGoogleAdsApiErrorFromResponse(
      res.status,
      res.data,
      'GOOGLE_ADS_PERFORMANCE_QUERY_FAILED',
      { label: 'Google Ads campaign performance', action: 'googleAds:search' }
    );
  }

  let impressions = 0;
  let clicks = 0;
  let costMicros = 0;
  let conversions = 0;

  const rows = Array.isArray(res.data?.results) ? res.data.results : [];
  for (const row of rows) {
    const metrics = row?.metrics ?? {};
    impressions += Number(metrics.impressions ?? 0);
    clicks += Number(metrics.clicks ?? 0);
    costMicros += Number(metrics.costMicros ?? metrics.cost_micros ?? 0);
    conversions += Number(metrics.conversions ?? 0);
  }

  log.info(
    {
      businessId: businessId.toString(),
      customerId: normalizedCustomerId,
      campaignResourceName,
      impressions,
      clicks,
    },
    'google_ads.performance.fetched'
  );

  return {
    impressions,
    clicks,
    costMicros,
    conversions,
    dateRangeDays: 30,
    source: 'google_ads_api',
  };
}

/**
 * @param {object} ctx
 * @param {import('mongoose').Types.ObjectId | string} ctx.businessId
 * @param {string} ctx.customerId
 * @param {string} ctx.adResourceName
 */
async function fetchAdPolicyStatus(ctx) {
  const { businessId, customerId, adResourceName } = ctx;
  const normalizedCustomerId = normalizeCustomerId(customerId);
  if (!normalizedCustomerId || !adResourceName) {
    throw new GoogleAdsApiError('Invalid ad policy query input.', 'GOOGLE_ADS_INVALID_AD');
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    return {
      approvalStatus: 'APPROVED',
      policyTopic: null,
      source: 'google_ads_api_mock',
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new GoogleAdsApiError('Google Ads API is not enabled.', 'GOOGLE_ADS_API_NOT_ENABLED');
  }

  const escaped = String(adResourceName).replace(/'/g, "\\'");
  const query = `
    SELECT
      ad_group_ad.policy_summary.approval_status,
      ad_group_ad.policy_summary.policy_topic_entries
    FROM ad_group_ad
    WHERE ad_group_ad.resource_name = '${escaped}'
    LIMIT 1
  `;

  const { accessToken, headerOpts } = await resolveGoogleAdsCustomerAuth(businessId, normalizedCustomerId);
  const url = buildGoogleAdsApiUrl(`customers/${normalizedCustomerId}/googleAds:search`);
  const res = await withProviderRateLimit('google_ads', () =>
    googleAdsPost(
      url,
      { query },
      {
        headers: buildGoogleAdsHeaders(accessToken, headerOpts),
        timeout: getGoogleAdsRequestTimeoutMs(),
        validateStatus: () => true,
      }
    )
  );

  if (res.status < 200 || res.status >= 300) {
    throw await createGoogleAdsApiErrorFromResponse(
      res.status,
      res.data,
      'GOOGLE_ADS_POLICY_QUERY_FAILED',
      { label: 'Google Ads ad policy', action: 'googleAds:search' }
    );
  }

  const row = Array.isArray(res.data?.results) ? res.data.results[0] : null;
  const summary = row?.adGroupAd?.policySummary ?? row?.ad_group_ad?.policy_summary ?? {};
  const approvalStatus = summary.approvalStatus ?? summary.approval_status ?? 'UNKNOWN';
  const topics = summary.policyTopicEntries ?? summary.policy_topic_entries ?? [];
  const firstTopic = Array.isArray(topics) && topics.length > 0 ? topics[0] : null;
  const policyTopic =
    typeof firstTopic === 'string'
      ? firstTopic
      : firstTopic?.topic ?? firstTopic?.policyTopic ?? null;

  return {
    approvalStatus,
    policyTopic: policyTopic ? String(policyTopic) : null,
    source: 'google_ads_api',
  };
}

/**
 * @param {string} date
 * @returns {string}
 */
function normalizeGaqlDateSegment(date) {
  const raw = String(date ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  if (/^\d{8}$/.test(raw)) {
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }
  return raw;
}

/**
 * Cumulative clicks and spend for one campaign since first enable (`campaign-stop-watch`).
 *
 * @param {object} ctx
 */
async function fetchCampaignClicksAndSpendSinceDate(ctx) {
  const { businessId, customerId, campaignResourceName, sinceDate } = ctx;
  const normalizedCustomerId = normalizeCustomerId(customerId);
  const sinceDay = normalizeGaqlDateSegment(sinceDate);
  if (!normalizedCustomerId || !campaignResourceName || !sinceDay) {
    throw new GoogleAdsApiError('Invalid campaign metrics query input.', 'GOOGLE_ADS_INVALID_CAMPAIGN');
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    const mock = process.env.CAMPAIGN_STOP_WATCH_MOCK_METRICS;
    if (mock) {
      try {
        const parsed = JSON.parse(mock);
        return {
          clicks: Number(parsed.clicks ?? 0),
          costMicros: Number(parsed.costMicros ?? 0),
          dataThroughDay: String(parsed.dataThroughDay ?? sinceDay),
          dataThroughAt: parsed.dataThroughAt ?? new Date().toISOString(),
          source: 'google_ads_api_mock',
        };
      } catch {
        // fall through
      }
    }
    return {
      clicks: 0,
      costMicros: 0,
      dataThroughDay: sinceDay,
      dataThroughAt: new Date().toISOString(),
      source: 'google_ads_api_mock',
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new GoogleAdsApiError('Google Ads API is not enabled.', 'GOOGLE_ADS_API_NOT_ENABLED');
  }

  const escapedCampaign = campaignResourceName.replace(/'/g, "\\'");
  const query = `
    SELECT
      segments.date,
      metrics.clicks,
      metrics.cost_micros
    FROM campaign
    WHERE campaign.resource_name = '${escapedCampaign}'
      AND segments.date >= '${sinceDay.replace(/'/g, "\\'")}'
  `;

  const { accessToken, headerOpts } = await resolveGoogleAdsCustomerAuth(businessId, normalizedCustomerId);
  const url = buildGoogleAdsApiUrl(`customers/${normalizedCustomerId}/googleAds:search`);
  const res = await withProviderRateLimit('google_ads', () =>
    googleAdsPost(
      url,
      { query },
      {
        headers: buildGoogleAdsHeaders(accessToken, headerOpts),
        timeout: getGoogleAdsRequestTimeoutMs(),
        validateStatus: () => true,
      }
    )
  );

  if (res.status < 200 || res.status >= 300) {
    throw await createGoogleAdsApiErrorFromResponse(
      res.status,
      res.data,
      'GOOGLE_ADS_CAMPAIGN_METRICS_SINCE_FAILED',
      { label: 'Google Ads campaign metrics since enable', action: 'googleAds:search' }
    );
  }

  let clicks = 0;
  let costMicros = 0;
  let dataThroughDay = sinceDay;
  const rows = Array.isArray(res.data?.results) ? res.data.results : [];
  for (const row of rows) {
    const metrics = row?.metrics ?? {};
    clicks += Number(metrics.clicks ?? 0);
    costMicros += Number(metrics.costMicros ?? metrics.cost_micros ?? 0);
    const day = row?.segments?.date;
    if (day) {
      const normalized = normalizeGaqlDateSegment(day);
      if (normalized > dataThroughDay) {
        dataThroughDay = normalized;
      }
    }
  }

  return {
    clicks,
    costMicros,
    dataThroughDay,
    dataThroughAt: new Date().toISOString(),
    source: 'google_ads_api',
  };
}

/**
 * Counted and shorter calls from the call report for this campaign (`campaign-stop-watch`).
 *
 * @param {object} ctx
 */
async function fetchCampaignCallReportCountsSince(ctx) {
  const {
    businessId,
    customerId,
    campaignResourceName,
    sinceDate,
    countedCallMinSeconds = 60,
  } = ctx;
  const normalizedCustomerId = normalizeCustomerId(customerId);
  const sinceDay = normalizeGaqlDateSegment(sinceDate);
  if (!normalizedCustomerId || !campaignResourceName || !sinceDay) {
    throw new GoogleAdsApiError('Invalid call report query input.', 'GOOGLE_ADS_INVALID_CAMPAIGN');
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    const mock = process.env.CAMPAIGN_STOP_WATCH_MOCK_CALLS;
    if (mock) {
      try {
        const parsed = JSON.parse(mock);
        return {
          countedCalls: Number(parsed.countedCalls ?? 0),
          shorterCalls: Number(parsed.shorterCalls ?? 0),
          dataThroughDay: String(parsed.dataThroughDay ?? sinceDay),
          dataThroughAt: parsed.dataThroughAt ?? new Date().toISOString(),
          source: 'google_ads_api_mock',
        };
      } catch {
        // fall through
      }
    }
    return {
      countedCalls: 0,
      shorterCalls: 0,
      dataThroughDay: sinceDay,
      dataThroughAt: new Date().toISOString(),
      source: 'google_ads_api_mock',
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new GoogleAdsApiError('Google Ads API is not enabled.', 'GOOGLE_ADS_API_NOT_ENABLED');
  }

  const escapedCampaign = campaignResourceName.replace(/'/g, "\\'");
  const query = `
    SELECT
      segments.date,
      call_view.call_duration_seconds
    FROM call_view
    WHERE campaign.resource_name = '${escapedCampaign}'
      AND segments.date >= '${sinceDay.replace(/'/g, "\\'")}'
  `;

  const { accessToken, headerOpts } = await resolveGoogleAdsCustomerAuth(businessId, normalizedCustomerId);
  const url = buildGoogleAdsApiUrl(`customers/${normalizedCustomerId}/googleAds:search`);
  const res = await withProviderRateLimit('google_ads', () =>
    googleAdsPost(
      url,
      { query },
      {
        headers: buildGoogleAdsHeaders(accessToken, headerOpts),
        timeout: getGoogleAdsRequestTimeoutMs(),
        validateStatus: () => true,
      }
    )
  );

  if (res.status < 200 || res.status >= 300) {
    throw await createGoogleAdsApiErrorFromResponse(
      res.status,
      res.data,
      'GOOGLE_ADS_CALL_REPORT_FAILED',
      { label: 'Google Ads call report', action: 'googleAds:search' }
    );
  }

  let countedCalls = 0;
  let shorterCalls = 0;
  let dataThroughDay = sinceDay;
  const rows = Array.isArray(res.data?.results) ? res.data.results : [];
  for (const row of rows) {
    const callView = row?.callView ?? row?.call_view ?? {};
    const duration = Number(callView.callDurationSeconds ?? callView.call_duration_seconds ?? 0);
    if (duration >= countedCallMinSeconds) {
      countedCalls += 1;
    } else if (duration > 0) {
      shorterCalls += 1;
    }
    const day = row?.segments?.date;
    if (day) {
      const normalized = normalizeGaqlDateSegment(day);
      if (normalized > dataThroughDay) {
        dataThroughDay = normalized;
      }
    }
  }

  return {
    countedCalls,
    shorterCalls,
    dataThroughDay,
    dataThroughAt: new Date().toISOString(),
    source: 'google_ads_api',
  };
}

/**
 * Fresh Google read of the four call-check conditions (`campaign-stop-watch`).
 *
 * @param {object} ctx
 */
async function fetchCampaignStopWatchCallCheckRead(ctx) {
  const {
    businessId,
    customerId,
    campaignResourceName,
    conversionResourceName,
    callAssetResourceName,
  } = ctx;
  const normalizedCustomerId = normalizeCustomerId(customerId);

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    const mode = String(process.env.CAMPAIGN_STOP_WATCH_MOCK_CALL_CHECK ?? 'passed').toLowerCase();
    if (mode === 'unconfirmed') {
      return {
        readStatus: 'unconfirmed',
        conversionActive: null,
        callReportingOn: null,
        callButtonOnCampaign: null,
        phoneNumberVerified: null,
        source: 'google_ads_api_mock',
      };
    }
    if (mode === 'failed') {
      return {
        readStatus: 'failed',
        conversionActive: false,
        callReportingOn: true,
        callButtonOnCampaign: true,
        phoneNumberVerified: true,
        source: 'google_ads_api_mock',
      };
    }
    return {
      readStatus: 'passed',
      conversionActive: true,
      callReportingOn: true,
      callButtonOnCampaign: true,
      phoneNumberVerified: true,
      source: 'google_ads_api_mock',
    };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    return {
      readStatus: 'unconfirmed',
      conversionActive: null,
      callReportingOn: null,
      callButtonOnCampaign: null,
      phoneNumberVerified: null,
      source: 'google_ads_api_disabled',
    };
  }

  if (!normalizedCustomerId || !campaignResourceName) {
    return {
      readStatus: 'unconfirmed',
      conversionActive: null,
      callReportingOn: null,
      callButtonOnCampaign: null,
      phoneNumberVerified: null,
      source: 'invalid_input',
    };
  }

  /** @type {boolean | null} */
  let conversionActive = null;
  /** @type {boolean | null} */
  let callReportingOn = null;
  /** @type {boolean | null} */
  let callButtonOnCampaign = null;
  /** @type {boolean | null} */
  let phoneNumberVerified = null;

  const { accessToken, headerOpts } = await resolveGoogleAdsCustomerAuth(businessId, normalizedCustomerId);
  const url = buildGoogleAdsApiUrl(`customers/${normalizedCustomerId}/googleAds:search`);

  async function runQuery(query) {
    const res = await withProviderRateLimit('google_ads', () =>
      googleAdsPost(
        url,
        { query },
        {
          headers: buildGoogleAdsHeaders(accessToken, headerOpts),
          timeout: getGoogleAdsRequestTimeoutMs(),
          validateStatus: () => true,
        }
      )
    );
    if (res.status < 200 || res.status >= 300) {
      return null;
    }
    return Array.isArray(res.data?.results) ? res.data.results : [];
  }

  if (conversionResourceName) {
    const escaped = String(conversionResourceName).replace(/'/g, "\\'");
    const rows = await runQuery(`
      SELECT conversion_action.status, conversion_action.resource_name
      FROM conversion_action
      WHERE conversion_action.resource_name = '${escaped}'
      LIMIT 1
    `);
    if (rows && rows.length > 0) {
      const row = rows[0]?.conversionAction ?? rows[0]?.conversion_action ?? {};
      conversionActive = String(row.status ?? '').toUpperCase() === 'ENABLED';
    }
  }

  const reportingRows = await runQuery(`
    SELECT customer.call_reporting_setting.call_reporting_enabled
    FROM customer
    LIMIT 1
  `);
  if (reportingRows && reportingRows.length > 0) {
    const customer = reportingRows[0]?.customer ?? {};
    const setting = customer.callReportingSetting ?? customer.call_reporting_setting ?? {};
    callReportingOn = setting.callReportingEnabled === true || setting.call_reporting_enabled === true;
  }

  const escapedCampaign = campaignResourceName.replace(/'/g, "\\'");
  const assetRows = await runQuery(`
    SELECT campaign_asset.status, asset.call_asset.phone_number
    FROM campaign_asset
    WHERE campaign.resource_name = '${escapedCampaign}'
      AND campaign_asset.field_type = 'CALL'
    LIMIT 5
  `);
  if (assetRows && assetRows.length > 0) {
    callButtonOnCampaign = assetRows.some((row) => {
      const ca = row?.campaignAsset ?? row?.campaign_asset ?? {};
      return String(ca.status ?? 'ENABLED').toUpperCase() !== 'REMOVED';
    });
  } else if (callAssetResourceName) {
    const escapedAsset = String(callAssetResourceName).replace(/'/g, "\\'");
    const linkedRows = await runQuery(`
      SELECT campaign_asset.status
      FROM campaign_asset
      WHERE campaign.resource_name = '${escapedCampaign}'
        AND campaign_asset.asset = '${escapedAsset}'
      LIMIT 1
    `);
    if (linkedRows && linkedRows.length > 0) {
      const ca = linkedRows[0]?.campaignAsset ?? linkedRows[0]?.campaign_asset ?? {};
      callButtonOnCampaign = String(ca.status ?? 'ENABLED').toUpperCase() !== 'REMOVED';
    }
  }

  if (callAssetResourceName) {
    const escapedAsset = String(callAssetResourceName).replace(/'/g, "\\'");
    const phoneRows = await runQuery(`
      SELECT asset.call_asset.phone_number
      FROM asset
      WHERE asset.resource_name = '${escapedAsset}'
      LIMIT 1
    `);
    if (phoneRows && phoneRows.length > 0) {
      const asset = phoneRows[0]?.asset ?? {};
      const callAsset = asset.callAsset ?? asset.call_asset ?? {};
      const phone = callAsset.phoneNumber ?? callAsset.phone_number;
      phoneNumberVerified = Boolean(String(phone ?? '').trim());
    }
  } else if (assetRows && assetRows.length > 0) {
    phoneNumberVerified = assetRows.some((row) => {
      const asset = row?.asset ?? {};
      const callAsset = asset.callAsset ?? asset.call_asset ?? {};
      const phone = callAsset.phoneNumber ?? callAsset.phone_number;
      return Boolean(String(phone ?? '').trim());
    });
  }

  const values = [conversionActive, callReportingOn, callButtonOnCampaign, phoneNumberVerified];
  if (values.some((value) => value === null)) {
    return {
      readStatus: 'unconfirmed',
      conversionActive,
      callReportingOn,
      callButtonOnCampaign,
      phoneNumberVerified,
      source: 'google_ads_api',
    };
  }

  const passed = values.every((value) => value === true);
  return {
    readStatus: passed ? 'passed' : 'failed',
    conversionActive,
    callReportingOn,
    callButtonOnCampaign,
    phoneNumberVerified,
    source: 'google_ads_api',
  };
}

/**
 * @param {object} ctx
 */
async function fetchCustomerAccountStatus(ctx) {
  const { businessId, customerId } = ctx;
  const normalizedCustomerId = normalizeCustomerId(customerId);
  if (!normalizedCustomerId) {
    throw new GoogleAdsApiError('Invalid customer id.', 'GOOGLE_ADS_INVALID_CUSTOMER');
  }

  if (process.env.GOOGLE_ADS_API_MOCK === 'true') {
    const status = String(process.env.CAMPAIGN_STOP_WATCH_MOCK_CUSTOMER_STATUS ?? 'ENABLED');
    return { status, source: 'google_ads_api_mock' };
  }

  if (process.env.GOOGLE_ADS_API_ENABLED !== 'true') {
    throw new GoogleAdsApiError('Google Ads API is not enabled.', 'GOOGLE_ADS_API_NOT_ENABLED');
  }

  const query = 'SELECT customer.status FROM customer LIMIT 1';
  const { accessToken, headerOpts } = await resolveGoogleAdsCustomerAuth(businessId, normalizedCustomerId);
  const url = buildGoogleAdsApiUrl(`customers/${normalizedCustomerId}/googleAds:search`);
  const res = await withProviderRateLimit('google_ads', () =>
    googleAdsPost(
      url,
      { query },
      {
        headers: buildGoogleAdsHeaders(accessToken, headerOpts),
        timeout: getGoogleAdsRequestTimeoutMs(),
        validateStatus: () => true,
      }
    )
  );

  if (res.status < 200 || res.status >= 300) {
    throw await createGoogleAdsApiErrorFromResponse(
      res.status,
      res.data,
      'GOOGLE_ADS_CUSTOMER_STATUS_FAILED',
      { label: 'Google Ads customer status', action: 'googleAds:search' }
    );
  }

  const row = Array.isArray(res.data?.results) ? res.data.results[0] : null;
  const customer = row?.customer ?? {};
  return {
    status: customer.status ?? customer.Status ?? null,
    source: 'google_ads_api',
  };
}

module.exports = {
  fetchCampaignPerformanceMetrics,
  fetchAdPolicyStatus,
  fetchCampaignClicksAndSpendSinceDate,
  fetchCampaignCallReportCountsSince,
  fetchCampaignStopWatchCallCheckRead,
  fetchCustomerAccountStatus,
  normalizeGaqlDateSegment,
};
