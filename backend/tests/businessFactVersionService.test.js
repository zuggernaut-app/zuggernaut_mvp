'use strict';

const mongoose = require('mongoose');
const { buildProviderIntentFromMarketingAiPlanSlot } = require('../services/capabilities/adsAutoCampaignService');

describe('businessFactVersionService campaign preview payload', () => {
  it('drops planSlot before persisting campaign preview on the plan step', () => {
    const recommended = {
      offer: 'Salon software',
      createdBudgetMicros: 42_000_000,
      finalUrl: 'https://example.com/',
      keywords: [{ text: 'salon software', maxCpcMicros: 14_000_000 }],
      headlines: [{ text: 'Get a quote' }],
      descriptions: [{ text: 'Trusted software' }],
      negatives: ['jobs'],
    };
    const plan = { _id: new mongoose.Types.ObjectId(), status: 'ready', recommended };
    const built = buildProviderIntentFromMarketingAiPlanSlot(plan, 'recommended', 'MioSalon');
    const { planSlot, ...campaignPreview } = built;
    expect(planSlot).toBe(recommended);
    expect(campaignPreview).not.toHaveProperty('planSlot');
    expect(campaignPreview.campaign.budget.amountMicros).toBe(recommended.createdBudgetMicros);
    expect(campaignPreview.keywords.map((row) => ({ text: row.text, maxCpcMicros: row.maxCpcMicros }))).toEqual(
      recommended.keywords.map((row) => ({ text: row.text, maxCpcMicros: row.maxCpcMicros }))
    );
    expect(campaignPreview.ad.headlines).toEqual(['Get a quote']);
    expect(campaignPreview.ad.descriptions).toEqual(['Trusted software']);
  });
});