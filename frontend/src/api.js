export const apiBase = (import.meta.env.VITE_API_ORIGIN || 'http://localhost:3001') + '/api/v1';

export async function api(path, method = 'GET', body) {
  const response = await fetch(apiBase + path, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return;
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error?.message ?? 'Request failed.');
    error.code = payload.error?.code;
    error.retryAfter = Number(response.headers.get('Retry-After')) || 0;
    throw error;
  }
  return payload.data;
}
