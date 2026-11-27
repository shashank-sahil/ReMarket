import type { ApiResponse, Entitlements, Me, OtpChallenge, PaginatedResponse, Pagination, Store } from '../types/api'
import { API_BASE, USE_MOCKS, json, queryString, request, segment } from './client'
import { mockGoogleSignIn } from './mock'
export const getMe = () => request<ApiResponse<Me>>('/me')
export const updateProfile = (address: string) => request<ApiResponse<Me>>('/me/profile', json('PATCH', { address }))
export const getEntitlements = () => request<ApiResponse<Entitlements>>('/me/entitlements')
export function startGoogleLink(): void { if (USE_MOCKS) mockGoogleSignIn(true); else window.location.assign(`${API_BASE}/me/google/start`) }
export const requestPhoneChange = (phone: string) => request<ApiResponse<OtpChallenge>>('/me/phone/challenges', json('POST', { phone }))
export const verifyPhoneChange = (id: string, code: string) => request<ApiResponse<Me>>(`/me/phone/challenges/${segment(id)}/verify`, json('POST', { code }))
export const getMyStores = (params: Pagination = {}) => request<PaginatedResponse<Store>>(`/me/stores${queryString(params)}`)
