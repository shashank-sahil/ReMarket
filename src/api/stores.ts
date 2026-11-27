import type { ApiResponse, Store, StoreChallenge, StoreInput, StoreIntent } from '../types/api'
import { json, queryString, request, segment } from './client'
export const checkHandleAvailability = (handle: string, storeId?: string) => request<ApiResponse<{ available: boolean }>>(`/stores/handle-availability${queryString({ handle, storeId })}`)
export const updateStore = (id: string, input: Partial<StoreInput>) => request<ApiResponse<Store>>(`/stores/${segment(id)}`, json('PATCH', input))
export const createStoreChallenge = (intent: StoreIntent) => request<ApiResponse<StoreChallenge>>('/store-actions/challenges', json('POST', intent))
export const verifyStoreChallenge = (id: string, emailCode: string, smsCode: string) => request<ApiResponse<Store> | void>(`/store-actions/challenges/${segment(id)}/verify`, json('POST', { emailCode, smsCode }))
