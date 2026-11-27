import type { ApiError } from '../types/api'
import { mockRequest } from './mock'

export const API_BASE = `${(import.meta.env.VITE_API_ORIGIN || 'http://localhost:3001').replace(/\/$/, '')}/api/v1`
export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true'
export class ApiRequestError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  requestId?: string
  retryAfter?: number
  constructor(status: number, error: Partial<ApiError> = {}, retryAfter?: number) {
    super(error.message || `Request failed (${status})`)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = error.code || 'UNKNOWN_ERROR'
    this.fields = error.fields
    this.requestId = error.requestId
    this.retryAfter = retryAfter
  }
}
export function queryString(params: object = {}): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  const result = query.toString()
  return result ? `?${result}` : ''
}
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (USE_MOCKS) {
    try { return await mockRequest<T>(path, options) }
    catch (error) { if (error instanceof ApiRequestError && error.status === 401 && error.code === 'AUTH_REQUIRED') window.dispatchEvent(new Event('remarket:auth-required')); throw error }
  }
  const headers = new Headers(options.headers)
  if (options.body instanceof FormData) headers.delete('Content-Type')
  else headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include' })
  if (!response.ok) {
    let error: Partial<ApiError> = {}
    try { error = (await response.json()).error ?? {} } catch { /* Non-JSON error response. */ }
    const retryHeader = response.headers.get('Retry-After')
    const retryAfter = response.status === 429 && retryHeader !== null && /^\d+$/.test(retryHeader) ? Number(retryHeader) : undefined
    const exception = new ApiRequestError(response.status, error, retryAfter)
    if (response.status === 401 && exception.code === 'AUTH_REQUIRED') window.dispatchEvent(new Event('remarket:auth-required'))
    throw exception
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
export function json(method: string, body?: unknown): RequestInit { return { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } }
export const segment = encodeURIComponent


