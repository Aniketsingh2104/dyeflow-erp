'use client'
// Help inside the app (E6): the "?" button on every Lab page shows that page's
// steps; /lab/guide shows all of them on one printable page for training.
// ONE text for both — change the steps here and both follow.
import { useState } from 'react'

export interface HelpPage { key: string; title: string; path: string; who: string; steps: string[]; tips?: string[] }

export const LAB_HELP: HelpPage[] = [
  { key: 'my-work', title: 'My work today', path: '/lab/my-work', who: 'Everyone in Lab, and unit / branch logins',
    steps: ['Open it first thing: it lists only what is waiting on YOU now.', 'Red "late" means the planned date has passed — do those first.', 'Click a request number to see its full history; "Open page ›" takes you to where the work is done.'],
    tips: ['Unit logins see: issues waiting for your reply, lab dips sent to you, and what was approved / rejected in the last 3 days.'] },
  { key: 'indent', title: 'Lab Indent', path: '/lab/indent', who: 'Unit / branch staff and Lab',
    steps: ['+ New Indent: Unit → Party → Quality → number of LabDIP → Order Status → Request Given By (the branch fills itself). Add a photo if you have one.',
      '"Save & add requests" opens the request grid straight away; or click New Request on the indent later.',
      'In the grid fill the top once (Yarn Design, Fastness, Light Source…), then one line per shade. Enter = next line; paste a column from Excel into a Shade cell.',
      'A shade typed twice turns amber — click Save again only if it is really meant twice.',
      'Close an indent when no more requests will come; it can be reopened by someone with "Lab — edit / cancel requests".'],
    tips: ['The counter shows how many LabDIP are left. A cancelled request gives its LabDIP back.', 'Unit / Party / Quality can no longer change once a request of the indent is in Lab FMS.'] },
  { key: 'requested', title: 'Lab Requested', path: '/lab/requested', who: 'Lab',
    steps: ['When the sample arrives tick Sample Received; when it is checked tick Parameters OK. With both ticks the request moves to Lab FMS by itself.',
      'Tick several rows and use the buttons at the top to do many at once.',
      'Something unclear? Issues → raise an issue. The unit gets it (mail / WhatsApp link); the request waits here until the issue is Solved.',
      'Red rows are requests the unit cancelled — read them and click ✓ Seen.'],
    tips: ['↺ next to a tick takes it back (mis-click) — only before Lab FMS.', '✎ Edit / Cancel: only with "Lab — edit / cancel requests", and only before Lab FMS.'] },
  { key: 'fms', title: 'Lab FMS', path: '/lab/fms', who: 'Lab',
    steps: ['Type Chart No and Delivery Date straight into the cells like Excel; Enter goes to the next row. Dates: 12/12, 1212 or just 15 (the date closest to today).',
      'Fabric Required: Yes → choose the supervisor, then click Received ✓ when the greige fabric arrives.',
      'Tick 1st Submission and type the Lab Number(s) — Enter adds a row. A Lab Number already used on another request turns red and can\'t be saved.',
      'Each step shows Planned / Actual / Status / Delay; planned dates count working days only (Sundays and holidays skipped).'],
    tips: ['Delete sends the request back to Lab Requested (its ticks and FMS progress are cleared).', 'Show completed + dates brings back approved / rejected ones.'] },
  { key: 'submitted', title: 'Lab Submitted', path: '/lab/submitted', who: 'Lab',
    steps: ['Tick the requests going to one person and click 📦 Send lab dips: how (Hand / Courier / Transport / Own staff), courier, docket, cards.',
      'After saving, share the "Received" link on WhatsApp (the same link goes by mail when that mail is ON).',
      'The branch taps Received — or click Mark received when they tell you on the phone. Then the unit sends it on: 🚚 Dispatch to party.',
      'When the party decides: Approve (choose the approved Lab Number) or Reject → Cancel, or Redevelop (makes a recheck -R that goes straight to Lab FMS).'],
    tips: ['Undo on a parcel is for a wrong entry. An admin can undo an Approve / Reject (kept in the history).'] },
  { key: 'party-dispatch', title: 'Dispatch to Party', path: '/lab/party-dispatch', who: 'Unit / branch staff (and Lab for them)',
    steps: ['When the lab dip from Lab reaches you, send it on to the party and enter it here: "Waiting to dispatch" → 🚚 Dispatch (or the same button on Lab Submitted).',
      'Fill the date, how it went (Courier / Transport / By hand / Own staff / Other), courier name, docket / LR / AWB no., cards, contact person; add a photo of the courier slip if you have it.',
      'Going in the same parcel? Tick the other lab dips of the same party under "Also in this parcel".',
      '"Dispatched" shows every parcel with all its details — search, dates, ⬇ Excel.'],
    tips: ['A lab dip not yet marked Received is marked Received with the dispatch.', 'Wrong entry? ↺ Undo dispatch on Lab Submitted (before Approve / Reject).', 'The party\'s approval is planned from this dispatch date.'] },
  { key: 'approval', title: 'Approved Lab', path: '/lab/approval', who: 'Lab',
    steps: ['Every approved request with its Lab No, L/A/B/ΔE.', 'Click + Add Recipe (or the recipe) to enter the colours / chemicals: qty and unit (% for colours, g/L for auxiliaries — set by itself, change it if needed).',
      'People with "Lab — see recipe cost" see the cost per kg of fabric.'] },
  { key: 'receipe', title: 'Lab Recipe', path: '/lab/receipe', who: 'Lab',
    steps: ['Recipes by Lab No (also old Lab Nos) and recipes from requests, in one place.', '➕ Add Recipe for a Lab No that has no request. The recipe shows on orders with that Lab No.'] },
  { key: 'rechecked', title: 'Rechecked Lab', path: '/lab/rechecked', who: 'Lab',
    steps: ['Requests rejected with Redevelop come back here as LR-xxxx-R (then -RR). They go straight to Lab FMS — no Sample Received / Parameters OK.'] },
  { key: 'inhouse', title: 'InHouse Lab Recheck', path: '/lab/inhouse-recheck', who: 'Lab', steps: ['Rechecks already in Lab FMS, for a quick look.'] },
  { key: 'with-issue', title: 'Lab With Issue', path: '/lab/with-issue', who: 'Lab and unit / branch',
    steps: ['Every request with an open issue. 🟡 Replied = the unit answered; Lab reads and marks Solved.', 'Unit logins: open the issue and reply (text and up to 3 photos). Only Lab can mark Solved.'] },
  { key: 'pc-lab', title: 'PC — Overdue Lab Tasks', path: '/lab/pc-lab', who: 'PC staff',
    steps: ['Every Lab request that is late at its step, for all units, latest first, with who it waits on.', 'Write a follow-up in PC remark (it saves by itself).'] },
  { key: 'report', title: 'Lab Report', path: '/lab/report', who: 'Management, Lab head',
    steps: ['Pick the dates (request date) and, if you like, a unit / branch / party.', 'Each step: average time and % on time; by unit / branch / party / Lab user; issues. ⬇ Excel on every table; click a number to see those requests.'] },
]

