'use strict';

const mongoose = require('mongoose');
const {
  getCampaignForBusiness,
  enableCampaignForBusiness,
  pauseCampaignForBusiness,
  updateBudgetForBusiness,
  AdsCampaignManagementError,
} = require('../services/capabilities/adsCampaignManagementService');
const {
  enableCampaignSlotForBusiness,
} = require('../services/capabilities/leadCampaignManagementService');

jest.mock('../services/integrations/googleAdsCampaignClient', () => ({
  enableAdsCampaign: jest.fn(),
  pauseAdsCampaign: jest.fn(),
  updateCampaignBudget: jest.fn(),
  getAdsCampaignLiveState: jest.fn(),
  isCampaignBudgetResourceName: jest.fn((value) =>
    /^customers\/\d+\/campaignBudgets\/\d+$/.test(String(value ?? '').trim())
  ),
}));

const {
  enableAdsCampaign,
  pauseAdsCampaign,
  updateCampaignBudget,
  getAdsCampaignLiveState,
} = require('../services/integrations/googleAdsCampaignClient');

describe('adsCampaignManagementService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.ADS_BUDGET_MAX_MICROS;
  });

  async function seedBusinessWithCampaign(metadata = {}) {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const SetupRun = mongoose.model('SetupRun');
    const IntegrationArtifact = mongoose.model('IntegrationArtifact');

    const user = await User.create({ email: `mgmt-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      websiteUrl: 'https://acme.example',
    });
    const run = await SetupRun.create({ businessId: bc.businessId, status: 'SUCCEEDED' });
    const campaignArtifact = await IntegrationArtifact.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_campaign',
      externalId: 'customers/1234567890/campaigns/99',
      metadata: {
        budgetResourceName: 'customers/1234567890/campaignBudgets/42',
        ...metadata,
      },
      idempotencyKey: `mgmt-${run._id}-campaign`,
    });
    await IntegrationArtifact.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_campaign_budget',
      externalId: 'customers/1234567890/campaignBudgets/42',
      idempotencyKey: `mgmt-${run._id}-budget`,
    });

    return { user, bc, run, campaignArtifact };
  }

  it('getCampaignForBusiness returns live campaign state for owner', async () => {
    const { user, bc } = await seedBusinessWithCampaign();
    getAdsCampaignLiveState.mockResolvedValue({
      status: 'PAUSED',
      budgetResourceName: 'customers/1234567890/campaignBudgets/42',
      amountMicros: 10_000_000,
      source: 'google_ads_api_mock',
    });

    const result = await getCampaignForBusiness(user._id.toString(), bc.businessId.toString());

    expect(result.campaignResourceName).toBe('customers/1234567890/campaigns/99');
    expect(result.status).toBe('PAUSED');
    expect(result.amountMicros).toBe(10_000_000);
  });

  it('enableCampaignForBusiness is a no-op when already enabled', async () => {
    const { user, bc } = await seedBusinessWithCampaign();
    getAdsCampaignLiveState.mockResolvedValue({
      status: 'ENABLED',
      budgetResourceName: 'customers/1234567890/campaignBudgets/42',
      amountMicros: 10_000_000,
      source: 'google_ads_api_mock',
    });

    const result = await enableCampaignForBusiness(user._id.toString(), bc.businessId.toString());

    expect(result.outcome).toBe('no_op_already_enabled');
    expect(enableAdsCampaign).not.toHaveBeenCalled();
  });

  it('updateBudgetForBusiness rejects budgets above configured max', async () => {
    process.env.ADS_BUDGET_MAX_MICROS = '20000000';
    const { user, bc } = await seedBusinessWithCampaign();

    await expect(
      updateBudgetForBusiness(user._id.toString(), bc.businessId.toString(), 50_000_000)
    ).rejects.toThrow(AdsCampaignManagementError);

    expect(updateCampaignBudget).not.toHaveBeenCalled();
  });

  it('refuses enable while stop-watch review is waiting on the marketing AI plan build', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const SetupRun = mongoose.model('SetupRun');
    const IntegrationArtifact = mongoose.model('IntegrationArtifact');
    const MarketingAiPlan = mongoose.model('MarketingAiPlan');
    const MarketingAiPlanBuild = mongoose.model('MarketingAiPlanBuild');

    const user = await User.create({ email: `sw-enable-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: user._id,
      confirmedAt: new Date(),
      websiteUrl: 'https://acme.example',
    });
    const run = await SetupRun.create({ businessId: bc.businessId, status: 'SUCCEEDED' });
    const campaignResourceName = 'customers/1234567890/campaigns/99';
    await IntegrationArtifact.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_campaign',
      externalId: campaignResourceName,
      metadata: { budgetResourceName: 'customers/1234567890/campaignBudgets/42' },
      idempotencyKey: `sw-${run._id}-campaign`,
    });
    await IntegrationArtifact.create({
      setupRunId: run._id,
      businessId: bc.businessId,
      provider: 'google_ads',
      artifactType: 'ads_campaign_budget',
      externalId: 'customers/1234567890/campaignBudgets/42',
      idempotencyKey: `sw-${run._id}-budget`,
    });

    const plan = await MarketingAiPlan.create({
      businessId: bc.businessId,
      status: 'built',
      frozenInputKey: `sw-plan-${Date.now()}`,
      frozenInputs: {},
      factVersion: 1,
      recommended: {
        slot: 'recommended',
        action: 'calls',
        offer: 'Plumbing',
        place: 'Austin',
        createdBudgetMicros: 10_000_000,
        targetCostPerJob: 70,
      },
    });
    await MarketingAiPlanBuild.create({
      businessId: bc.businessId,
      planId: plan._id,
      status: 'built',
      slots: {
        recommended: {
          slot: 'recommended',
          status: 'readback_ok',
          campaignResourceName,
          stopWatchReport: {
            recommendation: 'stop_rule',
            pauseStatus: 'confirmed',
          },
        },
      },
    });

    getAdsCampaignLiveState.mockResolvedValue({
      status: 'PAUSED',
      budgetResourceName: 'customers/1234567890/campaignBudgets/42',
      amountMicros: 10_000_000,
      source: 'google_ads_api_mock',
    });

    await expect(
      enableCampaignForBusiness(user._id.toString(), bc.businessId.toString())
    ).rejects.toMatchObject({ code: 'campaign_stop_watch_review_pending' });

    expect(enableAdsCampaign).not.toHaveBeenCalled();
  });

  it('pauseCampaignForBusiness calls provider pause when not already paused', async () => {
    const { user, bc } = await seedBusinessWithCampaign();
    getAdsCampaignLiveState
      .mockResolvedValueOnce({
        status: 'ENABLED',
        budgetResourceName: 'customers/1234567890/campaignBudgets/42',
        amountMicros: 10_000_000,
        source: 'google_ads_api',
      })
      .mockResolvedValueOnce({
        status: 'PAUSED',
        budgetResourceName: 'customers/1234567890/campaignBudgets/42',
        amountMicros: 10_000_000,
        source: 'google_ads_api',
      });
    pauseAdsCampaign.mockResolvedValue({ outcome: 'paused', source: 'google_ads_api' });

    const result = await pauseCampaignForBusiness(user._id.toString(), bc.businessId.toString());

    expect(pauseAdsCampaign).toHaveBeenCalledWith({
      businessId: bc.businessId,
      campaignResourceName: 'customers/1234567890/campaigns/99',
    });
    expect(result.outcome).toBe('paused');
    expect(result.status).toBe('PAUSED');
  });

  it('enableCampaignSlotForBusiness refuses customers who do not own the business', async () => {
    const User = mongoose.model('User');
    const BusinessContext = mongoose.model('BusinessContext');
    const owner = await User.create({ email: `owner-slot-${Date.now()}@test.com` });
    const stranger = await User.create({ email: `stranger-slot-${Date.now()}@test.com` });
    const bc = await BusinessContext.create({
      userId: owner._id,
      factCheckCompletedAt: new Date(),
    });

    await expect(
      enableCampaignSlotForBusiness(
        stranger._id.toString(),
        bc.businessId.toString(),
        'recommended',
      ),
    ).rejects.toMatchObject({ code: 'ADS_CAMPAIGN_FORBIDDEN' });
  });
});
