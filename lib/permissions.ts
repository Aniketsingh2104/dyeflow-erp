/**
 * lib/permissions.ts
 * Single source of truth for the DyeFlow permission system.
 * Phase 11: getActiveUserRecord() now reads from session (set on login from Supabase)
 * rather than from dyeflow_db.users localStorage blob.
 */

'use client'

import { useState, useEffect } from 'react'
import { pageAccess } from '@/lib/pageAccess'

export interface PagePerm {
  view: boolean
  edit: boolean
  delete: boolean
}

export interface UserPermissions {
  pages: Record<string, PagePerm>
  supervisorFilter: string
  allowedSheets?: string[]
}

export interface PageDef {
  path: string
  label: string
  group: string
  dynamic?: boolean
}

export interface DyeflowUser {
  id: string
  username: string
  role: string
  scopeMode?: string
  unit?: string
  party?: string
  notes?: string
  createdAt?: string
  permissions?: UserPermissions
  /** own pages while covering for someone on leave (permissions.pages then includes the cover pages) */
  ownPages?: Record<string, PagePerm> | null
  covering?: { leave_id: string; username: string; from_date: string; to_date: string; pages: string[] }[]
}

export const EMPTY_PERM: PagePerm = { view: false, edit: false, delete: false }
export const FULL_PERM:  PagePerm = { view: true,  edit: true,  delete: true  }
export const VIEW_PERM:  PagePerm = { view: true,  edit: false, delete: false }

export const DEFAULT_USER_PERMISSIONS: UserPermissions = {
  pages: {},
  supervisorFilter: 'all',
}

