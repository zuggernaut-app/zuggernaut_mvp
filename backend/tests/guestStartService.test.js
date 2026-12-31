'use strict';

jest.mock('../services/scraper/staticScraper', () => ({
  normalizeStartUrl: (url) => url,
  runStaticScrape: jest.fn(),
}));

jest.mock('../services/ai/llmClient', () => ({
  isLlmEnabled: jest.fn(() => true),
  completeJson: jest.fn(),
  LlmClientError: class LlmClientError extends Error {
    constructor(message) {
      super(message);
      this.name = 'LlmClientError';
    }
  },
}));

const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../app');
const { runStaticScrape } = require('../services/scraper/staticScraper');
const { isLlmEnabled, completeJson, LlmClientError } = require('../services/ai/llmClient');
const { deriveScrapeHints } = require('../services/capabilities/leadCampaignContentService');
const {
  claimGuestSessionForUser,
  buildClaimBusinessUpdate,
  isValidGuestPreviewCity,
  filterValidGuestPreviewCities,
  mergeGuestModelPasses,
  detectHowBuyersContactFromScrape,
  parseJobPriceBandFromCorpus,
  normalizeGuestModelPass,
} = require('../services/onboarding/guestStartService');

async function waitForGuestScrape(token) {
  const GuestStartSession = mongoose.model('GuestStartSession');
  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 15_000;
    const check = async () => {
      const doc = await GuestStartSession.findOne({ token }).lean();
      if (doc?.scrapeStatus === 'SUCCEEDED' || doc?.scrapeStatus === 'FAILED') {
        resolve();
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error('timed out waiting for guest scrape'));
        return;
      }
      setTimeout(() => {
        void check();
      }, 50);
    };
    void check();
  });
}

describe('guest preview suggestion helpers', () => {
  it('rejects consultancy phrase lists as confirm cities', () => {
    expect(
      isValidGuestPreviewCity('IT consultancy, customer onboarding, implementations'),
    ).toBe(false);
  });

  it('keeps Los Angeles County as a place', () => {
    expect(isValidGuestPreviewCity('Los Angeles County')).toBe(true);
  });

  it('rejects customer types as confirm cities', () => {
    expect(isValidGuestPreviewCity('Salons')).toBe(false);
    expect(isValidGuestPreviewCity('Spas')).toBe(false);
    expect(isValidGuestPreviewCity('Aesthetic Clinics')).toBe(false);
  });

  it('rejects a city that matches the suggested service', () => {
    expect(isValidGuestPreviewCity('Drain cleaning', ['Drain cleaning'])).toBe(false);
  });

  it('stores several valid places after filtering', () => {
    const areas = filterValidGuestPreviewCities([
      'Austin, TX',
      'Round Rock, TX',
      'IT consultancy, customer onboarding, implementations',
      'Los Angeles County',
      'Salons',
    ]);
    expect(areas).toEqual(['Austin, TX', 'Round Rock, TX', 'Los Angeles County']);
  });

  it('preselects call when only phone is detected', () => {
    const contact = detectHowBuyersContactFromScrape(
      [{ url: 'https://example.com', text: 'Call us at (512) 555-0199 today.' }],
      { phones: ['(512) 555-0199'] },
    );
    expect(contact).toBe('call');
  });

  it('leaves contact empty when both phone and form are present', () => {
    const contact = detectHowBuyersContactFromScrape(
      [
        {
          url: 'https://example.com/contact',
          text: 'Phone (512) 555-0199. Fill out our contact form for a quote.',
        },
      ],
      { phones: ['(512) 555-0199'] },
    );
    expect(contact).toBe('');
  });

  it('leaves typical job price blank without a quoted job amount', () => {
    expect(parseJobPriceBandFromCorpus('Quality plumbing since 1990.')).toBe('');
  });

  it('maps a quoted job price to a band using the lower bound of ranges', () => {
    expect(parseJobPriceBandFromCorpus('Repairs from $300 – $600 per visit.')).toBe('350');
  });

  it('ignores hourly quotes for job price bands', () => {
    expect(parseJobPriceBandFromCorpus('$95 per hour for service calls')).toBe('');
  });

  it('ignores software and plan prices for job price bands', () => {
    expect(parseJobPriceBandFromCorpus('Plans start at $99 per month.')).toBe('');
    expect(parseJobPriceBandFromCorpus('Salon software pricing from $150.')).toBe('');
  });

  it('merge drops customer-type service areas', () => {
    const merged = mergeGuestModelPasses(
      {
        businessName: 'MioSalon',
        services: ['Salon Management Software'],
        serviceAreas: ['Salons', 'Spas', 'Aesthetic Clinics'],
      },
      {
        businessName: 'MioSalon',
        services: ['Salon Management Software'],
        serviceAreas: ['Salons'],
      },
      'MioSalon salon management software for salons spas and aesthetic clinics',
    );
    expect(merged.serviceAreas).toEqual([]);
  });

  it('merge keeps scrape-backed wording when passes differ only by suffix', () => {
    const corpus = 'TRM Plumbing Ltd offers drain cleaning in Austin, TX';
    const merged = mergeGuestModelPasses(
      { businessName: 'TRM Plumbing', services: ['Drain cleaning'] },
      { businessName: 'TRM Plumbing Ltd', services: ['Drain cleaning'] },
      corpus,
    );
    expect(merged.businessName).toBe('TRM Plumbing Ltd');
    expect(merged.services).toEqual(['Drain cleaning']);
  });

  it('normalizeGuestModelPass drops unknown keys', () => {
    expect(
      normalizeGuestModelPass({
        businessName: 'Acme',
        extra: 'nope',
        services: ['Roofing'],
      }),
    ).toEqual({ businessName: 'Acme', services: ['Roofing'] });
  });
});

