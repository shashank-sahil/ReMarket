import type { ApiResponse, Me, OtpChallenge } from '../types/api'
import { API_BASE, USE_MOCKS, json, request, segment } from './client'
import { mockGoogleSignIn } from './mock'
export const health = () => request<ApiResponse<{ status: 'ok' }>>('/health')
export function startGoogleSignIn(): void { if (USE_MOCKS) mockGoogleSignIn(false); else window.location.assign(`${API_BASE}/auth/google/start`) }
export const requestPhoneSignIn = (phone: string) => request<ApiResponse<OtpChallenge>>('/auth/phone/challenges', json('POST', { phone }))
export const verifyPhoneSignIn = (id: string, code: string) => request<ApiResponse<Me>>(`/auth/phone/challenges/${segment(id)}/verify`, json('POST', { code }))
export const logout = () => request<void>('/auth/logout', json('POST'))
