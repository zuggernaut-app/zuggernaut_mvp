import type { ReactElement } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { RequireAuth } from './RequireAuth'
import { RequirePlatformAdmin } from './RequirePlatformAdmin'
import { HomePage } from '../pages/HomePage'
import { RegisterPage } from '../pages/RegisterPage'
import { StartFlowPage } from '../pages/StartFlowPage'
import { CustomerSignupDetailsPage } from '../pages/CustomerSignupDetailsPage'
import { SignupWebsitePage } from '../pages/SignupWebsitePage'
import { LoginPage } from '../pages/LoginPage'
import { TermsPage } from '../pages/TermsPage'
import { RequestPasswordResetPage } from '../pages/RequestPasswordResetPage'
import { PasswordResetPage } from '../pages/PasswordResetPage'
import { BillingPage } from '../pages/BillingPage'
import { TeamPage } from '../pages/TeamPage'
import { AdminConsolePage } from '../pages/admin/AdminConsolePage'
import { AdminBusinessStrategyPage } from '../pages/admin/AdminBusinessStrategyPage'
import { AdminBusinessWorkspacePage } from '../pages/admin/AdminBusinessWorkspacePage'
import { AdminOperatorBusinessPage } from '../pages/admin/AdminOperatorBusinessPage'
import { BusinessStartPage } from '../pages/BusinessStartPage'
import { OnboardingAccountLinksPage } from '../pages/OnboardingAccountLinksPage'
import { WebsiteUrlPage } from '../pages/WebsiteUrlPage'
import { BusinessReviewPage } from '../pages/BusinessReviewPage'
import { BusinessContextEditPage } from '../pages/BusinessContextEditPage'
import { StartSetupPage } from '../pages/StartSetupPage'
import { BusinessSetupPage } from '../pages/BusinessSetupPage'
import { SetupProgressPage } from '../pages/SetupProgressPage'
import { SetupReportPage } from '../pages/SetupReportPage'
import { AdminIntelligenceTestsPage } from '../pages/admin/AdminIntelligenceTestsPage'
import { AdminIntelligenceTestRunsPage } from '../pages/admin/AdminIntelligenceTestRunsPage'

/**
 * Grounding — customer-facing and admin routes (unlisted admin URLs omitted from product nav):
 * `/admin/intelligence-tests` — start a private intelligence test run (platform admin).
 * `/admin/intelligence-tests/runs` — saved intelligence test runs (platform admin).
 */
export function AppRoutes(): ReactElement {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/start" element={<StartFlowPage />} />
      <Route
        path="/signup/business-details"
        element={
          <RequireAuth>
            <CustomerSignupDetailsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/signup/website"
        element={
          <RequireAuth>
            <SignupWebsitePage />
          </RequireAuth>
        }
      />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/password-reset/request" element={<RequestPasswordResetPage />} />
      <Route path="/password-reset" element={<PasswordResetPage />} />
      <Route
        path="/billing"
        element={
          <RequireAuth>
            <BillingPage />
          </RequireAuth>
        }
      />
      <Route
        path="/team/accept-invite"
        element={
          <RequireAuth>
            <TeamPage />
          </RequireAuth>
        }
      />
      <Route
        path="/team"
        element={
          <RequireAuth>
            <TeamPage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <RequirePlatformAdmin>
              <AdminConsolePage />
            </RequirePlatformAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/businesses/:businessId"
        element={
          <RequireAuth>
            <RequirePlatformAdmin>
              <AdminBusinessWorkspacePage />
            </RequirePlatformAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/businesses/:businessId/operator"
        element={
          <RequireAuth>
            <RequirePlatformAdmin>
              <AdminOperatorBusinessPage />
            </RequirePlatformAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/businesses/:businessId/strategy"
        element={
          <RequireAuth>
            <RequirePlatformAdmin>
              <AdminBusinessStrategyPage />
            </RequirePlatformAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/intelligence-tests/runs"
        element={
          <RequireAuth>
            <RequirePlatformAdmin>
              <AdminIntelligenceTestRunsPage />
            </RequirePlatformAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/intelligence-tests"
        element={
          <RequireAuth>
            <RequirePlatformAdmin>
              <AdminIntelligenceTestsPage />
            </RequirePlatformAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/onboarding/accounts"
        element={
          <RequireAuth>
            <OnboardingAccountLinksPage />
          </RequireAuth>
        }
      />
      <Route
        path="/onboarding/business"
        element={
          <RequireAuth>
            <BusinessStartPage />
          </RequireAuth>
        }
      />
      <Route
        path="/onboarding/thank-you"
        element={
          <RequireAuth>
            <Navigate to="/" replace />
          </RequireAuth>
        }
      />
      <Route
        path="/onboarding/suggestions"
        element={
          <RequireAuth>
            <WebsiteUrlPage />
          </RequireAuth>
        }
      />
      <Route
        path="/onboarding/review"
        element={
          <RequireAuth>
            <BusinessReviewPage />
          </RequireAuth>
        }
      />
      <Route
        path="/onboarding/step-0"
        element={
          <RequireAuth>
            <Navigate to="/onboarding/business" replace />
          </RequireAuth>
        }
      />
      <Route
        path="/business-context/:businessId/edit"
        element={
          <RequireAuth>
            <BusinessContextEditPage />
          </RequireAuth>
        }
      />
      <Route
        path="/business-setup"
        element={
          <RequireAuth>
            <BusinessSetupPage />
          </RequireAuth>
        }
      />
      <Route
        path="/setup"
        element={
          <RequireAuth>
            <StartSetupPage />
          </RequireAuth>
        }
      />
      <Route
        path="/setup/progress/:setupRunId"
        element={
          <RequireAuth>
            <SetupProgressPage />
          </RequireAuth>
        }
      />
      <Route
        path="/setup/report/:setupRunId"
        element={
          <RequireAuth>
            <SetupReportPage />
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
