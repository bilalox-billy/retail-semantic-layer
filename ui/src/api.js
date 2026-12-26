/**
 * Authenticated fetch wrapper (TICKET-015).
 *
 * Usage:
 *   import { apiFetch } from '../api.js'
 *   const data = await apiFetch('/api/metrics', { method: 'GET' })
 *
 * - Reads the JWT from localStorage automatically.
 * - On 401 it clears the stored token and dispatches a custom
 *   "sl:auth-expired" event so App.jsx can show the login modal.
 * - On 403 it throws with a human-readable message about the role required.
 */

const TOKEN_KEY = 'sl_jwt_token'
const USER_KEY  = 'sl_user'

// ── Token storage ─────────────────────────────────────────────────────────────

export function saveAuth(tokenResponse) {
  localStorage.setItem(TOKEN_KEY, tokenResponse.access_token)
  localStorage.setItem(USER_KEY,  JSON.stringify({
    username: tokenResponse.username,
    name:     tokenResponse.name,
    email:    tokenResponse.email,
    role:     tokenResponse.role,
    avatar:   tokenResponse.avatar,
  }))
}

export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null')
  } catch {
    return null
  }
}

// ── Core fetch wrapper ────────────────────────────────────────────────────────

export async function apiFetch(url, options = {}) {
  const token = getToken()
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }

  const resp = await fetch(url, { ...options, headers })

  if (resp.status === 401) {
    clearAuth()
    window.dispatchEvent(new CustomEvent('sl:auth-expired'))
    throw new Error('Session expired — please log in again.')
  }

  if (resp.status === 403) {
    const body = await resp.json().catch(() => ({}))
    throw new Error(body.detail ?? 'You do not have permission to perform this action.')
  }

  return resp
}

// ── Role helpers ─────────────────────────────────────────────────────────────

const ROLE_RANK = {
  analyst:      1,
  metric_owner: 2,
  data_steward: 3,
  admin:        4,
}

export function hasRole(user, ...requiredRoles) {
  if (!user) return false
  const userRank = ROLE_RANK[user.role] ?? 0
  const minRank  = Math.min(...requiredRoles.map(r => ROLE_RANK[r] ?? 999))
  return userRank >= minRank
}

export const ROLE_COLOR = {
  analyst:      '#6b7280',
  metric_owner: '#1d4ed8',
  data_steward: '#7c3aed',
  admin:        '#dc2626',
}

export const ROLE_LABEL = {
  analyst:      'Analyst',
  metric_owner: 'Metric Owner',
  data_steward: 'Data Steward',
  admin:        'Admin',
}
