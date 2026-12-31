import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest'
import * as guestStartApi from '../api/guestStart'
import {
  StartFlowPage,
  mapSuggestedToForm,
  normalizeGuestResumeUrl,
  normalizeUrl,
  shouldShowGuestSiteReadWarning,
} from './StartFlowPage'

const RESUME_KEY = 'zuggernaut_guest_start_resume'

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: null,
    register: vi.fn(),
    loading: false,
  }),
}))

vi.mock('../hooks/useOnboardingState', () => ({
  useOnboardingState: () => ({
    setBusinessId: vi.fn(),
  }),
}))

function renderStart(initialEntries: string[] = ['/start']): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/start" element={<StartFlowPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('StartFlowPage helpers', () => {
  it('adds https when the website has no scheme', () => {
    expect(normalizeUrl('www.yourbusiness.com')).toBe('https://www.yourbusiness.com/')
  })

  it('lowercases the host when comparing resume URLs', () => {
    expect(normalizeGuestResumeUrl('https://Example.COM/path', 'https://example.com/path')).toBe(
      true,
    )
  })

  it('does not default how customers reach you from empty suggestions', () => {
    expect(mapSuggestedToForm({ businessName: 'Acme' }).howBuyersContact).toBeUndefined()
  })

  it('keeps only the first city for the confirm form while suggestions may list many', () => {
    const form = mapSuggestedToForm({
      serviceAreas: ['Austin, TX', 'Round Rock, TX'],
    })
    expect(form.serviceArea).toBe('Austin, TX')
  })

  it('maps suggested order value hint onto the confirm form', () => {
    const form = mapSuggestedToForm({ orderValueHint: '350' })
    expect(form.orderValueHint).toBe('350')
  })

  it('shows the could-not-read message when manualFallback is true', () => {
    expect(shouldShowGuestSiteReadWarning({ manualFallback: true })).toBe(true)
  })
})

