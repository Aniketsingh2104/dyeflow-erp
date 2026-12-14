'use client'
// Lab guide (E6): every Lab page's steps on one printable page, for training.
// Same text as the "?" buttons (app/lab/_help.tsx).
import { LAB_HELP, LabHelpBody } from '../_help'

export default function LabGuidePage() {
  return (
    <div className="content lab-guide" style={{ padding: '16px 20px', maxWidth: 860 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ fontSize: 22, fontWeight: 800 }}>📖 Lab guide</div>
        <button className="small" style={{ marginLeft: 'auto' }} onClick={() => window.print()}>🖨 Print</button>
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0 14px' }}>
        A request goes: Indent → Lab Requested (Sample Received + Parameters OK) → Lab FMS (Chart No, Delivery Date, fabric, 1st Submission with Lab Numbers)
        → Lab Submitted (send the lab dip, the branch confirms Received, then Approve / Reject) → Approved Lab (recipe). An open issue holds a request until it is solved.
      </div>
      {LAB_HELP.map(h => (
        <section key={h.key} style={{ breakInside: 'avoid', border: '1px solid var(--border-light)', borderRadius: 10, padding: '10px 14px', marginBottom: 10, background: 'var(--bg-primary)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <b style={{ fontSize: 15 }}>{h.title}</b><a href={h.path} style={{ fontSize: 12 }}>open ›</a>
          </div>
          <LabHelpBody h={h} />
        </section>))}
      <style>{`@media print { nav, .mobile-nav, .lab-guide button { display: none !important } .lab-guide a { color: inherit; text-decoration: none } }`}</style>
    </div>
  )
}
