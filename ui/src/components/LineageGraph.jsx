/**
 * TICKET-016 · Metric Lineage Graph
 *
 * Renders a 5-layer DAG (left → right):
 *   Concept → Metric → Measure(s) → Columns → Table
 *
 * No external graph library — pure SVG + positioned divs.
 */
import { useEffect, useRef, useState } from 'react'

// ── Visual config ─────────────────────────────────────────────────────────────
const LAYER_COLORS = {
  concept: { bg: '#f5f3ff', border: '#7c3aed', text: '#5b21b6', icon: '🏷',  badge: '#7c3aed' },
  metric:  { bg: '#eff6ff', border: '#1d4ed8', text: '#1e3a8a', icon: '📊',  badge: '#1d4ed8' },
  measure: { bg: '#f0fdfa', border: '#0891b2', text: '#164e63', icon: '⚙️',  badge: '#0891b2' },
  column:  { bg: '#f0fdf4', border: '#16a34a', text: '#14532d', icon: '📋',  badge: '#16a34a' },
  table:   { bg: '#fff7ed', border: '#ea580c', text: '#7c2d12', icon: '🗄',  badge: '#ea580c' },
}

const ROLE_STRIPE = {
  numerator:   { bg: '#fefce8', border: '#ca8a04', label: 'Numerator ÷' },
  denominator: { bg: '#fef2f2', border: '#dc2626', label: 'Denominator' },
}

const NODE_W = 180
const NODE_H = 72
const NODE_GAP_Y = 16
const LAYER_GAP_X = 100
const PADDING = 24

// ── Layout engine ─────────────────────────────────────────────────────────────
function buildLayout(nodes, edges) {
  // Group nodes by layer
  const layers = {}
  nodes.forEach(n => {
    if (!layers[n.layer]) layers[n.layer] = []
    layers[n.layer].push(n)
  })

  // Sort layers
  const layerKeys = Object.keys(layers).map(Number).sort()

  // Calculate positions
  const positions = {}
  layerKeys.forEach(layer => {
    const nodesInLayer = layers[layer]
    const x = PADDING + layer * (NODE_W + LAYER_GAP_X)
    const totalH = nodesInLayer.length * NODE_H + (nodesInLayer.length - 1) * NODE_GAP_Y
    nodesInLayer.forEach((node, i) => {
      const y = PADDING + i * (NODE_H + NODE_GAP_Y)
      positions[node.id] = { x, y, cx: x + NODE_W / 2, cy: y + NODE_H / 2 }
    })
    // Store total height for this layer
    positions[`__layer_${layer}_h`] = totalH
  })

  // Canvas size
  const maxLayer = Math.max(...layerKeys)
  const width  = PADDING * 2 + (maxLayer + 1) * NODE_W + maxLayer * LAYER_GAP_X
  const maxH   = Math.max(...layerKeys.map(l => {
    const count = (layers[l] || []).length
    return PADDING * 2 + count * NODE_H + (count - 1) * NODE_GAP_Y
  }))

  // Center each layer vertically relative to the tallest
  layerKeys.forEach(layer => {
    const nodesInLayer = layers[layer]
    const layerH = nodesInLayer.length * NODE_H + (nodesInLayer.length - 1) * NODE_GAP_Y
    const offsetY = (maxH - layerH) / 2
    const x = PADDING + layer * (NODE_W + LAYER_GAP_X)
    nodesInLayer.forEach((node, i) => {
      const y = PADDING + offsetY + i * (NODE_H + NODE_GAP_Y)
      positions[node.id] = { x, y, cx: x + NODE_W / 2, cy: y + NODE_H / 2 }
    })
  })

  return { positions, width, height: maxH + PADDING * 2 }
}

