import type { ApiResponse, Listing, ListingFilters, PaginatedResponse, Pagination, Store, StoreFilters } from '../types/api'
import { queryString, request, segment } from './client'
export const getCategories = () => request<ApiResponse<string[]>>('/stores/categories')
export const getStores = (params: StoreFilters = {}) => request<PaginatedResponse<Store>>(`/stores${queryString(params)}`)
export const getStore = (id: string) => request<ApiResponse<Store>>(`/stores/${segment(id)}`)
export const getStoreByHandle = (handle: string) => request<ApiResponse<Store>>(`/stores/by-handle/${segment(handle)}`)
export const getStoreListings = (id: string, params: Pagination = {}) => request<PaginatedResponse<Listing>>(`/stores/${segment(id)}/listings${queryString(params)}`)
export const getListings = (params: ListingFilters = {}) => request<PaginatedResponse<Listing>>(`/listings${queryString(params)}`)
export const getListing = (id: string) => request<ApiResponse<Listing>>(`/listings/${segment(id)}`)
