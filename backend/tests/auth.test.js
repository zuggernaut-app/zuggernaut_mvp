'use strict';

const request = require('supertest');
const { createApp } = require('../app');
const { PASSWORD_MIN_LENGTH } = require('../lib/auth/passwordPolicy');
const {
  TEST_PASSWORD_DEFAULT,
  TEST_PHONE_DEFAULT,
  registerAgent,
  signupRegisterPayload,
} = require('./helpers');

describe('/api/v1/auth', () => {
  const app = createApp();

  it('register rejects short password', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'short_pw@example.com',
        password: 'a'.repeat(PASSWORD_MIN_LENGTH - 1),
        phone: TEST_PHONE_DEFAULT,
        ...signupRegisterPayload(),
      })
      .expect(400);

    expect(res.body.error).toBe('validation_error');
  });

  it('register returns cookie and `/me` echoes user', async () => {
    const { agent } = await registerAgent(app, 'cookie_me@example.com');

    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.id).toMatch(/^[a-f0-9]{24}$/);
    expect(me.body.user.email).toBe('cookie_me@example.com');
    expect(me.body.user.primaryBusinessId).toMatch(/^[a-f0-9]{24}$/);
  });

  it('register creates business draft without marking signup complete', async () => {
    const mongoose = require('mongoose');
    const BusinessContext = mongoose.model('BusinessContext');
    const { primaryBusinessId } = await registerAgent(app, 'signup_ctx@example.com', {
      websiteUrl: 'https://example.com',
    });

    const ctx = await BusinessContext.findOne({ businessId: primaryBusinessId }).lean();
    expect(ctx.websiteUrl).toMatch(/^https:\/\/example\.com\/?$/);
    expect(ctx.signupCompletedAt).toBeFalsy();
    expect(ctx.managedAdsAccountConsentAt).toBeFalsy();
    expect(ctx.termsAcceptedAt).toBeFalsy();
  });

  it('/me includes primaryBusinessId when set', async () => {
    const { agent, primaryBusinessId } = await registerAgent(app, 'primary_biz@example.com');

    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.primaryBusinessId).toBe(primaryBusinessId);
  });

  it('duplicate register returns conflict', async () => {
    const email = 'dup_auth@example.com';
    await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: TEST_PASSWORD_DEFAULT, phone: TEST_PHONE_DEFAULT, ...signupRegisterPayload() })
      .expect(201);

    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: TEST_PASSWORD_DEFAULT, phone: TEST_PHONE_DEFAULT, ...signupRegisterPayload() })
      .expect(409);

    expect(res.body.error).toBe('conflict');
  });

  it('login still succeeds after failed attempts for the same email', async () => {
    const email = 'login_retry@example.com';
    await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: TEST_PASSWORD_DEFAULT, phone: TEST_PHONE_DEFAULT, ...signupRegisterPayload() })
      .expect(201);

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'WrongPassword!' })
      .expect(401);

    const ok = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: TEST_PASSWORD_DEFAULT })
      .expect(200);

    expect(ok.body.user.email).toBe(email);
  });

  it('login rejects bad password without leaking details', async () => {
    const email = 'login_bad_pw@example.com';
    await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: TEST_PASSWORD_DEFAULT, phone: TEST_PHONE_DEFAULT, ...signupRegisterPayload() })
      .expect(201);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'WrongPassword!' })
      .expect(401);

    expect(res.body.message).toBe('Invalid email or password');

    const res2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nope-unknown@example.com', password: 'WrongPassword!' })
      .expect(401);

    expect(res2.body.message).toBe('Invalid email or password');
  });

  it('/me without session returns 401', async () => {
    await request(app).get('/api/v1/auth/me').expect(401);
  });

  it('logout clears session', async () => {
    const { agent } = await registerAgent(app, 'logout@example.com');
    await agent.get('/api/v1/auth/me').expect(200);

    await agent.post('/api/v1/auth/logout').expect(200);
    await agent.get('/api/v1/auth/me').expect(401);
  });

  it('protected onboarding requires auth cookie', async () => {
    await request(app).post('/api/v1/onboarding/business').expect(401);

    const { agent } = await registerAgent(app, 'onboard_prot@example.com');
    await agent.post('/api/v1/onboarding/business').expect(200);
  });

  it('sets SameSite=Lax on session cookie in development', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSameSite = process.env.COOKIE_SAMESITE;
    process.env.NODE_ENV = 'development';
    delete process.env.COOKIE_SAMESITE;

    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'samesite_dev@example.com',
        password: TEST_PASSWORD_DEFAULT,
        phone: TEST_PHONE_DEFAULT,
        ...signupRegisterPayload(),
      })
      .expect(201);

    const setCookie = res.headers['set-cookie'];
    expect(Array.isArray(setCookie)).toBe(true);
    const accessCookie = setCookie.find((c) => c.startsWith('zugg_access='));
    expect(accessCookie).toMatch(/SameSite=Lax/i);

    process.env.NODE_ENV = prevNodeEnv;
    if (prevSameSite === undefined) delete process.env.COOKIE_SAMESITE;
    else process.env.COOKIE_SAMESITE = prevSameSite;
  });

  it('sets SameSite=None; Secure on session cookie in split-hosting production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevOrigin = process.env.FRONTEND_ORIGIN;
    const prevSameSite = process.env.COOKIE_SAMESITE;
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_ORIGIN = 'https://zuggernaut-mvp.web.app';
    delete process.env.COOKIE_SAMESITE;

    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'samesite_prod@example.com',
        password: TEST_PASSWORD_DEFAULT,
        phone: TEST_PHONE_DEFAULT,
        ...signupRegisterPayload(),
      })
      .expect(201);

    const setCookie = res.headers['set-cookie'];
    const accessCookie = setCookie.find((c) => c.startsWith('zugg_access='));
    expect(accessCookie).toMatch(/SameSite=None/i);
    expect(accessCookie).toMatch(/;\s*Secure/i);

    process.env.NODE_ENV = prevNodeEnv;
    process.env.FRONTEND_ORIGIN = prevOrigin;
    if (prevSameSite === undefined) delete process.env.COOKIE_SAMESITE;
    else process.env.COOKIE_SAMESITE = prevSameSite;
  });

  it('rejects authenticated mutating requests without CSRF token', async () => {
    const { agent } = await registerAgent(app, 'csrf_block@example.com');
    expect(agent._accessCookie).toBeTruthy();

    await request(app)
      .post('/api/v1/onboarding/business')
      .set('Cookie', `zugg_access=${agent._accessCookie}`)
      .expect(403);
  });

  it('guest register with claim sets signupCompletedAt', async () => {
    const mongoose = require('mongoose');
    const GuestStartSession = mongoose.model('GuestStartSession');
    const BusinessContext = mongoose.model('BusinessContext');
    const token = 'auth-guest-claim-token';
    await GuestStartSession.create({
      token,
      websiteUrl: 'https://guest-claim.example.com',
      scrapeStatus: 'SUCCEEDED',
      expiresAt: new Date(Date.now() + 60_000),
      suggested: { services: ['Plumbing'], serviceAreas: ['Austin, TX'] },
      clientSnapshot: { primaryOffer: 'Plumbing', serviceArea: 'Austin, TX' },
    });

    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'guest_claim_reg@example.com',
        password: TEST_PASSWORD_DEFAULT,
        phone: TEST_PHONE_DEFAULT,
        guestSessionToken: token,
        termsAccepted: true,
        websiteUrl: 'https://guest-claim.example.com',
      })
      .expect(201);

    expect(res.body.guestHandoff).toEqual({ status: 'claimed' });

    const ctx = await BusinessContext.findOne({
      businessId: res.body.user.primaryBusinessId,
    }).lean();
    expect(ctx.signupCompletedAt).toBeTruthy();
    expect(ctx.previewCities).toEqual(['Austin, TX']);
  });

  it('login attaches guest preview when business has no name or signup', async () => {
    const mongoose = require('mongoose');
    const GuestStartSession = mongoose.model('GuestStartSession');
    const BusinessContext = mongoose.model('BusinessContext');
    const email = 'login_attach@example.com';

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: TEST_PASSWORD_DEFAULT,
        phone: TEST_PHONE_DEFAULT,
        ...signupRegisterPayload(),
      })
      .expect(201);

    const token = 'login-attach-guest-token';
    await GuestStartSession.create({
      token,
      websiteUrl: 'https://login-attach.example.com',
      scrapeStatus: 'SUCCEEDED',
      expiresAt: new Date(Date.now() + 60_000),
      suggested: { businessName: 'Attach Co', services: ['HVAC'], serviceAreas: ['Dallas, TX'] },
      clientSnapshot: { businessName: 'Attach Co', primaryOffer: 'HVAC', serviceArea: 'Dallas, TX' },
    });

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email,
        password: TEST_PASSWORD_DEFAULT,
        guestSessionToken: token,
        termsAccepted: true,
      })
      .expect(200);

    expect(loginRes.body.guestHandoff).toEqual({ status: 'attached' });

    const ctx = await BusinessContext.findOne({
      businessId: reg.body.user.primaryBusinessId,
    }).lean();
    expect(ctx.businessName).toBe('Attach Co');
    expect(ctx.signupCompletedAt).toBeTruthy();
  });

  it('register still creates an account when the guest preview session is missing', async () => {
    const email = 'preview_expired_register@example.com';
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: TEST_PASSWORD_DEFAULT,
        phone: TEST_PHONE_DEFAULT,
        websiteUrl: 'https://expired-preview.example.com',
        guestSessionToken: 'missing-guest-token',
        termsAccepted: true,
      })
      .expect(201);

    expect(res.body.guestHandoff).toEqual({ status: 'preview_expired' });
    expect(res.body.user.primaryBusinessId).toMatch(/^[a-f0-9]{24}$/);
  });

  it('GET /auth/csrf issues CSRF cookie and token', async () => {
    const res = await request(app).get('/api/v1/auth/csrf').expect(200);
    expect(typeof res.body.csrfToken).toBe('string');
    expect(res.body.csrfToken.length).toBeGreaterThan(10);

    const setCookie = res.headers['set-cookie'];
    const csrfCookie = setCookie.find((c) => c.startsWith('zugg_csrf='));
    expect(csrfCookie).toBeDefined();
    expect(csrfCookie).toMatch(/SameSite=Lax/i);
  });
});

describe('completeCustomerSignupDetails', () => {
  it('does not start the official signup scrape', async () => {
    const mongoose = require('mongoose');
    const { completeCustomerSignupDetails } = require('../services/onboarding/customerSignupDetailsService');
    const scrapeSvc = require('../services/capabilities/leadCampaignScrapeService');
    const staticScraper = require('../services/scraper/staticScraper');
    const spy = jest.spyOn(scrapeSvc, 'startSignupScrape').mockResolvedValue(undefined);
    jest.spyOn(staticScraper, 'runStaticScrape').mockResolvedValue({
      pages: [{ url: 'https://example.com', status: 200, text: 'hello' }],
      blockReasons: [],
    });

    const BusinessContext = mongoose.model('BusinessContext');
    const User = mongoose.model('User');
    const user = await User.create({
      email: `details_noscrape_${Date.now()}@example.com`,
      phone: TEST_PHONE_DEFAULT,
      passwordHash: 'x',
    });
    const doc = await BusinessContext.create({
      userId: user._id,
      websiteUrl: 'https://example.com',
    });

    const result = await completeCustomerSignupDetails(doc, user._id, {
      businessName: 'Acme Co',
      websiteUrl: 'https://example.com',
      termsAccepted: true,
    });

    expect(result.ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
