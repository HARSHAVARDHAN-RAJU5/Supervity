import { getSession } from 'next-auth/react'

const API_URL   = process.env.NEXT_PUBLIC_API_URL   || 'http://localhost:8001'
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || ''

/**
 * A robust API client that handles authentication and base path resolution.
 */
async function apiClientFetch<T = unknown>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const session = await getSession()

  const headers = new Headers(options.headers || {})
  if (session?.accessToken) {
    headers.set('Authorization', `Bearer ${session.accessToken}`)
  }

  const fullUrl = `${API_URL}${BASE_PATH}${endpoint}`
  const response = await fetch(fullUrl, { ...options, headers })

  if (response.status === 401) {
    console.warn('[API] 401 Unauthorized — check backend AUTH_BYPASS setting')
  }

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({
      detail: response.statusText,
    }))
    throw new Error(errorData.detail || 'An API error occurred.')
  }

  if (response.status === 204) {
    return null as T
  }

  return response.json() as Promise<T>
}

// ── Supervity / AI types ───────────────────────────────────────────────────

export interface HubSpotStats {
  total_contacts:  number
  open_deals:      number
  deals_value:     number
  emails_sent:     number
  reply_rate:      number
  meetings_booked: number
}

export interface WorkbenchException {
  id:              string | number
  type:            string
  severity:        'red' | 'orange' | 'yellow' | 'blue'
  source:          string
  clientId:        string | null
  description:     string
  timestamp:       string
  status:          string
  primaryAction:   string
  secondaryAction: string
  raw:             Record<string, unknown>
}

export interface ChatResponse {
  result:     Record<string, unknown>
  hubspot:    HubSpotStats
  exceptions: WorkbenchException[]
}

export interface ChatRequest {
  target_email: string
  extra?: Record<string, string>
}

// ── API client with convenience methods ───────────────────────────────────

export const apiClient = {
  get: <T = unknown>(endpoint: string, options?: RequestInit): Promise<T> =>
    apiClientFetch<T>(endpoint, { ...options, method: 'GET' }),

  post: <T = unknown>(
    endpoint: string,
    data?: unknown,
    options?: RequestInit
  ): Promise<T> =>
    apiClientFetch<T>(endpoint, {
      ...options,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...options?.headers },
      body: data ? JSON.stringify(data) : undefined,
    }),

  put: <T = unknown>(
    endpoint: string,
    data?: unknown,
    options?: RequestInit
  ): Promise<T> =>
    apiClientFetch<T>(endpoint, {
      ...options,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...options?.headers },
      body: data ? JSON.stringify(data) : undefined,
    }),

  patch: <T = unknown>(
    endpoint: string,
    data?: unknown,
    options?: RequestInit
  ): Promise<T> =>
    apiClientFetch<T>(endpoint, {
      ...options,
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...options?.headers },
      body: data ? JSON.stringify(data) : undefined,
    }),

  delete: <T = unknown>(endpoint: string, options?: RequestInit): Promise<T> =>
    apiClientFetch<T>(endpoint, { ...options, method: 'DELETE' }),

  /**
   * Run the Supervity workflow for a given contact email.
   * Returns HubSpot stats + Workbench exceptions.
   *
   * Usage:
   *   const { hubspot, exceptions } = await apiClient.chat('ceo@acme.com')
   */
  chat: (targetEmail: string, extra?: Record<string, string>): Promise<ChatResponse> =>
    apiClientFetch<ChatResponse>('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_email: targetEmail, extra: extra ?? {} }),
    }),
}

// Default export for backward compatibility (existing DiagnosticsCard usage)
export default apiClientFetch