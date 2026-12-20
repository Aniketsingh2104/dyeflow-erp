'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState, useRef, useEffect, useCallback } from 'react'
import GlobalSearch from '@/components/GlobalSearch'
import { DarkModeToggle, NotificationCenter, KeyboardShortcuts } from '@/components/AppShell'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import { pageAccess, machinePaths } from '@/lib/pageAccess'
import { isBatchFinished } from '@/lib/batchStatus'
import { SECTIONS, sectionOf } from '@/lib/machineSections'
import { useIsMobile } from '@/lib/useIsMobile'

// same matching as the server (lib/pageAccess.ts) — a machine sheet counts by
// its id or by its name slug (what User Management stores)
function canViewPath(item: NavItem, userPerms: Record<string, any> | null, admin: boolean): boolean {
  if (admin) return true
  if (!userPerms) return false   // fail closed: non-admin with no permissions sees nothing
  return pageAccess(userPerms, item.aliases?.length ? item.aliases : [item.path], false).view
}

const LAB_ANY = ['/lab/indent', '/lab/requested', '/lab/rechecked', '/lab/inhouse-recheck', '/lab/fms', '/lab/submitted', '/lab/approval', '/lab/receipe', '/lab/with-issue', '/lab/pc-lab', '/lab/report', '/lab/party-dispatch']
interface NavItem  { name: string; path: string; adminOnly?: boolean; aliases?: string[]; header?: boolean; open?: boolean }
interface NavSection { label: string; items: NavItem[] }