describe('StartFlowPage', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows Continue on the waiting screen after about 20 seconds', async () => {
    vi.spyOn(guestStartApi, 'createGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-1',
      websiteUrl: 'https://www.yourbusiness.com',
      scrapeStatus: 'RUNNING',
      suggested: null,
      clientSnapshot: null,
      ready: false,
    })
    vi.spyOn(guestStartApi, 'getGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-1',
      websiteUrl: 'https://www.yourbusiness.com',
      scrapeStatus: 'RUNNING',
      suggested: null,
      clientSnapshot: null,
      ready: false,
    })

    vi.useFakeTimers()
    renderStart(['/start?url=https%3A%2F%2Fwww.yourbusiness.com'])

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByRole('heading', { name: 'yourbusiness.com' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })

    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument()
  })

  it('resumes the same session when the URL host differs only by case', async () => {
    localStorage.setItem(
      RESUME_KEY,
      JSON.stringify({
        sessionToken: 'tok-case',
        websiteUrl: 'https://example.com',
        expiresAt: Date.now() + 60_000,
        step: 'campaign',
        businessName: 'Acme',
        primaryOffer: 'Roofing',
        serviceArea: 'Denver, CO',
        howBuyersContact: null,
        orderValueHint: '',
        jobPriceSkipped: true,
      }),
    )

    const getSpy = vi.spyOn(guestStartApi, 'getGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-case',
      websiteUrl: 'https://example.com/',
      scrapeStatus: 'SUCCEEDED',
      suggested: null,
      clientSnapshot: null,
      ready: true,
    })
    const createSpy = vi.spyOn(guestStartApi, 'createGuestStartSession')

    renderStart(['/start?url=https%3A%2F%2FExample.com'])

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /here's what we'd run/i })).toBeInTheDocument()
    })
    expect(getSpy).toHaveBeenCalled()
    expect(createSpy).not.toHaveBeenCalled()
  })

  it('restores the saved step from localStorage in a new visit', async () => {
    localStorage.setItem(
      RESUME_KEY,
      JSON.stringify({
        sessionToken: 'tok-resume',
        websiteUrl: 'https://example.com',
        expiresAt: Date.now() + 60_000,
        step: 'campaign',
        businessName: 'Acme',
        primaryOffer: 'Roofing',
        serviceArea: 'Denver, CO',
        howBuyersContact: null,
        orderValueHint: '',
        jobPriceSkipped: true,
      }),
    )

    vi.spyOn(guestStartApi, 'getGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-resume',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: null,
      clientSnapshot: null,
      ready: true,
    })

    renderStart(['/start'])

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /here's what we'd run/i })).toBeInTheDocument()
    })
    expect(screen.getByText(/Roofing in Denver, CO/)).toBeInTheDocument()
    expect(screen.getByText(/We'll recommend your daily budget after the call/i)).toBeInTheDocument()
  })

  it('shows could-not-read copy with blank fields when the model is off', async () => {
    vi.spyOn(guestStartApi, 'createGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-manual',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: {
        businessName: '',
        services: [],
        serviceAreas: [],
        manualFallback: true,
      },
      clientSnapshot: null,
      ready: true,
    })

    renderStart(['/start?url=https%3A%2F%2Fexample.com'])

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/couldn't read your site/i)
    })
    expect(screen.getByRole('button', { name: 'See your ad plan' })).toBeEnabled()
  })

  it('preselects Phone call when the suggestion includes call only', async () => {
    vi.spyOn(guestStartApi, 'createGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-call',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: {
        businessName: 'Acme',
        services: ['HVAC'],
        serviceAreas: ['Boulder, CO'],
        howBuyersContact: 'call',
      },
      clientSnapshot: null,
      ready: true,
    })

    renderStart(['/start?url=https%3A%2F%2Fexample.com'])

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Phone call' })).toHaveAttribute('aria-pressed', 'true')
    })
  })

  it('does not preselect how customers reach you on the confirm screen', async () => {
    vi.spyOn(guestStartApi, 'createGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-2',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: { businessName: 'Acme', services: ['HVAC'], serviceAreas: ['Boulder, CO'] },
      clientSnapshot: null,
      ready: true,
    })

    renderStart(['/start?url=https%3A%2F%2Fexample.com'])

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /does this look right/i })).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: 'Phone call' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Website form' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('omits an untouched contact choice from the snapshot save payload', async () => {
    const saveSpy = vi.spyOn(guestStartApi, 'saveGuestStartSnapshot').mockResolvedValue({
      sessionToken: 'tok-3',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: null,
      clientSnapshot: {},
      ready: true,
    })
    vi.spyOn(guestStartApi, 'createGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-3',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: { businessName: 'Acme' },
      clientSnapshot: null,
      ready: true,
    })

    const user = userEvent.setup()
    renderStart(['/start?url=https%3A%2F%2Fexample.com'])

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'See your ad plan' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'See your ad plan' }))

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalled()
    })
    const payload = saveSpy.mock.calls[0]?.[1]
    expect(payload?.howBuyersContact).toBeUndefined()
  })

  it('requires terms before Log in on the account step', async () => {
    localStorage.setItem(
      RESUME_KEY,
      JSON.stringify({
        sessionToken: 'tok-account',
        websiteUrl: 'https://example.com',
        expiresAt: Date.now() + 60_000,
        step: 'account',
        businessName: 'Acme',
        primaryOffer: 'Roofing',
        serviceArea: 'Denver, CO',
        howBuyersContact: null,
        orderValueHint: '',
        jobPriceSkipped: true,
      }),
    )
    vi.spyOn(guestStartApi, 'getGuestStartSession').mockResolvedValue({
      sessionToken: 'tok-account',
      websiteUrl: 'https://example.com',
      scrapeStatus: 'SUCCEEDED',
      suggested: null,
      clientSnapshot: null,
      ready: true,
    })

    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/start']}>
        <Routes>
          <Route path="/start" element={<StartFlowPage />} />
          <Route path="/login" element={<div data-testid="login-target">login</div>} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /create your free account/i })).toBeInTheDocument()
    })

    const accountLogin = screen.getByText(/already have an account/i).querySelector('a')
    expect(accountLogin).toBeTruthy()
    await user.click(accountLogin as HTMLAnchorElement)
    expect(await screen.findByRole('alert')).toHaveTextContent(/accept the terms/i)
    expect(screen.queryByTestId('login-target')).not.toBeInTheDocument()

    await user.click(screen.getByLabelText(/i agree to the zuggernaut terms/i))
    await user.click(accountLogin as HTMLAnchorElement)
    expect(await screen.findByTestId('login-target')).toBeInTheDocument()
  })
})