// ── Edge path (cubic bezier) ─────────────────────────────────────────────────
function EdgePath({ source, target, label, positions, highlighted }) {
  const sp = positions[source]
  const tp = positions[target]
  if (!sp || !tp) return null

  const sx = sp.x + NODE_W   // right edge of source
  const sy = sp.cy
  const tx = tp.x            // left edge of target
  const ty = tp.cy
  const cp1x = sx + (tx - sx) * 0.5
  const cp2x = tx - (tx - sx) * 0.5

  const d = `M ${sx},${sy} C ${cp1x},${sy} ${cp2x},${ty} ${tx},${ty}`

  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke={highlighted ? '#1d4ed8' : '#d1d5db'}
        strokeWidth={highlighted ? 2.5 : 1.5}
        strokeDasharray={highlighted ? 'none' : '5,3'}
        opacity={highlighted ? 1 : 0.6}
        style={{ transition: 'all 0.2s' }}
      />
      {/* Arrow head */}
      <polygon
        points={`${tx},${ty} ${tx - 8},${ty - 4} ${tx - 8},${ty + 4}`}
        fill={highlighted ? '#1d4ed8' : '#9ca3af'}
        style={{ transition: 'fill 0.2s' }}
      />
      {/* Edge label */}
      {label && highlighted && (
        <text
          x={(sx + tx) / 2}
          y={(sy + ty) / 2 - 6}
          textAnchor="middle"
          fontSize={9}
          fill="#6b7280"
          fontFamily="system-ui"
        >
          {label}
        </text>
      )}
    </g>
  )
}

