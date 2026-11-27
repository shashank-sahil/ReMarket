import type { ApiResponse, Upload, UploadPurpose } from '../types/api'
import { json, request, segment } from './client'
export function uploadImage(file: File, purpose: UploadPurpose) { const body = new FormData(); body.set('file', file); body.set('purpose', purpose); return request<ApiResponse<Upload>>('/uploads', { method: 'POST', body }) }
export const deleteUpload = (id: string) => request<void>(`/uploads/${segment(id)}`, json('DELETE'))