export const STATIC_PAGES: PageDef[] = [
  { path: '/',                             label: 'Dashboard',               group: 'Operations' },
  { path: '/orders',                       label: 'Orders',                  group: 'Operations' },
  { path: '/order-sheets',                 label: 'Order Sheets',            group: 'Operations' },
  { path: '/pending-approvals',            label: 'Pending Approvals',       group: 'Operations' },
  { path: '/splitted-orders',             label: 'Splitted Orders',         group: 'Operations' },
  { path: '/date-calculator',             label: 'Date Calculator',         group: 'Operations' },
  { path: '/batches',                     label: 'Batches — detail page · Edit = mark steps at any process', group: 'Operations' },   // the Batch Tracking list page is gone
  { path: '/batches/search',              label: 'Batch Trace',             group: 'Operations' },
  { path: '/delivery',                    label: 'Delivery Tracker',        group: 'Operations' },
  { path: '/import',                      label: 'Import Orders (Excel)',   group: 'Operations' },
  { path: '/repairing-order',             label: 'Repairing Order',         group: 'Operations' },
  { path: '/machines',                    label: 'Machine Board + all machine sheets', group: 'Reports' },
  { path: '/production',                  label: 'Production Kanban',       group: 'Others' },
  { path: '/timeline',                    label: 'Order Timeline',          group: 'Others' },
  { path: '/shifts',                      label: 'Shift Management',        group: 'Others' },
  { path: '/faulty',                      label: 'Faulty Records',          group: 'Faulty & FOB' },
  { path: '/fob',                         label: 'FOB Records',             group: 'Faulty & FOB' },
  { path: '/first-process-batch',         label: 'First Process Batch',     group: 'Faulty & FOB' },
  { path: '/fms',                         label: 'FMS Overview',            group: 'FMS' },
  { path: '/greige/entry',                label: 'Greige Entry',            group: 'Greige' },
  { path: '/greige/register',             label: 'Greige Register',         group: 'Greige' },
  { path: '/greige/lots',                 label: 'Greige Lot Details',      group: 'Greige' },
  { path: '/greige/recheck',              label: 'Greige Recheck',          group: 'Greige' },
  { path: '/greige/no-lot',               label: 'Orders without Greige Lot', group: 'Greige' },
  // the three Greige steps — each done by its own person (tick Edit)
  { path: '/greige/lot-allocation',       label: 'Greige — Lot no. allocation', group: 'Greige' },
  { path: '/greige/erp-entry',            label: 'Greige — ERP entry',      group: 'Greige' },
  { path: '/greige/sikka',                label: 'Greige — Sikka on greige', group: 'Greige' },
  { path: '/greige/open',                 label: 'Greige Open',             group: 'Greige' },
  { path: '/lab/indent',                  label: 'Lab Indent',              group: 'Lab' },
  { path: '/lab/requested',               label: 'Lab Requested',           group: 'Lab' },
  { path: '/lab/rechecked',               label: 'Rechecked Lab',           group: 'Lab' },
  { path: '/lab/inhouse-recheck',         label: 'InHouse Lab Recheck',     group: 'Lab' },
  { path: '/lab/fms',                     label: 'Lab FMS',                 group: 'Lab' },
  { path: '/lab/submitted',               label: 'Lab Submitted',           group: 'Lab' },
  { path: '/lab/approval',                label: 'Approved Lab',            group: 'Lab' },
  { path: '/lab/receipe',                 label: 'Lab Recipe',              group: 'Lab' },
  { path: '/lab/with-issue',              label: 'Lab With Issue',          group: 'Lab' },
  { path: '/lab/pc-lab',                  label: 'PC — Overdue Lab Tasks',                  group: 'Lab' },
  { path: '/lab/party-dispatch',          label: 'Lab — Dispatch to Party',                 group: 'Lab' },
  { path: '/lab/report',                  label: 'Lab Report',                              group: 'Lab' },
  { path: '/lab/cost',                    label: 'Lab — see recipe cost',                   group: 'Lab' },
  { path: '/lab/edit-requests',           label: 'Lab — edit / cancel requests (before FMS)', group: 'Lab' },
  { path: '/inventory/colour-store-ims',  label: 'Colour Store IMS (Edit = upload daily stock)', group: 'Inventory' },
  { path: '/reports',                     label: 'Reports',                 group: 'Reports' },
  { path: '/reports/daily',               label: 'Daily Summary',           group: 'Reports' },
  { path: '/report-agent',                label: 'Report Agent',            group: 'Reports' },
  { path: '/audit-log',                   label: 'Audit Log',               group: 'Reports' },
  { path: '/ai-assistant',                label: 'AI Assistant',            group: 'AI' },
  { path: '/supervisor',                  label: 'All supervisor sheets',   group: 'Supervisors' },   // every /supervisor/<id> page (the old Supervisors Overview page is gone)
  { path: '/setup',                       label: 'Setup Overview',          group: 'Setup' },
  { path: '/setup/factory-settings',      label: 'Factory Settings',        group: 'Setup' },
  { path: '/setup/supervisor-master',     label: 'Supervisor Master',       group: 'Setup' },
  { path: '/setup/customer-master',       label: 'Customer Master',         group: 'Setup' },
  { path: '/setup/article-master',        label: 'Article→Supervisor Map',  group: 'Setup' },
  { path: '/setup/process-route-master',  label: 'Process Route Master',    group: 'Setup' },
  { path: '/setup/process-machine-master',label: 'Article → Process Route Rule', group: 'Setup' },
  { path: '/setup/process-master',        label: 'Process Master',          group: 'Setup' },
  { path: '/setup/machine-master',        label: 'Machine Master',          group: 'Setup' },
  { path: '/setup/user-management',       label: 'User Management',         group: 'Setup' },
  { path: '/setup/colour-chemical-master',label: 'Colour Chemical Master',  group: 'Setup' },
  { path: '/setup/shade-master',          label: 'Shade Master',            group: 'Setup' },
  { path: '/setup/holiday-master',        label: 'Holiday Master',          group: 'Setup' },
  { path: '/setup/branch-unit-master',    label: 'Branch & Unit Master',    group: 'Setup' },
  { path: '/setup/mail-log',              label: 'Mail Log (admin only)',   group: 'Setup' },
  { path: '/setup/data-health',           label: 'Data Health (admin only)', group: 'Setup' },
  { path: '/mobile',                      label: 'Mobile / Floor View',     group: 'Other' },
  { path: '/leave',                       label: 'Leave Requests',          group: 'Other' },
  { path: '/leave/approve',               label: 'Approve Leave Requests',  group: 'Other' },
]

