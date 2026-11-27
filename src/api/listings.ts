import type { ApiResponse, Listing, ListingInput } from '../types/api'
import { json, request, segment } from './client'
export const createListing = (storeId: string, input: ListingInput) => request<ApiResponse<Listing>>(`/stores/${segment(storeId)}/listings`, json('POST', input))
export const updateListing = (id: string, input: Partial<ListingInput>) => request<ApiResponse<Listing>>(`/listings/${segment(id)}`, json('PATCH', input))
export const deleteListing = (id: string) => request<void>(`/listings/${segment(id)}`, json('DELETE'))
