import { type FormEvent, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import { authSignupWebsite } from '../api/auth'
import { ApiError } from '../api/client'
import { ErrorAlert } from '../components/feedback/ErrorAlert'
import { InlineLoading } from '../components/feedback/InlineLoading'
import { PageLayout } from '../components/layout/PageLayout'
import { MAX_URL_LENGTH, validateHttpUrl } from '../utils/validation'

export const GUEST_PREVIEW_NOTICE_KEY = 'zuggernaut_guest_preview_notice'

export function SignupWebsitePage(): ReactElement {
  const navigate = useNavigate()
  const [websiteUrl, setWebsiteUrl] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(GUEST_PREVIEW_NOTICE_KEY)
      if (stored) {
        setNotice(stored)
        sessionStorage.removeItem(GUEST_PREVIEW_NOTICE_KEY)
      }
    } catch {
      /* ignore */
    }
  }, [])

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    const check = validateHttpUrl(websiteUrl)
    if (!check.ok) {
      setError(check.message)
      return
    }
    setBusy(true)
    try {
      await authSignupWebsite({ websiteUrl: check.value })
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not save your website. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageLayout
      title="What is your business website?"
      lead="We use your public site to suggest ads and business details."
    >
      {notice ? (
        <p role="status" className="alert alert-info" style={{ marginBottom: '1rem' }}>
          {notice}
        </p>
      ) : null}
      <ErrorAlert message={error} />
      <form className="form" style={{ maxWidth: '28rem' }} onSubmit={(e) => void onSubmit(e)}>
        <div className="field">
          <label htmlFor="signup-website-url">Website link</label>
          <input
            id="signup-website-url"
            type="text"
            inputMode="url"
            autoComplete="url"
            placeholder="www.yourbusiness.com"
            maxLength={MAX_URL_LENGTH}
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            required
          />
        </div>
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <InlineLoading label="Saving…" /> : 'Continue'}
          </button>
        </div>
      </form>
    </PageLayout>
  )
}