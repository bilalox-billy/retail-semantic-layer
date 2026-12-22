import { useState } from 'react'
import MetricRegistry from './components/MetricRegistry.jsx'
import MetricDetail from './components/MetricDetail.jsx'

export default function App() {
  const [selected, setSelected] = useState(null)   // metric name or null

  return (
    <div style={{ minHeight: '100vh', background: '#f5f6fa' }}>
      <header style={{
        background: '#1a1a2e',
        color: '#fff',
        padding: '14px 32px',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
      }}>
        <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.5px' }}>
          ⬡ Semantic Layer
        </span>
        <span style={{ opacity: 0.4, margin: '0 8px' }}>|</span>
        <span style={{ opacity: 0.7, fontSize: 14 }}>Metric Registry</span>
      </header>

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 24px' }}>
        {selected ? (
          <MetricDetail name={selected} onBack={() => setSelected(null)} />
        ) : (
          <MetricRegistry onSelect={setSelected} />
        )}
      </main>
    </div>
  )
}