export default function Navigation() {
  const pathname = usePathname()
  const router   = useRouter()
  const navRef   = useRef<HTMLDivElement>(null)

  const [openDropdown,    setOpenDropdown]    = useState<string | null>(null)
  const isMobile = useIsMobile()
  const [drawer, setDrawer] = useState(false)           // phone: the ☰ menu
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  useEffect(() => { setDrawer(false) }, [pathname])      // close the menu after choosing a page
  const [machines,        setMachines]        = useState<NavItem[]>([])
  const [fmsItems,        setFmsItems]        = useState<NavItem[]>([])
  const [supervisorItems, setSupervisorItems] = useState<NavItem[]>([])
  const [userPerms,       setUserPerms]       = useState<Record<string, any> | null>(null)
  const [userIsAdmin,     setUserIsAdmin]     = useState(false)
  const [loggedInUser,    setLoggedInUser]    = useState('')
  // covering for someone on leave today: own pages + who each extra page is from
  const [ownPerms,        setOwnPerms]        = useState<Record<string, any> | null>(null)
  const [covering,        setCovering]        = useState<{ username: string; pages: string[] }[]>([])
  const [isParty,         setIsParty]         = useState(false)

  const loadUserPerms = useCallback(() => {
    const user  = getActiveUserRecord()
    const admin = isAdminUser(user)
    setUserIsAdmin(admin)
    setUserPerms(admin ? null : (user?.permissions?.pages || {}))
    setOwnPerms(user?.ownPages || null)
    setCovering(admin ? [] : (user?.covering || []))
    setIsParty(user?.role === 'party')
    try {
      const s = localStorage.getItem('dyeflow_session')
      if (s) setLoggedInUser(JSON.parse(s)?.username || '')
    } catch {}
  }, [])

  // ── Load dynamic nav items from Supabase ─────────────────────────────────
  const loadDynamic = useCallback(async () => {
    // Party (customer) logins see only their order sheets — nothing to load
    if (getActiveUserRecord()?.role === 'party') return
    try {
      const [mRes, pRes, sRes, bRes] = await Promise.all([
        fetch('/api/machines',    { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/processes',   { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/supervisors', { cache: 'no-store' }).then(r => r.json()),
        // only the few fields the counts need, only unfinished batches
        fetch('/api/batches?active=1&fields=light', { cache: 'no-store' }).then(r => r.json()),
      ])

      // Machines nav items
      const machineList = mRes.data || []
      // grouped by section (LongJet ▸ UJET ▸ Beam ▸ Cotton ▸ Others)
      const grouped: NavItem[] = []
      for (const sec of SECTIONS) {
        const list = machineList.filter((m: any) => sectionOf(m) === sec)
        if (!list.length) continue
        grouped.push({ name: sec, path: `#section-${sec}`, header: true })
        for (const m of list) grouped.push({
          name: m.name,
          path: `/machines/${m.id}`,   // use UUID, not name slug
          aliases: machinePaths(m),
        })
      }
      setMachines(grouped)

      // FMS items: count active batches per process from Supabase
      const activeBatchesPerProcess: Record<string, number> = {}
      for (const b of (bRes.data || [])) {
        const code = b.current_process
        if (code && !isBatchFinished(b)) {
          activeBatchesPerProcess[code] = (activeBatchesPerProcess[code] || 0) + 1
        }
      }

      const processList = (pRes.data || [])
        .filter((p: any) => p.is_enabled)
        .sort((a: any, b: any) => (a.display_order || 0) - (b.display_order || 0))

      setFmsItems(
        processList.length > 0
          ? processList.map((p: any) => {
              const count = activeBatchesPerProcess[p.code] || 0
              return {
                name: count > 0 ? `${p.code} - ${p.name} (${count})` : `${p.code} - ${p.name}`,
                path: `/fms/${p.code}`,
              }
            })
          : [{ name: 'No processes yet', path: '/setup/process-master' }]
      )

      // Supervisor items: count inbox orders per supervisor
      const supList = sRes.data || []
      if (supList.length > 0) {
        // Fetch inbox count per supervisor from orders
        const oRes = await fetch('/api/orders?status=assigned', { cache: 'no-store' }).then(r => r.json())
        const assignedOrders = oRes.data || []
        const inboxBySup: Record<string, number> = {}
        for (const o of assignedOrders) {
          const supName = o.supervisors?.name || ''
          if (supName) inboxBySup[supName] = (inboxBySup[supName] || 0) + 1
        }
        setSupervisorItems(
          supList.map((s: any) => {
            const inbox = inboxBySup[s.name] || 0
            return {
              name: inbox > 0 ? `${s.name}  (${inbox})` : s.name,
              path: `/supervisor/${encodeURIComponent(s.id || s.name)}`,
            }
          })
        )
      } else {
        setSupervisorItems([{ name: 'No supervisors yet', path: '/setup/supervisor-master' }])
      }
    } catch (err) {
      // Fail silently — nav still renders without dynamic items
      console.warn('Nav dynamic load failed:', err)
    }
  }, [])

  useEffect(() => {
    loadUserPerms()
    loadDynamic()
    // 'storage' fires on every page change (the signed-in user is re-read) —
    // that only needs the permissions; the counts reload when data changes
    const onUser = () => loadUserPerms()
    const onData = () => { loadUserPerms(); loadDynamic() }
    window.addEventListener('storage', onUser)
    window.addEventListener('dyeflow-db-updated', onData)
    return () => {
      window.removeEventListener('storage', onUser)
      window.removeEventListener('dyeflow-db-updated', onData)
    }
  }, [loadUserPerms, loadDynamic])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenDropdown(null)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleLogout = async () => {
    // Clears the signed HttpOnly session cookie on the server
    try { await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }) } catch {}
    localStorage.removeItem('dyeflow_session')
    document.cookie = 'dyeflow_session=; path=/; max-age=0'   // remove the old (pre-security) cookie too
    router.replace('/login')
  }

  // a page the user has only as cover → "· covering A"
  const coverTag = (item: NavItem): string => {
    if (!covering.length || !ownPerms || item.header || item.open) return ''
    const paths = item.aliases?.length ? item.aliases : [item.path]
    if (pageAccess(ownPerms, paths, false).view) return ''
    const who = covering.filter(c => pageAccess(Object.fromEntries(c.pages.map(p => [p, { view: true, edit: false, delete: false }])), paths, false).view).map(c => c.username)
    return who.length ? ` · covering ${who.join(', ')}` : ''
  }
  const filterItems = (items: NavItem[]): NavItem[] => {
    const kept0 = userIsAdmin ? items : items.filter(item => item.header || (item.open ? !isParty : canViewPath(item, userPerms, userIsAdmin)))
    const kept = kept0.map(item => { const t = userIsAdmin ? '' : coverTag(item); return t ? { ...item, name: item.name + t } : item })
    // a section heading with nothing under it is dropped
    return kept.filter((item, i) => !item.header || (kept[i + 1] && !kept[i + 1].header))
  }

  const sections: NavSection[] = [
    {
      label: 'Operations',
      items: [
        { name: 'Dashboard', path: '/' },
        { name: 'Orders', path: '/orders' },
        { name: 'Order Sheets', path: '/order-sheets', adminOnly: true },
        { name: 'Pending Approvals', path: '/pending-approvals', adminOnly: true },
        { name: 'Splitted Orders', path: '/splitted-orders' },
        { name: 'Date Calculator', path: '/date-calculator' },
        { name: 'Supervisors Overview', path: '/supervisor' },
        { name: 'Batch Tracking', path: '/batches' },
        { name: '🔍 Batch Trace', path: '/batches/search' },
        { name: '🚚 Delivery Tracker', path: '/delivery' },
        { name: 'Import Orders (Excel)', path: '/import' },
        { name: 'Repairing Order', path: '/repairing-order' },
        { name: '🏖 Leave Requests', path: '/leave' },
      ]
    },
    {
      label: 'Others',
      items: [
        { name: 'Machine Sheets', path: '/machines' },
        { name: '📌 Production Kanban', path: '/production' },
        { name: '📅 Order Timeline', path: '/timeline' },
        { name: '⏰ Shift Management', path: '/shifts' },
      ]
    },
    {
      label: 'Machines',
      items: machines.length > 0 ? machines : [{ name: 'No machines yet', path: '/setup/machine-master' }]
    },
    { label: 'First Process', items: [{ name: 'First Process Batch', path: '/first-process-batch' }] },
    {
      label: 'Faulty and FOB',
      items: [
        { name: 'Faulty', path: '/faulty' },
        { name: '🔄 FOB Records', path: '/fob' },
      ]
    },
    {
      label: 'FMS',
      items: fmsItems.length > 0 ? [{ name: '📊 FMS Overview', path: '/fms' }, ...fmsItems] : [{ name: 'No processes yet', path: '/setup/process-master' }]
    },
    { label: 'Supervisors', items: supervisorItems },
    {
      label: 'Greige',
      items: [
        { name: 'New Entry', path: '/greige/entry' },
        { name: 'Greige Register', path: '/greige/register' },
        { name: 'Lot Details', path: '/greige/lots' },
        { name: 'Greige Recheck', path: '/greige/recheck' },
        { name: 'Orders without Greige Lot', path: '/greige/no-lot' },
        { name: 'Greige Open', path: '/greige/open' },
      ]
    },
    {
      label: 'Lab',
      items: [
        // My work today + Lab guide: for everyone who has any Lab page (not separate permissions)
        { name: '🗂 My work today', path: '/lab/my-work', aliases: LAB_ANY },
        { name: 'Indent', path: '/lab/indent' },
        { name: 'Lab Requested', path: '/lab/requested' },
        { name: 'Rechecked Lab', path: '/lab/rechecked' },
        { name: 'InHouse Lab Recheck', path: '/lab/inhouse-recheck' },
        { name: 'FMS', path: '/lab/fms' },
        { name: 'Lab Submitted', path: '/lab/submitted' },
        { name: '🚚 Dispatch to Party', path: '/lab/party-dispatch' },
        { name: 'Approved Lab', path: '/lab/approval' },
        { name: 'Lab Receipe', path: '/lab/receipe' },
        { name: 'Lab With Issue', path: '/lab/with-issue' },
        { name: '⏰ PC — Overdue Lab Tasks', path: '/lab/pc-lab' },
        { name: '📊 Lab Report', path: '/lab/report' },
        { name: '📖 Lab guide', path: '/lab/guide', aliases: LAB_ANY },
      ]
    },
    {
      label: 'Inventory Management',
      items: [
        { name: 'Colour Store IMS', path: '/inventory/colour-store-ims' },
      ]
    },
    {
      label: 'Reports',
      items: [
        { name: 'Reports', path: '/reports' },
        { name: '📋 Daily Summary', path: '/reports/daily' },
        { name: '📊 Report Agent', path: '/report-agent' },
        { name: 'Audit Log', path: '/audit-log' },
      ]
    },
    {
      label: 'AI Assistant',
      items: [
        { name: '🤖 AI Assistant', path: '/ai-assistant' },
        { name: '💬 Chat Assistant', path: '/ai-assistant' },
        { name: '📋 Daily Briefing', path: '/ai-assistant' },
        { name: '🎯 Smart Assignment', path: '/ai-assistant' },
        { name: '⚠ Faulty Analyzer', path: '/ai-assistant' },
        { name: '⏱ Delay Predictor', path: '/ai-assistant' },
        { name: '✏ AI Actions Agent', path: '/ai-assistant' },
        { name: '📄 Weekly Report', path: '/ai-assistant' },
      ]
    },
    {
      label: 'Setup',
      items: [
        { name: '⚙ Setup Overview', path: '/setup' },
        { name: '🏤 Factory Settings', path: '/setup/factory-settings' },
        { name: 'Supervisor Master', path: '/setup/supervisor-master' },
        { name: 'Customer Master', path: '/setup/customer-master' },
        { name: 'Article→Supervisor Map', path: '/setup/article-master' },
        { name: 'Process Route Master', path: '/setup/process-route-master' },
        { name: 'Article → Process Route Rule', path: '/setup/process-machine-master' },
        { name: 'Process Master', path: '/setup/process-master' },
        { name: 'Machine Master', path: '/setup/machine-master' },
        { name: 'User Management', path: '/setup/user-management' },
        { name: 'Colour Chemical Master', path: '/setup/colour-chemical-master' },
        { name: 'Shade Master', path: '/setup/shade-master' },
        { name: 'Holiday Master', path: '/setup/holiday-master' },
        { name: 'Branch & Unit Master', path: '/setup/branch-unit-master' },
        { name: '📧 Mail Log', path: '/setup/mail-log' },
        { name: '🩺 Data Health', path: '/setup/data-health' },
      ]
    },
  ]

  const isActive = (path: string) => pathname === path

  const filteredSections = sections.map(section => ({
    ...section,
    items: filterItems(section.items),
  })).filter(section => section.items.length > 0)

  // ── Phone: ☰ bar + slide-in menu with the same groups ─────────────────────
  if (isMobile) {
    const current = filteredSections.flatMap(s => s.items).find(i => !i.header && isActive(i.path))
    return (
      <nav ref={navRef} className="mobile-nav" style={{ background: 'var(--bg-primary)', borderBottom: '1px solid var(--border-light)', position: 'sticky', top: 0, zIndex: 100 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 50, padding: '0 10px' }}>
          <button aria-label="Menu" onClick={() => setDrawer(true)}
            style={{ width: 40, height: 40, border: 'none', background: 'transparent', fontSize: 22, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>☰</button>
          <Link href="/" style={{ textDecoration: 'none', color: 'var(--text-primary)', fontWeight: 800, fontSize: 15, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {current ? current.name.replace(/^[^A-Za-z0-9]+\s*/, '') : 'DyeFlow'}
          </Link>
          <GlobalSearch compact />
          <NotificationCenter />
          <DarkModeToggle />
        </div>

        {drawer && (
          <div onClick={() => setDrawer(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000 }}>
            <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: 'min(320px, 86vw)',
              background: 'var(--bg-primary)', boxShadow: '4px 0 24px rgba(0,0,0,0.25)', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderBottom: '1px solid var(--border-light)' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>DyeFlow ERP</div>
                  {loggedInUser && <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>👤 {loggedInUser}</div>}
                </div>
                <button onClick={() => setDrawer(false)} style={{ width: 36, height: 36, border: 'none', background: 'transparent', fontSize: 20 }}>✕</button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch' as any }}>
                <Link href="/" style={{ display: 'block', padding: '12px 16px', fontSize: 15, fontWeight: 600, textDecoration: 'none',
                  color: pathname === '/' ? 'var(--accent)' : 'var(--text-primary)', borderBottom: '1px solid var(--border-light)' }}>🏠 Dashboard</Link>
                <Link href="/mobile" style={{ display: 'block', padding: '12px 16px', fontSize: 15, fontWeight: 600, textDecoration: 'none',
                  color: 'var(--text-primary)', borderBottom: '1px solid var(--border-light)' }}>📱 Floor View</Link>
                {filteredSections.map(section => {
                  const open = openGroup === section.label || section.items.some(i => !i.header && isActive(i.path)) && openGroup === null
                  return (
                    <div key={section.label} style={{ borderBottom: '1px solid var(--border-light)' }}>
                      <button onClick={() => setOpenGroup(open ? '' : section.label)}
                        style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px',
                          fontSize: 15, fontWeight: 700, border: 'none', background: 'transparent', color: 'var(--text-primary)', textAlign: 'left' }}>
                        {section.label}<span style={{ fontSize: 12, color: 'var(--text-tertiary)', transform: open ? 'rotate(180deg)' : 'none' }}>▼</span>
                      </button>
                      {open && section.items.map(item => item.header ? (
                        <div key={item.path} style={{ padding: '6px 16px 2px 28px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>{item.name}</div>
                      ) : (
                        <Link key={item.path + item.name} href={item.path}
                          style={{ display: 'block', padding: '11px 16px 11px 28px', fontSize: 14, textDecoration: 'none',
                            color: isActive(item.path) ? 'var(--accent)' : 'var(--text-primary)', fontWeight: isActive(item.path) ? 700 : 400,
                            background: isActive(item.path) ? 'var(--accent-light)' : 'transparent' }}>{item.name}</Link>
                      ))}
                    </div>
                  )
                })}
                <Link href="/ai-assistant" style={{ display: 'block', padding: '12px 16px', fontSize: 15, fontWeight: 600, textDecoration: 'none', color: 'var(--accent-dark)' }}>🤖 AI Assistant</Link>
                <Link href="/setup" style={{ display: 'block', padding: '12px 16px', fontSize: 15, fontWeight: 600, textDecoration: 'none', color: 'var(--text-primary)' }}>⚙ Setup</Link>
              </div>
              <button onClick={handleLogout} style={{ margin: 12, padding: '12px', fontSize: 15, fontWeight: 700, color: 'var(--danger)', background: 'var(--danger-light)', border: '1px solid var(--danger)', borderRadius: 8 }}>Logout</button>
            </div>
          </div>
        )}
      </nav>
    )
  }

  return (
    <nav ref={navRef} style={{ background: 'var(--bg-primary)', borderBottom: '1px solid var(--border-light)', padding: '0 20px', position: 'sticky', top: 0, zIndex: 100 }}>
      <div style={{ display: 'flex', gap: '4px', alignItems: 'center', minHeight: '42px' }}>
        {filteredSections.map(section => {
          const isOpen       = openDropdown === section.label
          const hasActiveItem = section.items.some(item => isActive(item.path))
          return (
            <div key={section.label} style={{ position: 'relative' }}>
              <button
                onClick={() => setOpenDropdown(isOpen ? null : section.label)}
                style={{
                  padding: '9px 14px', fontSize: '13px', fontWeight: 500,
                  color: hasActiveItem ? 'var(--accent)' : 'var(--text-primary)',
                  background: hasActiveItem ? 'var(--accent-light)' : 'transparent',
                  border: 'none', borderRadius: 'var(--radius-sm)', cursor: 'pointer', whiteSpace: 'nowrap',
                  borderBottom: hasActiveItem ? '2px solid var(--accent)' : '2px solid transparent',
                  marginBottom: '-1px', display: 'flex', alignItems: 'center', gap: '4px',
                }}
              >
                {section.label}
                <span style={{ fontSize: '10px', transition: 'transform 0.2s', transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}>▼</span>
              </button>

              {isOpen && (
                <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '4px', background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 'var(--radius-md)', minWidth: '200px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 1000, maxHeight: '400px', overflowY: 'auto' }}>
                  {section.items.map(item => item.header ? (
                    <div key={item.path} style={{ padding: '6px 14px 3px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                      letterSpacing: '0.06em', color: 'var(--text-tertiary)', borderTop: '1px solid var(--border-light)' }}>
                      {item.name}
                    </div>
                  ) : (
                    <Link key={item.path + item.name} href={item.path} onClick={() => setOpenDropdown(null)}
                      style={{
                        display: 'block', padding: '8px 14px', fontSize: '13px',
                        color: isActive(item.path) ? 'var(--accent)' : 'var(--text-primary)',
                        background: isActive(item.path) ? 'var(--accent-light)' : 'transparent',
                        textDecoration: 'none', fontWeight: isActive(item.path) ? 600 : 400,
                        borderLeft: isActive(item.path) ? '3px solid var(--accent)' : '3px solid transparent',
                      }}
                      onMouseEnter={e => { if (!isActive(item.path)) e.currentTarget.style.background = 'var(--bg-secondary)' }}
                      onMouseLeave={e => { if (!isActive(item.path)) e.currentTarget.style.background = 'transparent' }}
                    >
                      {item.name}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )
        })}

        <GlobalSearch />
        <NotificationCenter />
        <DarkModeToggle />
        <KeyboardShortcuts />

        <Link href="/mobile" title="Open mobile/floor view"
          style={{ padding: '6px 10px', fontSize: '12px', fontWeight: 500, color: 'var(--text-tertiary)', textDecoration: 'none', border: '1px solid var(--border-light)', borderRadius: 'var(--radius-sm)', whiteSpace: 'nowrap' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-secondary)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
        >📱</Link>

        <Link href="/ai-assistant"
          style={{ padding: '6px 12px', fontSize: '12px', fontWeight: 600, color: isActive('/ai-assistant') ? '#fff' : 'var(--accent-dark)', background: isActive('/ai-assistant') ? 'var(--accent)' : 'var(--accent-light)', border: '1px solid var(--accent)', borderRadius: 'var(--radius-sm)', textDecoration: 'none', whiteSpace: 'nowrap' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--accent)'; e.currentTarget.style.color = '#fff' }}
          onMouseLeave={e => { if (!isActive('/ai-assistant')) { e.currentTarget.style.background = 'var(--accent-light)'; e.currentTarget.style.color = 'var(--accent-dark)' } }}
        >🤖 AI</Link>

        <Link href="/setup"
          style={{ padding: '6px 12px', fontSize: '12px', color: isActive('/setup') ? 'var(--accent-dark)' : 'var(--text-secondary)', background: isActive('/setup') ? 'var(--accent-light)' : 'transparent', border: 'none', borderRadius: 'var(--radius-sm)', textDecoration: 'none', fontWeight: 500 }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-secondary)' }}
          onMouseLeave={e => { if (!isActive('/setup')) e.currentTarget.style.background = 'transparent' }}
        >⚙ Setup</Link>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
          {loggedInUser && (
            <span style={{ fontSize: 12, color: 'var(--text-tertiary)', fontWeight: 500, whiteSpace: 'nowrap' }}>
              👤 {loggedInUser}
            </span>
          )}
          <button onClick={handleLogout} title="Logout"
            style={{ padding: '5px 12px', fontSize: 12, fontWeight: 600, background: 'transparent', border: '1px solid var(--border-light)', borderRadius: 'var(--radius-sm)', color: 'var(--danger)', cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 4 }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--danger-light)'; e.currentTarget.style.borderColor = 'var(--danger)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = 'var(--border-light)' }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
            Logout
          </button>
        </div>
      </div>
    </nav>
  )
}
