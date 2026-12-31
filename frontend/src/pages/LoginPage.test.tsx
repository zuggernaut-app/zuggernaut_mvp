import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GUEST_START_RESUME_KEY } from './StartFlowPage'
import { LoginPage } from './LoginPage'

const mockLogin = vi.fn()

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    login: mockLogin,
  }),
}))

vi.mock('../hooks/useOnboardingState', () => ({
  useOnboardingState: () => ({
    setBusinessId: vi.fn(),
  }),
}))

function renderLogin(initialEntry = '/login', state?: unknown): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[{ pathname: initialEntry, state }]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<div data-testid="home-target">home</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('LoginPage guest preview attach', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockLogin.mockResolvedValue({
      user: { id: 'user-1', email: 'a@b.com', primaryBusinessId: 'biz-1' },
    })
  })

  it('sends a saved preview token when terms are accepted on the login state', async () => {
    localStorage.setItem(
      GUEST_START_RESUME_KEY,
      JSON.stringify({ sessionToken: 'resume-tok', expiresAt: Date.now() + 60_000 }),
    )

    const user = userEvent.setup()
    renderLogin('/login', { guestSessionToken: 'state-tok', termsAccepted: true })

    await user.type(screen.getByLabelText(/email/i), 'a@b.com')
    await user.type(screen.getByLabelText(/password/i), 'password123')
    await user.click(screen.getByRole('button', { name: /log in/i }))

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith({
        email: 'a@b.com',
        password: 'password123',
        guestSessionToken: 'state-tok',
        termsAccepted: true,
      })
    })
  })

  it('asks for terms before attach when only a saved preview exists', async () => {
    localStorage.setItem(
      GUEST_START_RESUME_KEY,
      JSON.stringify({ sessionToken: 'resume-only', expiresAt: Date.now() + 60_000 }),
    )

    renderLogin('/login')

    expect(screen.getByLabelText(/attach my saved preview/i)).toBeInTheDocument()
    expect(mockLogin).not.toHaveBeenCalled()
  })

  it('logs in without a guest token when no preview is saved', async () => {
    const user = userEvent.setup()
    renderLogin('/login')

    await user.type(screen.getByLabelText(/email/i), 'solo@b.com')
    await user.type(screen.getByLabelText(/password/i), 'password123')
    await user.click(screen.getByRole('button', { name: /log in/i }))

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith({
        email: 'solo@b.com',
        password: 'password123',
      })
    })
  })
})