import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import { MarketingShell } from '../components/layout/MarketingShell'

export function TermsPage(): ReactElement {
  return (
    <MarketingShell>
      <h1>Terms and conditions</h1>
      <p className="lead">
        These are the terms you accept when you create a Zuggernaut account or save your ad plan.
      </p>
      <div style={{ maxWidth: '40rem' }}>
        <p>
          Zuggernaut helps you plan and run Google Ads for your business. You are responsible for
          accurate business information, your website, and how you use the service.
        </p>
        <p>
          Campaigns stay paused until you choose to start them. You control spend when you confirm
          budgets and launch. Google Ads policies and billing still apply to live campaigns.
        </p>
        <p>
          We may contact you by phone or email about onboarding and your account. Do not share your
          password; you are responsible for activity on your account.
        </p>
        <p style={{ color: 'var(--color-muted)', fontSize: '0.95rem' }}>
          This summary is provided for signup clarity. Your use of Zuggernaut is subject to these
          terms as referenced on the account creation step.
        </p>
        <p>
          <Link to="/start">Back to create account</Link>
        </p>
      </div>
    </MarketingShell>
  )
}