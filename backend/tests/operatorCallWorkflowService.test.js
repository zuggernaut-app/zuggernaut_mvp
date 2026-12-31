'use strict';

const mongoose = require('mongoose');

const { resolveOperatorListStatus } = require('../services/capabilities/operatorCallWorkflowService');

describe('resolveOperatorListStatus', () => {
  it('returns signup_not_finished when signup incomplete', () => {
    expect(resolveOperatorListStatus({ signupCompletedAt: null })).toBe('signup_not_finished');
  });

  it('returns signup_complete when signup done and no flags', () => {
    expect(
      resolveOperatorListStatus({
        signupCompletedAt: new Date(),
        operatorCallWorkflow: {},
      }),
    ).toBe('signup_complete');
  });

  it('returns needs_operator_follow_up when flagged', () => {
    expect(
      resolveOperatorListStatus({
        signupCompletedAt: new Date(),
        operatorCallWorkflow: { needsOperatorFollowUp: true },
      }),
    ).toBe('needs_operator_follow_up');
  });
});

describe('getOperatorCallContext guest intake fields', () => {
  const businessIdHex = '507f1f77bcf86cd799439011';
  const userIdHex = '507f1f77bcf86cd799439012';
  let getOperatorCallContext;
  let businessDoc;

  beforeEach(() => {
    jest.resetModules();
    businessDoc = {
      businessId: new mongoose.Types.ObjectId(businessIdHex),
      userId: new mongoose.Types.ObjectId(userIdHex),
      signupCompletedAt: new Date('2026-01-01T00:00:00.000Z'),
      businessName: 'Acme',
      services: ['Plumbing'],
      serviceAreas: ['Austin'],
      previewCities: ['Austin', 'Dallas'],
      intakeFieldSources: { businessName: 'ai_guess', services: 'customer' },
      operatorCallWorkflow: {},
    };

    jest.doMock('mongoose', () => {
      const actual = jest.requireActual('mongoose');
      const findOneBusiness = jest.fn().mockResolvedValue(businessDoc);
      const findOneScrape = jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      });
      return {
        ...actual,
        model: (name) => {
          if (name === 'BusinessContext') {
            return { findOne: findOneBusiness };
          }
          if (name === 'User') {
            return {
              findById: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  lean: jest.fn().mockResolvedValue({ email: 'owner@example.com' }),
                }),
              }),
            };
          }
          if (name === 'ScrapeRun') {
            return {
              findOne: findOneScrape,
              updateOne: jest.fn().mockResolvedValue({}),
            };
          }
          return {};
        },
      };
    });

    ({
      getOperatorCallContext,
    } = require('../services/capabilities/operatorCallWorkflowService'));
  });

  afterEach(() => {
    jest.dontMock('mongoose');
  });

  it('returns previewCities, intakeFieldSources, and signup_complete for finished guest signup', async () => {
    const ctx = await getOperatorCallContext(businessIdHex);
    expect(ctx.previewCities).toEqual(['Austin', 'Dallas']);
    expect(ctx.intakeFieldSources).toEqual({
      businessName: 'ai_guess',
      services: 'customer',
    });
    expect(ctx.operatorListStatus).toBe('signup_complete');
  });

  it('defaults previewCities and intakeFieldSources when absent on the business', async () => {
    businessDoc.previewCities = undefined;
    businessDoc.intakeFieldSources = undefined;
    const ctx = await getOperatorCallContext(businessIdHex);
    expect(ctx.previewCities).toEqual([]);
    expect(ctx.intakeFieldSources).toEqual({});
  });
});
