'use strict';

const mongoose = require('mongoose');
const {
  applyOperatorFactCheck,
  recordSetupCallConfirmation,
  LeadCampaignOperatorError,
} = require('../services/capabilities/leadCampaignOperatorService');
const {
  saveCallBusinessAnswers,
  OperatorCallWorkflowError,
} = require('../services/capabilities/operatorCallWorkflowService');

describe('leadCampaignOperatorService', () => {
  const User = mongoose.model('User');
  const BusinessContext = mongoose.model('BusinessContext');

  async function seedBusiness(overrides = {}) {
    const user = await User.create({ email: `operator-${Date.now()}-${Math.random()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      businessName: 'Acme Co',
      services: ['Plumbing'],
      serviceAreas: ['Austin, TX'],
      whoBuysToday: 'Homeowners',
      orderValueHint: '500',
      howBuyersContact: 'Phone',
      contactMethods: {
        phones: ['+15551234567'],
        emails: ['ops@acme.example'],
      },
      businessCountry: 'US',
      intakeFieldSources: overrides.intakeFieldSources ?? {},
      ...overrides.fields,
    });
    return { user, bc };
  }

  async function operatorReviewFive(bc) {
    await applyOperatorFactCheck(bc.businessId, {
      services: ['Plumbing'],
      whoBuysToday: 'Homeowners',
      serviceAreas: ['Austin, TX'],
      orderValueHint: '500',
      howBuyersContact: 'Phone',
    });
  }

  async function saveBusinessAnswersWithCapacity(bc, extra = {}) {
    return saveCallBusinessAnswers(bc.businessId, {
      businessHours: 'Mon–Fri 9–5',
      orderValueHint: '500',
      weeklyCapacity: 12,
      nextBuyerStep: 'quote',
      ...extra,
    });
  }

  it('rejects setup call before five answers are operator-reviewed', async () => {
    const { bc } = await seedBusiness();
    await expect(
      recordSetupCallConfirmation(bc.businessId, {
        phone: '+1 555 123 4567',
        email: 'ops@acme.example',
        orderValueHint: '500',
      }),
    ).rejects.toBeInstanceOf(LeadCampaignOperatorError);
  });

  it('sets factCheckCompletedAt on operator fact-check save', async () => {
    const { bc } = await seedBusiness();
    const updated = await applyOperatorFactCheck(bc.businessId, {
      businessName: 'Acme Co Updated',
    });
    expect(updated.factCheckCompletedAt).toBeTruthy();
  });

  it('records setup call after five answers are operator-reviewed', async () => {
    const { bc } = await seedBusiness();
    await operatorReviewFive(bc);
    await saveBusinessAnswersWithCapacity(bc);

    const result = await recordSetupCallConfirmation(bc.businessId, {
      orderValueHint: '500',
    });

    expect(result.setupCallConfirmedAt).toBeTruthy();

    const refreshed = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    expect(refreshed.latestFactVersion).toBeGreaterThan(0);
    expect(refreshed.factVersions.some((v) => v.source === 'setup_call_confirmed')).toBe(true);
  });

  it('business-answer saves do not create a fact version', async () => {
    const { bc } = await seedBusiness();
    await saveBusinessAnswersWithCapacity(bc);
    const afterFirst = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    expect(afterFirst.latestFactVersion).toBe(0);
    expect(afterFirst.factVersions).toHaveLength(0);

    await saveCallBusinessAnswers(bc.businessId, {
      businessHours: 'Sat 10–2',
      weeklyCapacity: 20,
      nextBuyerStep: 'visit',
    });
    const afterSecond = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    expect(afterSecond.latestFactVersion).toBe(0);
    expect(afterSecond.factVersions).toHaveLength(0);
  });

  it('confirmation copies capacity, status, next step, and business hours into setup_call_confirmed', async () => {
    const { bc } = await seedBusiness();
    await operatorReviewFive(bc);
    await saveCallBusinessAnswers(bc.businessId, {
      businessHours: '  Tue–Thu 8–4  ',
      orderValueHint: '500',
      weeklyCapacity: 7,
      nextBuyerStep: 'call_back',
    });

    await recordSetupCallConfirmation(bc.businessId, { orderValueHint: '500' });

    const refreshed = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    const version = refreshed.factVersions.find((v) => v.source === 'setup_call_confirmed');
    expect(version).toBeTruthy();
    expect(version.fields.weeklyCapacity).toBe(7);
    expect(version.fields.weeklyCapacityStatus).toBe('known');
    expect(version.fields.nextBuyerStep).toBe('call_back');
    expect(version.fields.businessHours).toBe('  Tue–Thu 8–4  ');
  });

  it('editing business answers after confirmation leaves the setup_call_confirmed snapshot unchanged', async () => {
    const { bc } = await seedBusiness();
    await operatorReviewFive(bc);
    await saveBusinessAnswersWithCapacity(bc);
    await recordSetupCallConfirmation(bc.businessId, { orderValueHint: '500' });

    const beforeEdit = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    const frozen = beforeEdit.factVersions.find((v) => v.source === 'setup_call_confirmed');

    await saveCallBusinessAnswers(bc.businessId, {
      businessHours: 'Changed hours',
      weeklyCapacity: 99,
      nextBuyerStep: 'booking',
    });

    const afterEdit = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    const frozenAfter = afterEdit.factVersions.find((v) => v.source === 'setup_call_confirmed');
    expect(frozenAfter.fields).toEqual(frozen.fields);
    expect(afterEdit.operatorCallWorkflow.call.nextBuyerStep).toBe('booking');
  });

  it('persists not_sure for capacity and next buyer step', async () => {
    const { bc } = await seedBusiness();
    const ctx = await saveCallBusinessAnswers(bc.businessId, {
      businessHours: '',
      weeklyCapacityNotSure: true,
      nextBuyerStep: 'not_sure',
    });
    expect(ctx.weeklyCapacityStatus).toBe('not_sure');
    expect(ctx.weeklyCapacity).toBeNull();
    expect(ctx.nextBuyerStep).toBe('not_sure');

    const reloaded = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    expect(reloaded.operatorCallWorkflow.call.weeklyCapacityStatus).toBe('not_sure');
    expect(reloaded.operatorCallWorkflow.call.nextBuyerStep).toBe('not_sure');
  });

  it.each([
    ['0', 'zero'],
    ['-3', 'negative'],
    ['2.5', 'decimal'],
    ['5-10', 'range'],
    ['many', 'invalid text'],
  ])('rejects invalid weekly capacity (%s)', async (value) => {
    const { bc } = await seedBusiness();
    await expect(
      saveCallBusinessAnswers(bc.businessId, {
        weeklyCapacity: value,
        nextBuyerStep: 'quote',
      }),
    ).rejects.toBeInstanceOf(OperatorCallWorkflowError);
  });

  it('rejects unknown next buyer step', async () => {
    const { bc } = await seedBusiness();
    await expect(
      saveCallBusinessAnswers(bc.businessId, {
        weeklyCapacity: 5,
        nextBuyerStep: 'email_only',
      }),
    ).rejects.toBeInstanceOf(OperatorCallWorkflowError);
  });

  it('rejects confirmation when weekly capacity is blank', async () => {
    const { bc } = await seedBusiness();
    await operatorReviewFive(bc);
    await saveCallBusinessAnswers(bc.businessId, {
      businessHours: '9–5',
      nextBuyerStep: 'quote',
    });

    await expect(recordSetupCallConfirmation(bc.businessId, {})).rejects.toMatchObject({
      code: 'validation_error',
    });
  });

  it('rejects confirmation when next buyer step is blank', async () => {
    const { bc } = await seedBusiness();
    await operatorReviewFive(bc);
    await saveCallBusinessAnswers(bc.businessId, {
      businessHours: '9–5',
      weeklyCapacity: 3,
    });

    await expect(recordSetupCallConfirmation(bc.businessId, {})).rejects.toMatchObject({
      code: 'validation_error',
    });
  });

  it('allows confirmation with not_sure capacity and next step', async () => {
    const { bc } = await seedBusiness();
    await operatorReviewFive(bc);
    await saveCallBusinessAnswers(bc.businessId, {
      businessHours: '',
      weeklyCapacityNotSure: true,
      nextBuyerStep: 'not_sure',
    });

    await recordSetupCallConfirmation(bc.businessId, { orderValueHint: '500' });

    const refreshed = await BusinessContext.findOne({ businessId: bc.businessId }).lean();
    const version = refreshed.factVersions.find((v) => v.source === 'setup_call_confirmed');
    expect(version.fields.weeklyCapacity).toBeNull();
    expect(version.fields.weeklyCapacityStatus).toBe('not_sure');
    expect(version.fields.nextBuyerStep).toBe('not_sure');
    expect(version.fields.businessHours).toBe('');
  });
});