describe('guest start preview scrape', () => {
  const app = createApp();

  beforeEach(() => {
    runStaticScrape.mockReset();
    completeJson.mockReset();
    isLlmEnabled.mockReset();
    isLlmEnabled.mockReturnValue(true);
  });

  it('stores every valid service area from merged model passes on the guest session', async () => {
    const serviceAreas = ['Austin, TX', 'Round Rock, TX', 'Cedar Park, TX'];
    runStaticScrape.mockResolvedValue({
      pages: [{ url: 'https://example.com', title: 'Home', text: 'plumbing in Austin, TX' }],
      extractedPreview: { phones: [], emails: [] },
    });
    completeJson
      .mockResolvedValueOnce({
        businessName: 'Example Plumbing',
        services: ['Plumbing'],
        serviceAreas,
      })
      .mockResolvedValueOnce({
        businessName: 'Example Plumbing',
        services: ['Plumbing'],
        serviceAreas,
      });

    const created = await request(app)
      .post('/api/v1/public/guest-start')
      .send({ websiteUrl: 'https://example.com' })
      .expect(201);

    const token = created.body.sessionToken;
    await waitForGuestScrape(token);

    const GuestStartSession = mongoose.model('GuestStartSession');
    const doc = await GuestStartSession.findOne({ token }).lean();
    expect(doc.suggested).toBeTruthy();
    expect(doc.suggested).not.toBeNull();
    expect(doc.suggested.serviceAreas).toEqual(serviceAreas);

    const fetched = await request(app).get(`/api/v1/public/guest-start/${token}`).expect(200);
    expect(fetched.body.suggested).toBeTruthy();
    expect(fetched.body.suggested.serviceAreas).toEqual(serviceAreas);
  });

  it('retries a failed model pass once before manual fallback', async () => {
    runStaticScrape.mockResolvedValue({
      pages: [{ url: 'https://example.com', text: 'HVAC in Denver' }],
      extractedPreview: {},
    });
    completeJson
      .mockRejectedValueOnce(new LlmClientError('fail careful'))
      .mockRejectedValueOnce(new LlmClientError('fail careful retry'))
      .mockRejectedValueOnce(new LlmClientError('fail second'))
      .mockRejectedValueOnce(new LlmClientError('fail second retry'));

    const created = await request(app)
      .post('/api/v1/public/guest-start')
      .send({ websiteUrl: 'https://example.com' })
      .expect(201);

    const token = created.body.sessionToken;
    await waitForGuestScrape(token);

    expect(completeJson.mock.calls.length).toBe(4);

    const GuestStartSession = mongoose.model('GuestStartSession');
    const doc = await GuestStartSession.findOne({ token }).lean();
    expect(doc.suggested.manualFallback).toBe(true);
    expect(doc.suggested.businessName).toBe('');
  });

  it('merges from one successful pass when the other fails after retry', async () => {
    runStaticScrape.mockResolvedValue({
      pages: [{ url: 'https://example.com', text: 'Acme Roofing in Boulder, CO' }],
      extractedPreview: {},
    });
    completeJson
      .mockResolvedValueOnce({
        businessName: 'Acme Roofing',
        services: ['Roofing'],
        serviceAreas: ['Boulder, CO'],
      })
      .mockRejectedValueOnce(new LlmClientError('second fail'))
      .mockRejectedValueOnce(new LlmClientError('second fail retry'));

    const created = await request(app)
      .post('/api/v1/public/guest-start')
      .send({ websiteUrl: 'https://example.com' })
      .expect(201);

    await waitForGuestScrape(created.body.sessionToken);

    const GuestStartSession = mongoose.model('GuestStartSession');
    const doc = await GuestStartSession.findOne({ token: created.body.sessionToken }).lean();
    expect(doc.suggested.businessName).toBe('Acme Roofing');
    expect(doc.suggested.serviceAreas).toEqual(['Boulder, CO']);
    expect(doc.suggested.manualFallback).toBe(false);
  });

  it('uses manual fallback when the model is off', async () => {
    isLlmEnabled.mockReturnValue(false);
    runStaticScrape.mockResolvedValue({
      pages: [{ url: 'https://example.com', text: 'Nothing useful' }],
      extractedPreview: {},
    });

    const created = await request(app)
      .post('/api/v1/public/guest-start')
      .send({ websiteUrl: 'https://example.com' })
      .expect(201);

    await waitForGuestScrape(created.body.sessionToken);
    expect(completeJson).not.toHaveBeenCalled();

    const GuestStartSession = mongoose.model('GuestStartSession');
    const doc = await GuestStartSession.findOne({ token: created.body.sessionToken }).lean();
    expect(doc.suggested.manualFallback).toBe(true);
    expect(doc.suggested.businessName).toBe('');
  });

  it('stores non-empty suggested on scrape throw with scrapeFailed', async () => {
    runStaticScrape.mockRejectedValue(new Error('network down'));

    const created = await request(app)
      .post('/api/v1/public/guest-start')
      .send({ websiteUrl: 'https://example.com' })
      .expect(201);

    await waitForGuestScrape(created.body.sessionToken);

    const GuestStartSession = mongoose.model('GuestStartSession');
    const doc = await GuestStartSession.findOne({ token: created.body.sessionToken }).lean();
    expect(doc.scrapeStatus).toBe('FAILED');
    expect(doc.suggested).toMatchObject({
      manualFallback: true,
      scrapeFailed: true,
      businessName: '',
    });
  });

  it('leaves deriveScrapeHints available for the official scrape path', () => {
    expect(typeof deriveScrapeHints).toBe('function');
  });
});