// ── Single node card ─────────────────────────────────────────────────────────
function NodeCard({ node, pos, highlighted, dimmed, onClick, selected }) {
  const c = LAYER_COLORS[node.type] ?? LAYER_COLORS.metric
  const stripe = node.role ? ROLE_STRIPE[node.role] : null

  return (
    <div
      onClick={() => onClick(node)}
      style={{
        position: 'absolute',
        left: pos.x, top: pos.y,
        width: NODE_W, height: NODE_H,
        background: stripe ? stripe.bg : c.bg,
        border: `2px solid ${selected ? '#1d4ed8' : stripe ? stripe.border : (highlighted ? c.border : '#e5e7eb')}`,
        borderRadius: 10,
        padding: '8px 10px',
        cursor: 'pointer',
        boxShadow: selected
          ? '0 0 0 3px rgba(29,78,216,0.25), 0 4px 12px rgba(0,0,0,0.12)'
          : highlighted
            ? '0 2px 8px rgba(0,0,0,0.1)'
            : '0 1px 3px rgba(0,0,0,0.06)',
        opacity: dimmed ? 0.3 : 1,
        transition: 'all 0.15s',
        boxSizing: 'border-box',
        overflow: 'hidden',
        display: 'flex', flexDirection: 'column', justifyContent: 'center',
      }}
    >
      {/* Type badge */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3 }}>
        <span style={{
          fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em',
          padding: '1px 6px', borderRadius: 10,
          background: c.badge, color: '#fff',
        }}>
          {c.icon} {node.type}
        </span>
        {node.role && (
          <span style={{
            fontSize: 9, fontWeight: 700, textTransform: 'uppercase',
            padding: '1px 5px', borderRadius: 10,
            background: stripe?.border, color: '#fff',
          }}>
            {stripe?.label}
          </span>
        )}
        {node.status && (
          <span style={{
            fontSize: 9, fontWeight: 700, textTransform: 'uppercase',
            padding: '1px 5px', borderRadius: 10,
            background: node.status === 'APPROVED' ? '#16a34a' : '#d97706', color: '#fff',
          }}>
            {node.status}
          </span>
        )}
      </div>

      {/* Label */}
      <div style={{
        fontSize: 12, fontWeight: 700, color: c.text,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>
        {node.label}
      </div>

      {/* Sublabel */}
      {node.sublabel && (
        <div style={{
          fontSize: 10, color: c.text, opacity: 0.65, marginTop: 2,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          fontFamily: node.type === 'measure' || node.type === 'column' ? 'monospace' : 'inherit',
        }}>
          {node.sublabel}
        </div>
      )}
    </div>
  )
}

// ── Tooltip / detail panel ───────────────────────────────────────────────────
function DetailPanel({ node, onClose }) {
  if (!node) return null
  const c = LAYER_COLORS[node.type] ?? LAYER_COLORS.metric

  const rows = [
    ['Type',        node.type],
    node.uri         && ['URI',         node.uri],
    node.definition  && ['Definition',  node.definition],
    node.status      && ['Status',      node.status],
    node.owner       && ['Owner',       node.owner],
    node.version     && ['Version',     `v${node.version}`],
    node.aggregation && ['Aggregation', node.aggregation],
    node.expression  && ['Expression',  node.expression],
    node.entity      && ['Entity',      node.entity],
    node.filter_label && ['Filter',     node.filter_label],
    node.sublabel    && node.type === 'column' && ['Type (range)', node.sublabel],
    node.linkml_class && ['LinkML class', node.linkml_class],
  ].filter(Boolean)

  return (
    <div style={{
      width: 260, flexShrink: 0,
      background: '#fff',
      borderLeft: `4px solid ${c.border}`,
      border: `1px solid #e5e7eb`,
      borderLeftWidth: 4,
      borderLeftColor: c.border,
      borderRadius: '0 14px 14px 0',
      padding: 20, overflowY: 'auto',
      boxShadow: '4px 0 20px rgba(0,0,0,0.06)',
      alignSelf: 'stretch',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
        <div>
          <div style={{
            fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
            color: c.badge, letterSpacing: '0.07em', marginBottom: 4,
          }}>
            {c.icon} {node.type}
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#1a1a2e' }}>{node.label}</div>
        </div>
        <button onClick={onClose} style={{
          background: 'none', border: 'none', cursor: 'pointer',
          color: '#9ca3af', fontSize: 18, padding: 0,
        }}>✕</button>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} style={{ borderBottom: '1px solid #f1f5f9' }}>
              <td style={{ padding: '5px 0', fontWeight: 600, color: '#9ca3af',
                           width: '40%', verticalAlign: 'top' }}>{k}</td>
              <td style={{ padding: '5px 0 5px 8px', color: '#374151',
                           wordBreak: 'break-word',
                           fontFamily: ['Expression','URI'].includes(k) ? 'monospace' : 'inherit' }}>
                {String(v)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Layer header labels ───────────────────────────────────────────────────────
const LAYER_HEADERS = ['Ontology Concept', 'Metric', 'Measure(s)', 'Columns', 'Table']

// ── Main component ────────────────────────────────────────────────────────────
export default function LineageGraph({ metricName, onBack }) {
  const [graph,    setGraph]    = useState(null)
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState(null)
  const [selected, setSelected] = useState(null)
  const [hovered,  setHovered]  = useState(null)

  useEffect(() => {
    setLoading(true)
    setError(null)
    fetch(`/api/metrics/${metricName}/lineage`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then(data => { setGraph(data); setLoading(false) })
      .catch(e => { setError(e.message); setLoading(false) })
  }, [metricName])

  if (loading) return (
    <div style={{ padding: 32, color: '#6b7280', textAlign: 'center' }}>
      <div style={{ fontSize: 32, marginBottom: 12 }}>🔗</div>
      Building lineage graph…
    </div>
  )
  if (error) return (
    <div style={{ padding: 32, color: '#dc2626' }}>
      <strong>Error:</strong> {error}
      <button onClick={onBack} style={{ marginLeft: 16, padding: '5px 12px',
        borderRadius: 6, border: '1px solid #d1d5db', cursor: 'pointer' }}>← Back</button>
    </div>
  )
  if (!graph) return null

  const { nodes, edges } = graph
  const { positions, width, height } = buildLayout(nodes, edges)

  // Compute which node IDs are connected to the selected/hovered node
  const focusId = selected?.id ?? hovered
  const connectedIds = focusId
    ? new Set([
        focusId,
        ...edges.filter(e => e.source === focusId || e.target === focusId)
               .flatMap(e => [e.source, e.target]),
      ])
    : null

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 24 }}>
        <button onClick={onBack} style={{
          padding: '7px 14px', borderRadius: 8, border: '1px solid #d1d5db',
          background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#374151',
        }}>← Back</button>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#1a1a2e' }}>
            🔗 Metric Lineage — {graph.metric_label}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#6b7280' }}>
            {graph.metric_name} · {graph.metric_type} ·{' '}
            Traces data flow from ontology concept down to the raw table.
          </p>
        </div>
      </div>

      {/* Legend */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
        {Object.entries(LAYER_COLORS).map(([type, c]) => (
          <div key={type} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: c.badge }} />
            <span style={{ color: '#374151', fontWeight: 600, textTransform: 'capitalize' }}>
              {c.icon} {type}
            </span>
          </div>
        ))}
        <div style={{ marginLeft: 'auto', fontSize: 11, color: '#9ca3af' }}>
          Click a node for details
        </div>
      </div>

      {/* Canvas wrapper + optional detail panel side-by-side */}
      <div style={{ display: 'flex', gap: 0, alignItems: 'flex-start' }}>

        {/* Scrollable graph area */}
        <div style={{
          flex: 1, minWidth: 0,
          background: '#fafbff',
          border: '1px solid #e5e7eb',
          borderRadius: selected ? '14px 0 0 14px' : 14,
          overflowX: 'auto',
          overflowY: 'visible',
        }}>

          {/* Layer header labels — fixed-width strip */}
          <div style={{
            display: 'flex',
            paddingLeft: PADDING,
            borderBottom: '1px solid #e5e7eb',
            background: '#f8fafc',
            minWidth: width,
          }}>
            {LAYER_HEADERS.map((h, i) => (
              <div key={i} style={{
                width: NODE_W + LAYER_GAP_X,
                padding: '8px 0',
                fontSize: 10,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.07em',
                color: Object.values(LAYER_COLORS)[i]?.badge ?? '#9ca3af',
                textAlign: 'center',
                flexShrink: 0,
              }}>
                {h}
              </div>
            ))}
          </div>

          {/* Graph canvas */}
          <div style={{ position: 'relative', width, height, minHeight: 220 }}>

            {/* SVG edges */}
            <svg
              style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' }}
              width={width} height={height}
            >
              {edges.map((edge, i) => {
                const isHighlighted = connectedIds
                  ? connectedIds.has(edge.source) && connectedIds.has(edge.target)
                  : true
                return (
                  <EdgePath
                    key={i}
                    source={edge.source}
                    target={edge.target}
                    label={edge.label}
                    positions={positions}
                    highlighted={isHighlighted}
                  />
                )
              })}
            </svg>

            {/* Nodes */}
            {nodes.map(node => {
              const pos = positions[node.id]
              if (!pos) return null
              const isSelected    = selected?.id === node.id
              const isHighlighted = connectedIds ? connectedIds.has(node.id) : true
              const isDimmed      = connectedIds ? !connectedIds.has(node.id) : false
              return (
                <NodeCard
                  key={node.id}
                  node={node}
                  pos={pos}
                  selected={isSelected}
                  highlighted={isHighlighted}
                  dimmed={isDimmed}
                  onClick={(n) => setSelected(selected?.id === n.id ? null : n)}
                />
              )
            })}
          </div>
        </div>

        {/* Detail panel — beside the graph, not overlaid */}
        {selected && (
          <DetailPanel node={selected} onClose={() => setSelected(null)} />
        )}
      </div>

      {/* How to read this graph */}
      <div style={{
        marginTop: 20, padding: '14px 18px', borderRadius: 10,
        background: '#f0f9ff', border: '1px solid #bae6fd',
        fontSize: 12, color: '#0369a1',
      }}>
        <strong>How to read this graph:</strong>{' '}
        <span style={{ color: LAYER_COLORS.concept.badge, fontWeight: 600 }}>
          {LAYER_COLORS.concept.icon} Concept
        </span>
        {' → '}
        <span style={{ color: LAYER_COLORS.metric.badge, fontWeight: 600 }}>
          {LAYER_COLORS.metric.icon} Metric
        </span>
        {' → '}
        <span style={{ color: LAYER_COLORS.measure.badge, fontWeight: 600 }}>
          {LAYER_COLORS.measure.icon} Measure
        </span>
        {' → '}
        <span style={{ color: LAYER_COLORS.column.badge, fontWeight: 600 }}>
          {LAYER_COLORS.column.icon} Columns
        </span>
        {' → '}
        <span style={{ color: LAYER_COLORS.table.badge, fontWeight: 600 }}>
          {LAYER_COLORS.table.icon} Table
        </span>
        .{' '}
        Click any node to inspect its details. Nodes dim when you select a node they are not connected to.
        {graph.metric_type === 'RATIO' && (
          <span>
            {' '}This is a <strong>RATIO</strong> metric — there are two measure branches
            (numerator ÷ denominator).
          </span>
        )}
      </div>
    </div>
  )
}
