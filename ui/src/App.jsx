import { useState } from 'react'
import MetricRegistry from './components/MetricRegistry.jsx'
import MetricDetail from './components/MetricDetail.jsx'
import MetricEditor from './components/MetricEditor.jsx'

export default function App() {
  // view: 'registry' | 'detail' | 'new' | 'edit'
  const [view, setView]       = useState('registry')
  const [selected, setSelected] = useState(null)   // metric object for detail/edit

  const goRegistry = () => { setView('registry'); setSelected(null) }

  return (
    <div style={{ minHeight: '100vh', background: '#f5f6fa' }}>
      <header style={{
        background: '#1a1a2e',
        color: '#fff',
        padding: '14px 32px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.5px', cursor: 'pointer' }}
            onClick={goRegistry}>
            ⬡ Semantic Layer
          </span>
          <span style={{ opacity: 0.4, margin: '0 8px' }}>|</span>
          <span style={{ opacity: 0.7, fontSize: 14 }}>
            {view === 'registry' && 'Metric Registry'}
            {view === 'detail' && selected?.name}
            {view === 'new' && 'New Metric'}
            {view === 'edit' && `Edit — ${selected?.name}`}
          </span>
        </div>

        {view === 'registry' && (
          <button onClick={() => setView('new')} style={{
            padding: '7px 16px', borderRadius: 8,
            background: '#fff', color: '#1a1a2e',
            border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 600,
          }}>
            + New Metric
          </button>
        )}
      </header>

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 24px' }}>
        {view === 'registry' && (
          <MetricRegistry
            onSelect={(name) => { setSelected({ name }); setView('detail') }}
          />
        )}

        {view === 'detail' && (
          <MetricDetail
            name={selected?.name}
            onBack={goRegistry}
            onEdit={(metric) => { setSelected(metric); setView('edit') }}
          />
        )}

        {view === 'new' && (
          <MetricEditor
            existing={null}
            onSaved={goRegistry}
            onCancel={goRegistry}
          />
        )}

        {view === 'edit' && (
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
