import type { ApiError } from '../types/api'
import { mockRequest } from './mock'

export const API_BASE = `${(import.meta.env.VITE_API_ORIGIN || '').replace(/\/$/, '')}/api/v1`
export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true'
export class ApiRequestError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  requestId?: string
  constructor(status: number, error: Partial<ApiError> = {}) {
    super(error.message || `Request failed (${status})`)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = error.code || 'UNKNOWN_ERROR'
    this.fields = error.fields
    this.requestId = error.requestId
  }
}
export function queryString(params: object = {}): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  const result = query.toString()
  return result ? `?${result}` : ''
}
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (USE_MOCKS) return mockRequest<T>(path, options)
  const headers = new Headers(options.headers)
  if (options.body instanceof FormData) headers.delete('Content-Type')
  else headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include' })
  if (!response.ok) {
    let error: Partial<ApiError> = {}
    try { error = (await response.json()).error ?? {} } catch { /* Non-JSON error response. */ }
    throw new ApiRequestError(response.status, error)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
export function json(method: string, body?: unknown): RequestInit { return { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } }
export const segment = encodeURIComponent
