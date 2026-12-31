import type { UserDto } from '../types/api'
import { apiRequest } from './client'

export type GuestHandoffStatus =
  | 'claimed'
  | 'attached'
  | 'preview_expired'
  | 'preview_not_used'

export interface GuestHandoffDto {
  status: GuestHandoffStatus
}

export interface LoginBody {
  email: string
  password: string
  guestSessionToken?: string
  termsAccepted?: boolean
}

export interface RegisterBody extends LoginBody {
  phone: string
  websiteUrl?: string
  termsAccepted?: boolean
}

export type AuthSessionResponse = { user: UserDto; guestHandoff?: GuestHandoffDto }

export async function authRegister(body: RegisterBody): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/auth/register', {
    method: 'POST',
    body,
    skipAuth: true,
  })
}

export async function authLogin(body: LoginBody): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/auth/login', {
    method: 'POST',
    body,
    skipAuth: true,
  })
}

export async function authLogout(): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/auth/logout', {
    method: 'POST',
    body: {},
    skipAuth: true,
  })
}

export async function authMe(): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/auth/me')
}

export async function authSignupWebsite(body: { websiteUrl: string }): Promise<{ ok: boolean; websiteUrl: string }> {
  return apiRequest<{ ok: boolean; websiteUrl: string }>('/auth/signup-website', {
    method: 'POST',
    body,
  })
}

export type PasswordResetMessageResponse = { ok: boolean; message: string }

export async function authPasswordResetRequest(body: { email: string }): Promise<PasswordResetMessageResponse> {
  return apiRequest<PasswordResetMessageResponse>('/auth/password-reset/request', {
    method: 'POST',
    body,
    skipAuth: true,
  })
}

export async function authPasswordResetConfirm(body: {
  email: string
  token: string
  password: string
}): Promise<PasswordResetMessageResponse> {
  return apiRequest<PasswordResetMessageResponse>('/auth/password-reset/confirm', {
    method: 'POST',
    body,
    skipAuth: true,
  })
}
