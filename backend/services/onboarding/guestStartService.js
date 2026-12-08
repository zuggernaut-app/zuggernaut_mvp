'use strict';

const mongoose = require('mongoose');
const { validateOptionalHttpUrl } = require('../../lib/validation');
const { normalizeStartUrl } = require('../../services/scraper/staticScraper');
const { runStaticScrape } = require('../../services/scraper/staticScraper');
const { deriveScrapeHints } = require('../capabilities/leadCampaignContentService');
const { buildEmptyScrapeSuggestion } = require('../../constants/onboarding');
const { createLogger } = require('../../lib/observability/logger');

const GuestStartSession = mongoose.model('GuestStartSession');
const BusinessContext = mongoose.model('BusinessContext');
const logger = createLogger({ name: 'guestStart' });

const GUEST_SESSION_TTL_MS = 48 * 60 * 60 * 1000;

function sessionResponse(doc) {
  return {
    sessionToken: doc.token,
    websiteUrl: doc.websiteUrl,
    scrapeStatus: doc.scrapeStatus,
    suggested: doc.suggested ?? null,
    clientSnapshot: doc.clientSnapshot ?? null,
    ready: doc.scrapeStatus === 'SUCCEEDED' || doc.scrapeStatus === 'FAILED',
  };
}

/**
 * @param {string} websiteUrlRaw
 */
async function createGuestSession(websiteUrlRaw) {
  const trimmed = typeof websiteUrlRaw === 'string' ? websiteUrlRaw.trim() : '';
  if (!trimmed) {
    const err = new Error('websiteUrl is required');
    err.code = 'validation_error';
    throw err;
  }
  const check = validateOptionalHttpUrl(trimmed);
  if (!check.ok || !check.value) {
    const err = new Error('websiteUrl is invalid');
    err.code = 'validation_error';
    throw err;
  }
  const websiteUrl = normalizeStartUrl(check.value);
  const expiresAt = new Date(Date.now() + GUEST_SESSION_TTL_MS);

  const doc = await GuestStartSession.create({
    websiteUrl,
    scrapeStatus: 'QUEUED',
    expiresAt,
  });

  setImmediate(() => {
    void runGuestScrape(doc.token).catch((err) => {
      logger.warn({ token: doc.token, err: err?.message }, 'guest_scrape_unhandled');
    });
  });

  return sessionResponse(doc);
}

/**
 * @param {string} token
 */
async function getGuestSession(token) {
  const doc = await GuestStartSession.findOne({ token: String(token).trim() }).lean();
  if (!doc) {
    return null;
  }
  return sessionResponse(doc);
}

/**
 * @param {string} token
 * @param {object} clientSnapshot
 */
async function updateGuestSnapshot(token, clientSnapshot) {
  if (!clientSnapshot || typeof clientSnapshot !== 'object') {
    const err = new Error('clientSnapshot is required');
    err.code = 'validation_error';
    throw err;
  }
  const doc = await GuestStartSession.findOneAndUpdate(
    { token: String(token).trim(), claimedAt: { $exists: false } },
    { $set: { clientSnapshot } },
    { returnDocument: 'after' }
  ).lean();
  if (!doc) {
    return null;
  }
  return sessionResponse(doc);
}

/**
 * @param {string} token
 */
async function runGuestScrape(token) {
  const doc = await GuestStartSession.findOne({ token: String(token).trim() });
  if (!doc || doc.scrapeStatus === 'SUCCEEDED' || doc.scrapeStatus === 'FAILED') {
    return;
  }

  doc.scrapeStatus = 'RUNNING';
  await doc.save();

  const websiteUrl = doc.websiteUrl;
  try {
    const raw = await runStaticScrape(websiteUrl);
    const pages = Array.isArray(raw?.pages) ? raw.pages : [];
    let suggested;
    if (pages.length > 0) {
      suggested = await deriveScrapeHints({ pages });
    } else {
      suggested = buildEmptyScrapeSuggestion(websiteUrl);
    }
    doc.suggested = suggested;
    doc.scrapeStatus = 'SUCCEEDED';
    doc.lastErrorSummary = null;
  } catch (err) {
    logger.warn({ token, websiteUrl, err: err?.message }, 'guest_scrape_failed');
    doc.suggested = buildEmptyScrapeSuggestion(websiteUrl);
    doc.scrapeStatus = 'FAILED';
    doc.lastErrorSummary =
      typeof err?.message === 'string' ? err.message.slice(0, 240) : 'scrape_failed';
  }
  await doc.save();
}

