import type { ReactElement } from 'react'

export function IntelligenceTestSafetyNotice(): ReactElement {
  return (
    <aside
      style={{
        border: '1px solid #c9a227',
        background: '#fff8e6',
        color: '#1a1408',
        padding: '1rem',
        marginBottom: '1.25rem',
        borderRadius: 4,
      }}
      aria-label="Intelligence test safety notice"
    >
      <strong>Private intelligence test — read before you run</strong>
      <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
        <li>Each run creates a test business that appears in the admin business list.</li>
        <li>If a reviewer accepts that business&apos;s plan, build creates a real paused campaign in Google Ads.</li>
        <li>
          Only the newest running test retains the shared Google Ads connection binding; older test businesses lose
          that context when their run ends.
        </li>
        <li>Runs are serialized — only one intelligence test may be running at a time.</li>
      </ul>
    </aside>
  )
}