describe('claimGuestSessionForUser', () => {
  const GuestStartSession = mongoose.model('GuestStartSession');
  const BusinessContext = mongoose.model('BusinessContext');
  const User = mongoose.model('User');

  it('saves preview cities apart from serviceAreas and marks untouched suggestions ai_guess', async () => {
    const user = await User.create({
      email: 'claim_preview@example.com',
      phone: '+15551234567',
      passwordHash: 'x',
    });
    const businessId = new mongoose.Types.ObjectId();
    await BusinessContext.create({
      businessId,
      userId: user._id,
    });

    const token = 'claim-test-token-preview-cities';
    await GuestStartSession.create({
      token,
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      expiresAt: new Date(Date.now() + 60_000),
      suggested: {
        businessName: 'AI Plumbing Co',
        services: ['Plumbing'],
        serviceAreas: ['Austin, TX', 'Round Rock, TX'],
        howBuyersContact: 'call',
      },
      clientSnapshot: {
        businessName: 'AI Plumbing Co',
        primaryOffer: 'Plumbing',
        serviceArea: 'Austin, TX',
      },
    });

    const result = await claimGuestSessionForUser({
      token,
      userId: user._id,
      businessId,
      termsAccepted: true,
      phone: '+15551234567',
      email: 'claim_preview@example.com',
    });

    expect(result.claimed).toBe(true);

    const ctx = await BusinessContext.findOne({ businessId }).lean();
    expect(ctx.previewCities).toEqual(['Austin, TX', 'Round Rock, TX']);
    expect(ctx.serviceAreas).toEqual(['Austin, TX']);
    expect(ctx.intakeFieldSources.businessName).toBe('ai_guess');
    expect(ctx.intakeFieldSources.services).toBe('ai_guess');
    expect(ctx.howBuyersContact).toBeFalsy();
    expect(ctx.signupCompletedAt).toBeTruthy();
    expect(ctx.termsAcceptedAt).toBeTruthy();
  });

  it('stores a string service area as one preview city', () => {
    const update = buildClaimBusinessUpdate({
      snap: {},
      suggested: { serviceAreas: 'Austin, TX and Round Rock' },
      websiteUrl: 'https://example.com',
    });
    expect(update.previewCities).toEqual(['Austin, TX and Round Rock']);
  });

  it('does not refill a cleared business name from the scrape', () => {
    const update = buildClaimBusinessUpdate({
      snap: { businessName: '' },
      suggested: { businessName: 'AI Plumbing Co' },
      websiteUrl: 'https://example.com',
    });
    expect(update.businessName).toBeUndefined();
  });

  it('buildClaimBusinessUpdate marks edited fields customer', () => {
    const update = buildClaimBusinessUpdate({
      snap: {
        businessName: 'My Real Name',
        primaryOffer: 'Plumbing',
        serviceArea: 'Austin, TX',
      },
      suggested: {
        businessName: 'AI Plumbing Co',
        services: ['Plumbing'],
        serviceAreas: ['Austin, TX'],
      },
      websiteUrl: 'https://example.com',
      termsAccepted: true,
      phone: '+1',
      email: 'a@b.com',
    });
    expect(update.intakeFieldSources.businessName).toBe('customer');
    expect(update.intakeFieldSources.services).toBe('ai_guess');
  });
});