/**
 * @param {object} params
 * @param {string} params.token
 * @param {import('mongoose').Types.ObjectId} params.userId
 * @param {import('mongoose').Types.ObjectId} params.businessId
 */
async function claimGuestSessionForUser({ token, userId, businessId }) {
  const session = await GuestStartSession.findOne({
    token: String(token).trim(),
    claimedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  });
  if (!session) {
    return { claimed: false };
  }

  const snap =
    session.clientSnapshot && typeof session.clientSnapshot === 'object'
      ? session.clientSnapshot
      : {};
  const suggested =
    session.suggested && typeof session.suggested === 'object' ? session.suggested : {};

  const businessName =
    typeof snap.businessName === 'string' && snap.businessName.trim()
      ? snap.businessName.trim()
      : typeof suggested.businessName === 'string'
        ? suggested.businessName.trim()
        : undefined;

  const primaryOffer =
    typeof snap.primaryOffer === 'string' && snap.primaryOffer.trim()
      ? snap.primaryOffer.trim()
      : Array.isArray(suggested.services) && suggested.services[0]
        ? String(suggested.services[0]).trim()
        : undefined;

  const serviceArea =
    typeof snap.serviceArea === 'string' && snap.serviceArea.trim()
      ? snap.serviceArea.trim()
      : Array.isArray(suggested.serviceAreas) && suggested.serviceAreas[0]
        ? String(suggested.serviceAreas[0]).trim()
        : undefined;

  const howBuyersContact =
    typeof snap.howBuyersContact === 'string' && snap.howBuyersContact.trim()
      ? snap.howBuyersContact.trim()
      : typeof suggested.howBuyersContact === 'string'
        ? suggested.howBuyersContact.trim()
        : undefined;

  const orderValueHint =
    typeof snap.orderValueHint === 'string' && snap.orderValueHint.trim()
      ? snap.orderValueHint.trim()
      : undefined;

  const update = {
    websiteUrl: session.websiteUrl,
    intakeFieldSources: { websiteUrl: 'customer' },
  };
  if (businessName) {
    update.businessName = businessName;
    update.intakeFieldSources.businessName = 'customer';
  }
  if (primaryOffer) {
    update.services = [primaryOffer];
    update.intakeFieldSources.services = 'customer';
  }
  if (serviceArea) {
    update.serviceAreas = [serviceArea];
    update.intakeFieldSources.serviceAreas = 'customer';
  }
  if (howBuyersContact) {
    update.howBuyersContact = howBuyersContact;
    update.intakeFieldSources.howBuyersContact = 'customer';
  }
  if (orderValueHint) {
    update.orderValueHint = orderValueHint;
    update.intakeFieldSources.orderValueHint = 'customer';
  }

  const existing = await BusinessContext.findOne({ businessId, userId })
    .select('intakeFieldSources')
    .lean();
  update.intakeFieldSources = {
    ...(existing?.intakeFieldSources && typeof existing.intakeFieldSources === 'object'
      ? existing.intakeFieldSources
      : {}),
    ...update.intakeFieldSources,
  };

  await BusinessContext.updateOne({ businessId, userId }, { $set: update });

  session.claimedAt = new Date();
  session.claimedByUserId = userId;
  await session.save();

  return { claimed: true };
}

module.exports = {
  createGuestSession,
  getGuestSession,
  updateGuestSnapshot,
  claimGuestSessionForUser,
};