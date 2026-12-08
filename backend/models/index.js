/**
 * Side-effect import — registers production Mongoose models with the default connection.
 * Dev-only diagnostic models live in `./devDiagnosticModels.js` (loaded by dev-tools).
 * Require this once early in server bootstrap (see `mvp_implementation_plan.md` Phase 1).
 */
require('./User');
require('./BusinessContext');
require('./ScrapeRun');
require('./SetupRun');
require('./BusinessSetupState');
require('./SetupStepExecution');
require('./IntegrationConnection');
require('./IntegrationProvisioningRequest');
require('./ProviderSnapshot');
require('./IntegrationArtifact');
require('./AuditReport');
require('./CampaignPlan');
require('./CampaignPlan').IntelligenceTestRun;
require('./CampaignPlan').IntelligenceTestRunStep;
require('./LeadCampaignSet');
require('./Plan');
require('./Subscription');
require('./Org');
require('./Membership');
require('./InviteToken');
require('./GuestStartSession');

module.exports = {
  User: require('./User'),
  BusinessContext: require('./BusinessContext'),
  ScrapeRun: require('./ScrapeRun'),
  SetupRun: require('./SetupRun'),
  BusinessSetupState: require('./BusinessSetupState'),
  SetupStepExecution: require('./SetupStepExecution'),
  IntegrationConnection: require('./IntegrationConnection'),
  IntegrationProvisioningRequest: require('./IntegrationProvisioningRequest'),
  ProviderSnapshot: require('./ProviderSnapshot'),
  IntegrationArtifact: require('./IntegrationArtifact'),
  AuditReport: require('./AuditReport'),
  CampaignPlan: require('./CampaignPlan'),
  MarketingAiPlan: require('./CampaignPlan').MarketingAiPlan,
  MarketingAiPlanBuild: require('./CampaignPlan').MarketingAiPlanBuild,
  MarketingAiPlanProviderId: require('./CampaignPlan').MarketingAiPlanProviderId,
  IntelligenceTestRun: require('./CampaignPlan').IntelligenceTestRun,
  IntelligenceTestRunStep: require('./CampaignPlan').IntelligenceTestRunStep,
  LeadCampaignSet: require('./LeadCampaignSet'),
  Plan: require('./Plan'),
  Subscription: require('./Subscription'),
  Org: require('./Org'),
  Membership: require('./Membership'),
  InviteToken: require('./InviteToken'),
  GuestStartSession: require('./GuestStartSession'),
};
