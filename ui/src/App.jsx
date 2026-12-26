import { useState, useEffect } from 'react'
import MetricRegistry from './components/MetricRegistry.jsx'
import MetricDetail from './components/MetricDetail.jsx'
import MetricEditor from './components/MetricEditor.jsx'
import MetricWizard from './components/MetricWizard.jsx'
import GovernanceDashboard from './components/GovernanceDashboard.jsx'
import AuditLog from './components/AuditLog.jsx'
import QueryPlayground from './components/QueryPlayground.jsx'
import ApprovalQueue from './components/ApprovalQueue.jsx'
import LoginModal from './components/LoginModal.jsx'
import LineageGraph from './components/LineageGraph.jsx'
import ImpactAnalysis from './components/ImpactAnalysis.jsx'
import CollibraIntegration from './components/CollibraIntegration.jsx'
import DbtIntegration from './components/DbtIntegration.jsx'
import TelemetryDashboard from './components/TelemetryDashboard.jsx'
import { clearAuth, getStoredUser, getToken, hasRole, ROLE_COLOR, ROLE_LABEL } from './api.js'

export default function App() {
  // ── Auth state ───────────────────────────────────────────────────────────
  const [user,          setUser]          = useState(() => getStoredUser())
  const [showLogin,     setShowLogin]     = useState(false)
  const [loginError,    setLoginError]    = useState(null)

  // Show login screen if no stored token on first load
  useEffect(() => {
    if (!getToken()) setShowLogin(true)
  }, [])

  // Listen for token expiry events fired by apiFetch
  useEffect(() => {
    const handler = () => {
      setUser(null)
      setShowLogin(true)
      setLoginError('Your session expired. Please sign in again.')
    }
    window.addEventListener('sl:auth-expired', handler)
    return () => window.removeEventListener('sl:auth-expired', handler)
  }, [])

  const handleLogin = (tokenResp) => {
    setUser({
      username: tokenResp.username,
      name:     tokenResp.name,
      email:    tokenResp.email,
      role:     tokenResp.role,
      avatar:   tokenResp.avatar,
    })
    setShowLogin(false)
    setLoginError(null)
  }

  const handleLogout = () => {
    clearAuth()
    setUser(null)
    setShowLogin(true)
  }

  // ── View state ───────────────────────────────────────────────────────────
  // view: 'registry' | 'detail' | 'new' | 'edit' | 'governance' | 'audit' | 'query' | 'approvals' | 'lineage' | 'impact' | 'integrations' | 'telemetry'
  const [view, setView]         = useState('registry')
  const [selected, setSelected] = useState(null)

  const goRegistry   = () => { setView('registry');   setSelected(null) }
  const goGovernance = () => { setView('governance');  setSelected(null) }
  const goAudit      = () => { setView('audit');       setSelected(null) }
  const goQuery      = () => { setView('query');       setSelected(null) }
  const goApprovals     = () => { setView('approvals');     setSelected(null) }
  const goIntegrations  = () => { setView('integrations'); setSelected(null) }
  const goTelemetry     = () => { setView('telemetry');    setSelected(null) }

  // Approval badge — only poll when user is data_steward or admin
  const [pendingCount, setPendingCount] = useState(0)
  useEffect(() => {
    if (!hasRole(user, 'data_steward', 'admin')) return
    const token = getToken()
    const poll = () => fetch('/api/approval-queue', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then(r => r.ok ? r.json() : [])
      .then(d => setPendingCount(d.length)).catch(() => {})
    poll()
    const id = setInterval(poll, 30000)
    return () => clearInterval(id)
  }, [user])

  // ── Navigation callbacks ─────────────────────────────────────────────────
  const handleCreateForConcept = (conceptUri, conceptLabel) => {
    setSelected({ _prefill_concept: conceptUri, _prefill_concept_label: conceptLabel })
    setView('new')
  }
  const handleEditDraft  = (name) => { setSelected({ name }); setView('detail') }
  const handleViewMetric = (name) => { setSelected({ name }); setView('detail') }
  const handleLineage    = (name) => { setSelected({ name }); setView('lineage') }
  const handleImpact     = (name) => { setSelected({ name }); setView('impact')  }

  // ── Nav button helper ────────────────────────────────────────────────────
  const navBtn = (label, active, onClick) => (
    <button onClick={onClick} style={{
      padding: '6px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
      cursor: 'pointer', border: 'none',
      background: active ? '#fff' : 'transparent',
      color: active ? '#1a1a2e' : 'rgba(255,255,255,0.65)',
    }}>
      {label}
    </button>
  )

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div style={{ minHeight: '100vh', background: '#f5f6fa' }}>

      {/* Login overlay */}
      {showLogin && (
        <LoginModal onLogin={handleLogin} initialError={loginError} />
      )}

      <header style={{
        background: '#1a1a2e', color: '#fff',
        padding: '14px 32px', display: 'flex',
        alignItems: 'center', justifyContent: 'space-between',
        boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
      }}>
        {/* Left: logo + nav */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.5px', cursor: 'pointer' }}
            onClick={goRegistry}
          >
            ⬡ Semantic Layer
          </span>
          <span style={{ opacity: 0.3, margin: '0 12px' }}>|</span>

          {navBtn('Metrics',    view === 'registry',   goRegistry)}
          {navBtn('Governance', view === 'governance', goGovernance)}
          {navBtn('Playground', view === 'query',      goQuery)}

          {/* Approvals — only shown to stewards/admins */}
          {hasRole(user, 'data_steward', 'admin') && (
            <button onClick={goApprovals} style={{
              padding: '6px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
              cursor: 'pointer', border: 'none', position: 'relative',
              background: view === 'approvals' ? '#fff' : 'transparent',
              color: view === 'approvals' ? '#1a1a2e' : 'rgba(255,255,255,0.65)',
            }}>
              Approvals
              {pendingCount > 0 && (
                <span style={{
                  position: 'absolute', top: 2, right: 2,
                  width: 16, height: 16, borderRadius: '50%',
                  background: '#f97316', color: '#fff',
                  fontSize: 9, fontWeight: 800,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>{pendingCount}</span>
              )}
            </button>
          )}

          {navBtn('Audit Log',    view === 'audit',         goAudit)}
          {navBtn('Integrations', view === 'integrations',  goIntegrations)}
          {navBtn('📡 Telemetry', view === 'telemetry',     goTelemetry)}
        </div>

        {/* Right: context + user pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ opacity: 0.6, fontSize: 13 }}>
            {view === 'detail'  && selected?.name}
            {view === 'lineage' && `🔗 Lineage — ${selected?.name}`}
            {view === 'impact'  && `⚠️ Impact — ${selected?.name}`}
            {view === 'new'     && 'New Metric'}
            {view === 'edit'    && `Edit — ${selected?.name}`}
          </span>

          {view === 'registry' && hasRole(user, 'metric_owner', 'data_steward', 'admin') && (
            <button onClick={() => setView('new')} style={{
              padding: '7px 16px', borderRadius: 8,
              background: '#fff', color: '#1a1a2e',
              border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 600,
            }}>
              + New Metric
            </button>
          )}

          {/* User pill */}
          {user && (
            <UserPill user={user} onLogout={handleLogout} />
          )}
        </div>
      </header>

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 24px' }}>
        {view === 'registry' && (
          <MetricRegistry
            onSelect={(name) => { setSelected({ name }); setView('detail') }}
            onLineage={handleLineage}
            user={user}
          />
        )}

        {view === 'governance' && (
          <GovernanceDashboard
            onCreateForConcept={handleCreateForConcept}
            onEditDraft={handleEditDraft}
            onViewMetric={handleViewMetric}
          />
        )}

        {view === 'audit' && (
          <AuditLog onViewMetric={handleViewMetric} />
        )}

        {view === 'query' && (
          <QueryPlayground user={user} />
        )}

        {view === 'approvals' && hasRole(user, 'data_steward', 'admin') && (
          <ApprovalQueue onViewMetric={handleViewMetric} />
        )}

        {view === 'detail' && (
          <MetricDetail
            name={selected?.name}
            onBack={goRegistry}
            onEdit={(metric) => { setSelected(metric); setView('edit') }}
            onGoApprovals={goApprovals}
            onLineage={handleLineage}
            onImpact={handleImpact}
            user={user}
          />
        )}

        {view === 'lineage' && (
          <LineageGraph
            metricName={selected?.name}
            onBack={() => setView('detail')}
          />
        )}

        {view === 'impact' && (
          <ImpactAnalysis
            metricName={selected?.name}
            onBack={() => setView('detail')}
          />
        )}

        {view === 'integrations' && (
          <IntegrationsView user={user} />
        )}

        {view === 'telemetry' && (
          <TelemetryDashboard />
        )}

        {view === 'new' && hasRole(user, 'metric_owner', 'data_steward', 'admin') && (
          <MetricWizard
            onSaved={goRegistry}
            onCancel={goRegistry}
          />
        )}

        {view === 'edit' && hasRole(user, 'metric_owner', 'data_steward', 'admin') && (
          <MetricEditor
            existing={selected}
            onSaved={goRegistry}
            onCancel={() => setView('detail')}
          />
        )}
      </main>
    </div>
  )
}

// ── Integrations tab switcher ─────────────────────────────────────────────────
function IntegrationsView({ user }) {
  const [tab, setTab] = useState('collibra')

  const TAB_BTN = (id, label, icon) => (
    <button
      key={id}
      onClick={() => setTab(id)}
      style={{
        padding: '8px 18px', borderRadius: 8, border: 'none', cursor: 'pointer',
        fontWeight: 700, fontSize: 13,
        background: tab === id ? '#1a1a2e' : '#e5e7eb',
        color:      tab === id ? '#fff'    : '#374151',
      }}
    >
      {icon} {label}
    </button>
  )

  return (
    <div>
      {/* Tab switcher */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 28 }}>
        {TAB_BTN('collibra', 'Collibra',    '🗂️')}
        {TAB_BTN('dbt',      'dbt',         '🔷')}
      </div>

      {tab === 'collibra' && <CollibraIntegration user={user} />}
      {tab === 'dbt'      && <DbtIntegration      user={user} />}
    </div>
  )
}

// ── User pill component ───────────────────────────────────────────────────────
function UserPill({ user, onLogout }) {
  const [open, setOpen] = useState(false)
  const color = ROLE_COLOR[user.role] ?? '#6b7280'

  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '5px 12px 5px 5px', borderRadius: 99, border: 'none',
          background: 'rgba(255,255,255,0.1)', cursor: 'pointer',
          color: '#fff', transition: 'background 0.15s',
        }}
      >
        {/* Avatar circle */}
        <div style={{
          width: 28, height: 28, borderRadius: '50%',
          background: color, color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 10, fontWeight: 800, letterSpacing: '0.03em', flexShrink: 0,
        }}>
          {user.avatar ?? user.username?.slice(0, 2).toUpperCase()}
        </div>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{user.name}</span>
        {/* Role badge */}
        <span style={{
          fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: 20,
          background: `${color}30`, border: `1px solid ${color}60`,
          color: color === '#6b7280' ? '#d1d5db' : '#fff',
          textTransform: 'uppercase', letterSpacing: '0.05em',
        }}>
          {ROLE_LABEL[user.role] ?? user.role}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div style={{
          position: 'absolute', right: 0, top: 'calc(100% + 8px)',
          background: '#fff', borderRadius: 12, padding: 12, width: 220,
          boxShadow: '0 8px 30px rgba(0,0,0,0.2)', zIndex: 500,
          border: '1px solid #e5e7eb',
        }}
          onMouseLeave={() => setOpen(false)}
        >
          {/* Profile */}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12,
                        paddingBottom: 12, borderBottom: '1px solid #f1f5f9' }}>
            <div style={{
              width: 36, height: 36, borderRadius: '50%',
              background: color, color: '#fff',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 12, fontWeight: 800,
            }}>
              {user.avatar ?? user.username?.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#1a1a2e' }}>{user.name}</div>
              <div style={{ fontSize: 11, color: '#9ca3af' }}>{user.email}</div>
            </div>
          </div>

          {/* Permissions */}
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                          color: '#9ca3af', marginBottom: 6 }}>Permissions</div>
            {[
              ['View metrics',      true],
              ['Create / edit',     hasRole(user, 'metric_owner', 'data_steward', 'admin')],
              ['Submit for review', hasRole(user, 'metric_owner', 'data_steward', 'admin')],
              ['Approve / reject',  hasRole(user, 'data_steward', 'admin')],
              ['Query DRAFT',       hasRole(user, 'data_steward', 'admin')],
            ].map(([label, allowed]) => (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 6,
                                        fontSize: 12, color: allowed ? '#374151' : '#d1d5db',
                                        marginBottom: 3 }}>
                <span style={{ color: allowed ? '#16a34a' : '#d1d5db' }}>{allowed ? '✓' : '✕'}</span>
                {label}
              </div>
            ))}
          </div>

          <button onClick={onLogout} style={{
            width: '100%', padding: '8px 0', borderRadius: 7, border: '1px solid #e5e7eb',
            background: '#fff', color: '#374151', cursor: 'pointer',
            fontSize: 12, fontWeight: 600,
          }}>
            Sign Out
          </button>
        </div>
      )}
    </div>
  )
}