export function buildPageList(): PageDef[] {
  // (the old browser copy of the database is gone — machines, FMS and
  // supervisors come from the server in fetchPageList)
  return [...STATIC_PAGES]
}

/** Fetches the dynamic pages (machines, FMS, supervisors) from the server */
export async function fetchPageList(): Promise<PageDef[]> {
  const pages: PageDef[] = [...STATIC_PAGES]
  try {
    const [mRes, pRes, sRes] = await Promise.all([
      fetch('/api/machines',    { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/processes',   { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/supervisors', { cache: 'no-store' }).then(r => r.json()),
    ])
    for (const m of (mRes.data || [])) {
      const slug = (m.name || '').toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
      if (slug) pages.push({ path: `/machines/${slug}`, label: m.name, group: 'Machines', dynamic: true })
    }
    for (const p of (pRes.data || [])) {
      if (!p.is_enabled) continue
      pages.push({ path: `/fms/${p.code}`, label: `FMS — ${p.code} · ${p.name}`, group: 'FMS', dynamic: true })
    }
    for (const s of (sRes.data || [])) {
      const idSlug = encodeURIComponent(s.id || s.name || '')
      if (idSlug) pages.push({ path: `/supervisor/${idSlug}`, label: `Supervisor — ${s.name}`, group: 'Supervisors', dynamic: true })
    }
    return pages
  } catch {
    return buildPageList()
  }
}

export type RolePreset = 'admin' | 'machine_operator' | 'supervisor_role' | 'lab_technician' | 'viewer' | 'custom' | 'party'

export const ROLE_LABELS: Record<RolePreset, string> = {
  admin:            'Admin (Full Access)',
  machine_operator: 'Machine Operator',
  supervisor_role:  'Supervisor',
  lab_technician:   'Lab Technician',
  viewer:           'Viewer (Read-Only)',
  custom:           'Custom',
  party:            'Party (own order sheets only)',
}

export function buildPermissionsFromRole(
  role: RolePreset,
  allPages: PageDef[],
  supervisorFilter = 'all',
  allowedSheets: string[] = [],     // kept when a preset is applied
): UserPermissions {
  const pages: Record<string, PagePerm> = {}
  const grant     = (path: string, perm: PagePerm) => { pages[path] = perm }
  const grantGroup = (group: string, perm: PagePerm) => allPages.filter(p => p.group === group).forEach(p => grant(p.path, perm))
  const grantAll   = (perm: PagePerm) => allPages.forEach(p => grant(p.path, perm))

  switch (role) {
    case 'admin':           grantAll(FULL_PERM); break
    case 'viewer':          grantAll(VIEW_PERM); break
    case 'machine_operator':
      ;['/orders', '/batches', '/batches/search', '/', '/supervisor'].forEach(p => grant(p, VIEW_PERM))
      allPages.filter(p => p.group === 'Machines' || p.group === 'FMS').forEach(p => grant(p.path, { view: true, edit: true, delete: false }))
      break
    case 'supervisor_role':
      ;['/orders', '/batches', '/batches/search', '/', '/supervisor'].forEach(p => grant(p, { view: true, edit: true, delete: false }))
      allPages.filter(p => p.group === 'Supervisors').forEach(p => grant(p.path, { view: true, edit: true, delete: false }))
      break
    case 'lab_technician':
      grantGroup('Lab', { view: true, edit: true, delete: false })
      ;['/orders', '/batches', '/'].forEach(p => grant(p, VIEW_PERM))
      break
    case 'party':
      // customer login: only the order sheets picked in User Management
      grant('/order-sheets', { view: true, edit: true, delete: false })
      break
    default: break
  }
  return { pages, supervisorFilter, allowedSheets }
}

const SESSION_KEY = 'dyeflow_session'

/**
 * getActiveUserRecord — reads from dyeflow_session (set on login from Supabase).
 * The session now contains the full user record including permissions.
 * Falls back to reading dyeflow_db.users for legacy compatibility.
 */
export function getActiveUserRecord(): DyeflowUser | null {
  if (typeof window === 'undefined') return null
  try {
    const sessionRaw = localStorage.getItem(SESSION_KEY)
    if (!sessionRaw) return null
    const session = JSON.parse(sessionRaw)
    if (!session?.username) return null

    // Session now carries the full user object (set by login page from Supabase /api/auth response)
    // Shape it into DyeflowUser
    const user: DyeflowUser = {
      id:          session.id || session.username,
      username:    session.username,
      role:        session.role || 'custom',   // fail closed: no role ≠ admin
      permissions: session.permissions || undefined,
      scopeMode:   session.scopeMode || 'all',
      unit:        session.unit || '',
      party:       session.party || '',
      ownPages:    session.ownPages || null,
      covering:    Array.isArray(session.covering) ? session.covering : [],
    }
    return user
  } catch { return null }
}

export function isAdminUser(user: DyeflowUser | null): boolean {
  if (!user) return false
  // Only an explicit admin role counts (no more "no role = admin" fallback)
  return user.role === 'admin'
}

export interface PermResult {
  canView:   boolean
  canEdit:   boolean
  canDelete: boolean
  isAdmin:   boolean
  loading:   boolean
}

export function usePermission(path: string | string[]): PermResult {
  const [result, setResult] = useState<PermResult>({
    canView: false, canEdit: false, canDelete: false, isAdmin: false, loading: true,
  })
  const key = Array.isArray(path) ? path.join('|') : path
  useEffect(() => {
    const compute = () => {
      const user = getActiveUserRecord()
      if (!user) {
        setResult({ canView: false, canEdit: false, canDelete: false, isAdmin: false, loading: false })
        return
      }
      if (isAdminUser(user)) {
        setResult({ canView: true, canEdit: true, canDelete: true, isAdmin: true, loading: false })
        return
      }
      if (user.role === 'party') {
        setResult({ canView: false, canEdit: false, canDelete: false, isAdmin: false, loading: false })
        return
      }
      // same matching as the server (lib/pageAccess.ts ↔ lib/access.ts hasPage)
      const perms = user.permissions || DEFAULT_USER_PERMISSIONS
      const a = pageAccess(perms.pages, key.split('|'), false)
      setResult({ canView: a.view, canEdit: a.edit, canDelete: a.delete, isAdmin: false, loading: false })
    }
    compute()
    window.addEventListener('dyeflow-db-updated', compute)
    window.addEventListener('storage', compute)
    return () => {
      window.removeEventListener('dyeflow-db-updated', compute)
      window.removeEventListener('storage', compute)
    }
  }, [key])
  return result
}

export function useSupervisorFilter(): string | null {
  const [filter, setFilter] = useState<string | null>(null)
  useEffect(() => {
    const compute = () => {
      const user = getActiveUserRecord()
      if (!user || isAdminUser(user)) { setFilter(null); return }
      const sf = user.permissions?.supervisorFilter || 'all'
      setFilter(sf === 'all' || !sf ? null : sf)
    }
    compute()
    window.addEventListener('dyeflow-db-updated', compute)
    window.addEventListener('storage', compute)
    return () => {
      window.removeEventListener('dyeflow-db-updated', compute)
      window.removeEventListener('storage', compute)
    }
  }, [])
  return filter
}
