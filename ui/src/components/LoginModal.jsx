import { useEffect, useState } from 'react'
import { apiFetch, saveAuth, ROLE_COLOR, ROLE_LABEL } from '../api.js'

const ROLE_ICON = {
  analyst:      '🔍',
  metric_owner: '✏️',
  data_steward: '🛡️',
  admin:        '⚙️',
}

// Quick-login card for each demo user
function DemoCard({ user, onSelect, selected }) {
  const color  = ROLE_COLOR[user.role] ?? '#6b7280'
  const active = selected === user.username
  return (
    <button
      onClick={() => onSelect(user)}
      style={{
        display: 'flex', flexDirection: 'column', gap: 4,
        padding: '12px 14px', borderRadius: 10, cursor: 'pointer',
        border: active ? `2px solid ${color}` : '2px solid #e5e7eb',
        background: active ? `${color}12` : '#fff',
        transition: 'all 0.15s', textAlign: 'left', width: '100%',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {/* Avatar */}
        <div style={{
          width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
          background: color, color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 11, fontWeight: 800, letterSpacing: '0.03em',
        }}>
          {user.avatar}
        </div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1a1a2e' }}>{user.name}</div>
          <div style={{ fontSize: 11, color: '#9ca3af' }}>{user.username} / {user.username}123</div>
        </div>
        {/* Role badge */}
        <span style={{
          marginLeft: 'auto', fontSize: 10, fontWeight: 700, padding: '2px 8px',
          borderRadius: 20, background: `${color}20`, color,
          border: `1px solid ${color}40`,
        }}>
          {ROLE_ICON[user.role]} {ROLE_LABEL[user.role]}
        </span>
      </div>
      <div style={{ fontSize: 11, color: '#6b7280', marginLeft: 40 }}>{user.description}</div>
    </button>
  )
}

export default function LoginModal({ onLogin, initialError }) {
  const [demoUsers,   setDemoUsers]   = useState([])
  const [username,    setUsername]    = useState('')
  const [password,    setPassword]    = useState('')
  const [error,       setError]       = useState(initialError ?? null)
  const [loading,     setLoading]     = useState(false)
  const [selected,    setSelected]    = useState(null)
  const [tab,         setTab]         = useState('demo') // 'demo' | 'manual'

  useEffect(() => {
    fetch('/api/auth/demo-users').then(r => r.json()).then(setDemoUsers).catch(() => {})
  }, [])

  const handleDemoSelect = (user) => {
    setSelected(user.username)
    setUsername(user.username)
    setPassword(`${user.username}123`)
    setError(null)
  }

  const handleSubmit = async (e) => {
    e?.preventDefault()
    if (!username.trim() || !password.trim()) {
      setError('Username and password are required.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const resp = await apiFetch('/api/auth/token', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      })
      const data = await resp.json()
      if (!resp.ok) { setError(data.detail ?? 'Login failed'); setLoading(false); return }
      saveAuth(data)
      onLogin(data)
    } catch (err) {
      setError(String(err))
      setLoading(false)
    }
  }

  // Auto-submit when a demo card is clicked
  useEffect(() => {
    if (selected && username && password) handleSubmit()
  }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{
      position: 'fixed', inset: 0,
      background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 60%, #0f3460 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 2000, fontFamily: 'system-ui, sans-serif',
    }}>
      <div style={{
        background: '#fff', borderRadius: 18,
        boxShadow: '0 32px 80px rgba(0,0,0,0.5)',
        width: 520, maxHeight: '90vh', overflowY: 'auto',
        padding: '32px 32px 28px',
      }}>
        {/* Logo / title */}
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>⚡</div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#1a1a2e' }}>
            Retail Semantic Layer
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: '#9ca3af' }}>
            Sign in to access the metric portal
          </p>
        </div>

        {/* Tab switcher */}
        <div style={{ display: 'flex', borderRadius: 8, background: '#f3f4f6',
                      padding: 3, marginBottom: 20, gap: 2 }}>
          {[['demo', '⚡ Quick Sign-In'], ['manual', '🔑 Manual']].map(([t, label]) => (
            <button key={t} onClick={() => setTab(t)} style={{
              flex: 1, padding: '7px 0', borderRadius: 6, border: 'none', cursor: 'pointer',
              fontSize: 13, fontWeight: 600,
              background: tab === t ? '#fff' : 'transparent',
              color: tab === t ? '#1a1a2e' : '#6b7280',
              boxShadow: tab === t ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
              transition: 'all 0.15s',
            }}>
              {label}
            </button>
          ))}
        </div>

        {/* Demo cards */}
        {tab === 'demo' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p style={{ fontSize: 12, color: '#9ca3af', margin: '0 0 8px' }}>
              Click a user to log in instantly — passwords follow the pattern <code>username123</code>
            </p>
            {demoUsers.map(u => (
              <DemoCard key={u.username} user={u} selected={selected} onSelect={handleDemoSelect} />
            ))}
          </div>
        )}

        {/* Manual form */}
        {tab === 'manual' && (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700,
                              textTransform: 'uppercase', color: '#6b7280', marginBottom: 5 }}>
                Username
              </label>
              <input value={username} onChange={e => setUsername(e.target.value)}
                autoFocus
                style={{ width: '100%', padding: '10px 14px', borderRadius: 8,
                         border: '1px solid #d1d5db', fontSize: 14, outline: 'none',
                         boxSizing: 'border-box' }}
                placeholder="alice" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700,
                              textTransform: 'uppercase', color: '#6b7280', marginBottom: 5 }}>
                Password
              </label>
              <input value={password} onChange={e => setPassword(e.target.value)}
                type="password"
                style={{ width: '100%', padding: '10px 14px', borderRadius: 8,
                         border: '1px solid #d1d5db', fontSize: 14, outline: 'none',
                         boxSizing: 'border-box' }}
                placeholder="••••••••" />
            </div>
            <button type="submit" disabled={loading} style={{
              padding: '11px 0', borderRadius: 8, border: 'none',
              background: loading ? '#9ca3af' : 'linear-gradient(135deg, #1a1a2e, #0f3460)',
              color: '#fff', cursor: loading ? 'wait' : 'pointer',
              fontSize: 14, fontWeight: 700, marginTop: 4,
            }}>
              {loading ? 'Signing in…' : 'Sign In →'}
            </button>
          </form>
        )}

        {error && (
          <div style={{
            marginTop: 14, padding: '10px 14px', borderRadius: 8,
            background: '#fef2f2', border: '1px solid #fca5a5', color: '#dc2626', fontSize: 13,
          }}>
            ⚠ {error}
          </div>
        )}

        {loading && !error && (
          <div style={{ marginTop: 14, textAlign: 'center', fontSize: 13, color: '#9ca3af' }}>
            Signing in…
          </div>
        )}

        {/* Role reference */}
        <div style={{ marginTop: 24, padding: '14px 16px', borderRadius: 10,
                      background: '#f8fafc', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                        color: '#9ca3af', marginBottom: 8, letterSpacing: '0.07em' }}>
            Role Permissions
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            {Object.entries(ROLE_LABEL).map(([role, label]) => (
              <div key={role} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{
                  width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                  background: ROLE_COLOR[role],
                }} />
                <span style={{ fontSize: 11, color: '#374151', fontWeight: 600 }}>
                  {ROLE_ICON[role]} {label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