export function LabHelpBody({ h }: { h: HelpPage }) {
  return <>
    <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 6 }}>For: {h.who}</div>
    <ol style={{ margin: '0 0 8px 18px', padding: 0, fontSize: 13, lineHeight: 1.55 }}>{h.steps.map((s, i) => <li key={i} style={{ marginBottom: 4 }}>{s}</li>)}</ol>
    {(h.tips || []).map((t, i) => <div key={i} style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 3 }}>💡 {t}</div>)}
  </>
}

/** the "?" button: shows this page's steps */
export default function LabHelp({ page }: { page: string }) {
  const [open, setOpen] = useState(false)
  const h = LAB_HELP.find(x => x.key === page)
  if (!h) return null
  return <>
    <button className="small" title={`How to use ${h.title}`} onClick={() => setOpen(true)} style={{ fontWeight: 800, minWidth: 32 }}>?</button>
    {open && <div className="modal-overlay" onClick={() => setOpen(false)}>
      <div className="modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">❓ {h.title}</span><button className="small" onClick={() => setOpen(false)}>✕</button></div>
        <LabHelpBody h={h} />
        <div style={{ marginTop: 10, fontSize: 12 }}><a href="/lab/guide">📖 The whole Lab guide</a></div>
      </div>
    </div>}
  </>
}
