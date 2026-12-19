'use client'

import { SubProdCell } from '@/components/SubProd'
import { BatchTextCell } from '@/components/BatchTextCell'
import MachineNav from '@/components/MachineNav'
import { withSubProd } from '@/lib/subProd'
import { batchMachineMap } from '@/lib/machineMap'
import React, { useEffect, useRef, useState } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { useParams, useRouter } from 'next/navigation'
import BatchCollaborationModal, { OpenGroup, GroupJoin } from '@/components/BatchCollaborationModal'
import { usePermission, useSupervisorFilter } from '@/lib/permissions'
import { AccessDenied } from '@/lib/AccessDenied'
import { buildHolidaySet, plannedDateForNumber, sundayOffFrom, scheduleDates, hoursSettingsFrom, HoursSettings, DEFAULT_HOURS, cleaningPlanFrom, isCleaningDay } from '@/lib/workdays'
import { todayIST } from '@/lib/istDate'
import { machinePaths } from '@/lib/pageAccess'
import { isBatchFinished } from '@/lib/batchStatus'
import { sameCode, canonicalCode, runsAloneSet } from '@/lib/processCodes'
import { collabBlockMessage } from '@/lib/collab'
import { markProcessDone, getCurrentUser } from '@/lib/db'
import { useIsMobile } from '@/lib/useIsMobile'
import MobileMachineSheet from '@/components/MobileMachineSheet'
import { buildShadeIndex, shadeOf, shadeRank } from '@/lib/shadeOf'
import { processDaysFrom, readyDate, routeOf, stepDone, ymdIndia } from '@/lib/datePlan'

// Shade of a colour: Setup → Shade Master (lib/shadeOf.ts), guessed from the name only when it is not there


const formatDate = (dateStr: string) => {
  if (!dateStr) return '-'
  try {
    const d = new Date(dateStr)
    const day = String(d.getDate()).padStart(2, '0')
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const year = d.getFullYear()
    return `${day}-${month}-${year}`
  } catch {
    return dateStr
  }
}

// Working days: lib/workdays.ts (holidays + "Sunday is a holiday" setting —
// the same rule the Date Calculator uses). 3 plan numbers per working day.
const getPlannedDateByNumber = (planNumber: number, baseDate: string, holidaySet: Set<string>): string =>
  plannedDateForNumber(planNumber, baseDate || todayIST(), holidaySet)

// Column definitions
// Machine sheet columns — NO. and PLANNED DATE first (numbering is what this sheet is for),
// STATUS last (pinned on the right). Widths are dragged per column and kept per machine.
const COLUMNS = [
  { key: 'planNumber', label: 'NO.', defaultWidth: 112, canHide: false },
  { key: 'plannedDate', label: 'PLANNED DATE', defaultWidth: 112, canHide: true },
  { key: 'batchId', label: 'BATCH ID', defaultWidth: 132, canHide: false },
  { key: 'subProdNo', label: 'SUB PROD NO.', defaultWidth: 104, canHide: true },
  { key: 'shadeType', label: 'SHADE', defaultWidth: 92, canHide: true },
  { key: 'timeStamp', label: 'TIME STAMP', defaultWidth: 96, canHide: true },
  { key: 'orderNo', label: 'ORDER NUMBER', defaultWidth: 108, canHide: true },
  { key: 'party', label: 'PARTY', defaultWidth: 120, canHide: true },
  { key: 'subParty', label: 'SUB PARTY', defaultWidth: 150, canHide: true },
  { key: 'salesPerson', label: 'SALES PERSON', defaultWidth: 110, canHide: true },
  { key: 'article', label: 'ARTICLE', defaultWidth: 170, canHide: true },
  { key: 'color', label: 'COLOR', defaultWidth: 130, canHide: true },
  { key: 'labNo', label: 'LAB NO.', defaultWidth: 92, canHide: true },
  { key: 'lotNo', label: 'LOT NO.', defaultWidth: 84, canHide: true },
  { key: 'challanNo', label: 'CHALLAN NO.', defaultWidth: 96, canHide: true },
  { key: 'kg', label: 'QTY (KG)', defaultWidth: 76, canHide: true },
  { key: 'qtyMtr', label: 'QTY (MTR.)', defaultWidth: 84, canHide: true },
  { key: 'noOfTaka', label: 'NO. OF TAKA', defaultWidth: 74, canHide: true },
  { key: 'typeOfFinish', label: 'TYPE OF FINISH', defaultWidth: 170, canHide: true },
  { key: 'typeOfPacking', label: 'TYPE OF PACKING', defaultWidth: 110, canHide: true },
  { key: 'remarks', label: 'REMARKS', defaultWidth: 180, canHide: true },
  { key: 'supervisor', label: 'SUPERVISOR', defaultWidth: 100, canHide: true },
  { key: 'processName', label: 'PROCESS NAME', defaultWidth: 104, canHide: true },
  { key: 'params', label: 'NOZZLE · PUMP · PRESS.', defaultWidth: 140, canHide: true },
  { key: 'bookNo', label: 'BOOK NO.', defaultWidth: 110, canHide: true },
  { key: 'planningNo', label: 'PLANNING NO.', defaultWidth: 120, canHide: true },
  { key: 'status', label: 'STATUS', defaultWidth: 132, canHide: true },
]
const WIDTHS_KEY = 'machine.widths.v3'   // { machineId: { columnKey: px } }


export default function MachinePage() {
  const params = useParams()
  const router = useRouter()
  const machineId = params.machineId as string

  // Permission guard — the sheet counts by its id OR its name slug (User
  // Management stores the slug; the menu links by id). Same rule as the server.
  const machinePath = `/machines/${machineId}`
  const [permPaths, setPermPaths] = useState<string[] | null>(null)
  useEffect(() => {
    let off = false
    fetch('/api/machines', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (off) return
      const m = (j.data || []).find((x: any) => x.id === machineId
        || (x.name || '').toLowerCase().replace(/[^a-z0-9]/g, '-') === machineId.toLowerCase()
        || (x.name || '').toLowerCase() === machineId.toLowerCase())
      setPermPaths(machinePaths(m, machineId))
    }).catch(() => { if (!off) setPermPaths([machinePath]) })
    return () => { off = true }
  }, [machineId, machinePath])
  const perm = usePermission(permPaths || [machinePath])
  const { canView, canEdit } = perm
  const permLoading = perm.loading || permPaths === null
  const supervisorFilter = useSupervisorFilter()
  
  const [machine, setMachine] = useState<any>(null)
  const [batches, setBatches] = useState<any[]>([])
  const [filters, setFilters] = useState<{ [key: string]: string }>({})
  const [shadeFilter, setShadeFilter] = useState<string>('all')
  const [filteredBatches, setFilteredBatches] = useState<any[]>([])
  const [columnWidths, setColumnWidths] = useState<{ [key: number]: number }>({})
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(new Set())
  const [showColumnMenu, setShowColumnMenu] = useState(false)
  // finished rows (this process done) are hidden unless asked for
  const [showDone, setShowDone] = useState(false)
  const isMobile = useIsMobile()
  const [rawBatches, setRawBatches] = useState<any[]>([])   // every batch — for the collab check
  const enterSaved = useRef<Set<string>>(new Set())          // Enter saved this cell — skip the blur save
  const autoRedated = useRef(false)                          // saved dates fixed once per visit
  
  // Batch Collaboration Modal state
  const [showCollabModal, setShowCollabModal] = useState(false)
  const [collabBatches, setCollabBatches] = useState<any[]>([])
  const [holidaySet, setHolidaySet] = useState<Set<string>>(new Set())
  const [hoursInfo, setHoursInfo] = useState<HoursSettings>(DEFAULT_HOURS)
  const [factory, setFactory] = useState<any>(null)            // Factory Settings (max batch load %, cleaning hours)
  // 🧹 cleaning due on this machine (api/machine-cleaning) — null = nothing due
  const [cleaning, setCleaning] = useState<{ due: { date: string; state: string } | null; hours: number | null; days: number[] } | null>(null)
  const [cleaningBusy, setCleaningBusy] = useState(false)
  const [joinFor, setJoinFor] = useState<OpenGroup | null>(null)   // ➕ Add to group popup
  const [joinBusy, setJoinBusy] = useState(false)
  const isAdmin = getCurrentUser()?.role === 'admin'
  // ── desktop look: tabs, search, wrap text, day bands, column widths ──
  const [tab, setTab] = useState<'waiting' | 'unnumbered' | 'numbered' | 'done'>('waiting')
  const [search, setSearch] = useState('')
  const pref = (k: string, d: boolean) => { try { const v = localStorage.getItem('machine.' + k); return v === null ? d : v === '1' } catch { return d } }
  const [wrap, setWrap] = useState<boolean>(() => pref('wrap', true))
  const [groupDay, setGroupDay] = useState<boolean>(() => pref('groupDay', true))
  const [filterRow, setFilterRow] = useState<boolean>(() => pref('filterRow', false))
  const setPref = (k: string, v: boolean, set: (v: boolean) => void) => { set(v); try { localStorage.setItem('machine.' + k, v ? '1' : '0') } catch {} }
  const [colsMenu, setColsMenu] = useState(false)
  const [moreMenu, setMoreMenu] = useState(false)
  const [widths, setWidths] = useState<Record<string, number>>({})
  const [resizing, setResizing] = useState<{ key: string; startX: number; startW: number } | null>(null)
  const colW = (c: { key: string; defaultWidth: number }) => widths[c.key] || c.defaultWidth
  const saveWidths = (w: Record<string, number>) => {
    try { const all = JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}'); all[machineId] = w; localStorage.setItem(WIDTHS_KEY, JSON.stringify(all)) } catch {}
  }
  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => setWidths(p => ({ ...p, [resizing.key]: Math.max(48, Math.round(resizing.startW + e.pageX - resizing.startX)) }))
    const onUp = () => { setResizing(null); setWidths(p => { saveWidths(p); return p }) }
    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); document.body.style.cursor = ''; document.body.style.userSelect = '' }
  }, [resizing])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!colsMenu && !moreMenu) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .mc-colsbtn, .mc-morebtn')) return
      setColsMenu(false); setMoreMenu(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [colsMenu, moreMenu])
  // where the batch is right now, as text (print, filter row)
  const statusText = (b: any) => b.reprocessedTo ? `Reprocessed → ${b.reprocessedTo}` : b.procDone ? 'Done' : b.faulty ? 'Faulty'
    : (b.status === 'hold' || b.orderHold) ? 'On hold' : b.current_process ? `${processNames[b.current_process] || b.current_process} sheet` : 'Not sent'
  const [processNames, setProcessNames] = useState<Record<string, string>>({})
  const [aloneCodes, setAloneCodes] = useState<Set<string>>(new Set(['S', 'S2', 'Wash']))   // Process Master "Runs alone"
  // Print: shrink the print table so all columns fit the page width (app/globals.css @media print)
  useEffect(() => {
    const fit = () => {
      const box = document.querySelector<HTMLElement>('.machine-sheet-page .print-only')
      const tbl = box?.querySelector<HTMLElement>('.print-table')
      if (!box || !tbl) return
      // measure the table at its natural width (it is display:none on screen)
      const prev = { display: box.style.display, position: box.style.position, visibility: box.style.visibility, zoom: box.style.zoom }
      box.style.zoom = '1'; box.style.display = 'block'; box.style.position = 'absolute'; box.style.visibility = 'hidden'
      const pageW = 277 * 96 / 25.4   // A4 landscape minus 2 × 10 mm margins, in CSS px
      const w = tbl.scrollWidth
      box.style.display = prev.display; box.style.position = prev.position; box.style.visibility = prev.visibility
      box.style.zoom = w > pageW ? String(Math.max(0.3, (pageW / w) * 0.98)) : '1'
    }
    const reset = () => { const box = document.querySelector<HTMLElement>('.machine-sheet-page .print-only'); if (box) box.style.zoom = '1' }
    ;(window as any).__dfFitPrint = fit
    window.addEventListener('beforeprint', fit); window.addEventListener('afterprint', reset)
    return () => { delete (window as any).__dfFitPrint; window.removeEventListener('beforeprint', fit); window.removeEventListener('afterprint', reset) }
  }, [])

  useEffect(() => {
    if (!permLoading && !canView) return
    loadData()  // now async — fires and forgets
    loadColumnWidths()
    loadHiddenColumns()
  }, [machineId, canView, permLoading])

  useEffect(() => {
    applyFilters()
  }, [batches, filters, shadeFilter, showDone])

  const loadHiddenColumns = () => {
    try {
      const stored = localStorage.getItem('dyeflow_hidden_columns')
      if (stored) {
        const state = JSON.parse(stored)
        const key = `machines::${machineId}`
        if (state[key]) {
          setHiddenColumns(new Set(state[key]))
        }
      }
    } catch (e) {
      console.error('Failed to load hidden columns:', e)
    }
  }

  const toggleColumnVisibility = (columnKey: string) => {
    const newHidden = new Set(hiddenColumns)
    if (newHidden.has(columnKey)) {
      newHidden.delete(columnKey)
    } else {
      newHidden.add(columnKey)
    }
    setHiddenColumns(newHidden)
    
    try {
      const stored = localStorage.getItem('dyeflow_hidden_columns')
      const state = stored ? JSON.parse(stored) : {}
      const key = `machines::${machineId}`
      state[key] = Array.from(newHidden)
      localStorage.setItem('dyeflow_hidden_columns', JSON.stringify(state))
    } catch (e) {
      console.error('Failed to save hidden columns:', e)
    }
  }

  const loadColumnWidths = () => {
    try { setWidths((JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}') || {})[machineId] || {}) } catch { setWidths({}) }
  }



  const loadData = async () => {
    try {
      // Fetch machine, batches, and orders from Supabase APIs
      const [machRes, batchRes, orderRes, procRes, holRes0, repairRes, factoryRes, shadeRes, durRes] = await Promise.all([
        fetch('/api/machines', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/batches', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/orders', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/processes', { cache: 'no-store' }).then(r => r.json()),
        fetch(`/api/holidays?machine_id=${machineId}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/repairing-orders', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/setup/settings?key=factory', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ value: null })),
        fetch('/api/shade-master', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/setup/settings?key=processDurations', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ value: [] })),
      ])
      // ⏱ Process Days (Date Calculator) — when a batch can reach this machine
      const { dayMap } = processDaysFrom(durRes?.value)
      const todayYMD = todayIST()
      // Build set of batch UUIDs in repairing_orders with status='pending' (not yet split)
      const repairPendingUUIDs = new Set(
        ((repairRes.data || []) as any[])
          .filter((r: any) => r.status === 'pending')
          .map((r: any) => r.batch_id)
          .filter(Boolean)
      )

      const machinesList: any[] = machRes.data  || []
      const allBatches:   any[] = batchRes.data  || []
      const allOrders:    any[] = orderRes.data  || []
      const processes:    any[] = procRes.data   || []
      const shadeIdx = buildShadeIndex(shadeRes?.data || [])   // Setup → Shade Master

      // Resolve machine from URL param (could be UUID or name-slug)
      const foundMachine = machinesList.find((m: any) => {
        if (m.id === machineId) return true
        const nameSlug = (m.name || '').toLowerCase().replace(/[^a-z0-9]/g, '-')
        const urlSlug  = machineId.toLowerCase()
        return nameSlug === urlSlug || m.name?.toLowerCase() === urlSlug
      })

      if (!foundMachine) { setMachine(null); return }

      // Holiday set (global + this machine's own, plus Sundays when the
      // factory setting says so) — lib/workdays.ts
      const holRes = foundMachine.id === machineId ? holRes0
        : await fetch(`/api/holidays?machine_id=${foundMachine.id}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] }))
      const newHolidaySet = buildHolidaySet(holRes.data || [], sundayOffFrom(factoryRes?.value))
      setHolidaySet(newHolidaySet)
      setMachine(foundMachine)
      setFactory(factoryRes?.value || null)
      fetch(`/api/machine-cleaning?machine_id=${foundMachine.id}`, { cache: 'no-store' }).then(r => r.json())
        .then(c => setCleaning(c?.ok ? { due: c.due || null, hours: c.hours ?? null, days: c.days || [] } : null)).catch(() => {})

      // Build order lookup
      const oMap: Record<string, any> = {}
      for (const o of allOrders) oMap[o.id] = o

      // Build process name lookup
      const procMap: Record<string, string> = {}
      for (const p of processes) procMap[p.code] = p.name || p.code
      setProcessNames(procMap)
      // SCQ / Washing: run alone, colour does not matter (Process Master "Runs alone")
      const alone = runsAloneSet(processes)
      setAloneCodes(alone)

      // Filter batches that belong to this machine.
      // KEY RULE: if machine handles MULTIPLE processes (e.g. SCQ + Dyeing),
      // the batch appears ONCE PER PROCESS on this machine sheet.
      const MACHINE_REQUIRED = ['S', 'D', 'S2', 'Add', 'Lev', 'Fix', 'Wash', 'Rc']
      const machineBatches: any[] = []

      for (const b of allBatches) {
        // Skip repairing batches not yet split/full-split, and written-off
        // ones (finished — they must not take a plan number or a day slot)
        // (a reprocessed original stays, as a done row with its plan number)
        if (b.status === 'repairing' || b.status === 'written-off') continue
        if (repairPendingUUIDs.has(b.id)) continue

        const o = oMap[b.order_id] || {}
        const processRoute: string[] = (b.process_route?.length ? b.process_route : null)
          || (o.process_route?.length ? o.process_route : null) || []
        const sh = shadeOf(o.color || '', shadeIdx)
        const shadeType = sh.shade

        // Which processes of THIS batch run on THIS machine — from the batch's
        // own machine-per-process map (lib/machineMap.ts). A batch whose D runs
        // on another machine now shows its D row on that machine's sheet.
        const pmMap = batchMachineMap(b, o)
        const machineProcessCodes: string[] = Object.entries(pmMap)
          .filter(([, mid]) => mid === foundMachine.id)
          .map(([code]) => code)
          .sort((a, c) => processRoute.indexOf(a) - processRoute.indexOf(c))

        // Fallback (no machine processes known at all): the batch's own machine
        if (machineProcessCodes.length === 0) {
          if (b.machine_id !== foundMachine.id || Object.keys(pmMap).length) continue
          const fallback = b.current_process
            || processRoute.find((c: string) => MACHINE_REQUIRED.includes(c))
            || ''
          if (fallback) machineProcessCodes.push(fallback)
        }

        // Create one row per process (SCQ → row1, Dyeing → row2 for same batch)
        for (const displayProcess of machineProcessCodes) {
          const processName = displayProcess ? (procMap[displayProcess] || displayProcess) : '-'
          // this row's process is finished (✓ Done or FOB, or the batch is past it,
          // or the whole batch is finished) → a "done" row, it leaves Waiting
          const route = routeOf(b, o)
          const procDone = isBatchFinished(b) || stepDone(b, route, displayProcess)
          const bpHere = (b.batch_processes || []).find((bp: any) => sameCode(bp.process_code, displayProcess))
          // the earliest day it can be here: earlier steps not done + their Process Days
          const ready = procDone ? { date: '', after: [] as string[] } : readyDate(b, o, displayProcess, dayMap, newHolidaySet, todayYMD)
          // the batch is running at THIS process right now → it can be marked Done here
          const atThisProcess = !procDone && sameCode(b.current_process, displayProcess)
            && b.status === 'in-process' && !b.is_faulty
          machineBatches.push({
            procDone,
            procFob:        bpHere?.status === 'fob',
            procFaulty:     bpHere?.status === 'faulty',   // marked Faulty at this step — its slot is free
            doneAt:         bpHere?.done_at ? ymdIndia(bpHere.done_at) : '',
            readyDate:      ready.after.length ? ready.date : '',
            readyAfter:     ready.after,
            heldRow:        o.status === 'hold' || b.status === 'hold',
            alone:          alone.has(canonicalCode(displayProcess)),
            atThisProcess,
            // order on hold → no plan number, not offered in Run Numbering
            orderHold:      o.status === 'hold',
            // only Done / Faulty are known (nobody marks loading): a group stays open until then
            procStarted:    (b.batch_processes || []).some((bp: any) => sameCode(bp.process_code, displayProcess) && bp.status && bp.status !== 'pending')
              || (!!b.is_faulty && sameCode(b.current_process, displayProcess)),
            // machine settings saved by Auto Split (nozzle / pump rpm / pressure)
            params:         b.process_params && b.process_params.nozzle
              ? `${b.process_params.nozzle} · ${b.process_params.pumpRpm ?? '-'} rpm · ${b.process_params.pressure ?? '-'}`
              : '',
            current_process: b.current_process,
            rowKey:         `${b.batch_id}-${displayProcess}`,   // unique per process
            batchId:        b.batch_id,
            subProdNo:      b.sub_prod_no || '',
            reprocessedTo:  b.status === 'reprocessed' ? (b.reprocessed_to || '') : '',
            bookNo:         b.book_no || '',
            planningNo:     b.planning_no || '',
            id:             b.id,
            kg:             b.kg,
            mtr:            b.mtr,
            taka:           b.taka,
            status:         b.status || 'pending',
            currentProcess: displayProcess,
            // CRITICAL: read ONLY from byProcess[process] — never fall back to top-level planNumber
            // Fallback causes both SCQ and Dyeing rows to show the same number
            planNumber:     b.date_calc_plan?.byProcess?.[displayProcess] ?? null,
            // plannedDate also per-process: read from byProcessDates[processCode] if exists
            plannedDate_db: b.date_calc_plan?.byProcessDates?.[displayProcess] || '',
            date_calc_plan_raw: b.date_calc_plan || null,
            faulty:         b.is_faulty || false,
            orderId:        b.order_id,
            processRoute,
            orderNo:        o.order_number   || '-',
            timeStamp:      o.created_at     || '',
            party:          o.party          || '-',
            subParty:       o.sub_party      || '-',
            salesPerson:    o.sales_person   || '-',
            article:        o.article        || '-',
            color:          o.color          || '-',
            labNo:          o.lab_no         || '-',
            lotNo:          o.lot_no         || '-',
            challanNo:      o.challan_no     || '-',
            qtyMtr:         b.mtr            || o.qty_mtr    || '',
            noOfTaka:       b.taka           || o.no_of_taka || '',
            typeOfFinish:   o.type_of_finish  || '-',
            typeOfPacking:  o.type_of_packing || '-',
            remarks:        o.remarks        || '',
            supervisor:     o.supervisors?.name || '-',
            processName,
            // RULE: no plan number = no date. Date recalculates on every load using latest holidays.
            // If a holiday is added/removed, just refresh the page - all dates update automatically.
            plannedDate:    '',   // filled below from scheduleDates (hours per process)
            displayProcess,
            shadeType,
            shadeMasterType: shadeType,
            shadeGuess:     sh.guess,     // not in Shade Master — guessed from the colour name
          })
        }
      }

      // Planned dates: every numbered row on this machine, in number order,
      // filling each working day by hours (lib/workdays.ts scheduleDates)
      {
        // ⏱ this machine's own hours win over Process Master (Machine Master)
        const hs = hoursSettingsFrom(factoryRes?.value, processes, foundMachine.hours_by_code)
        setHoursInfo(hs)
        const baseDate = foundMachine?.numbering_base_date?.slice(0, 10) || todayIST()
        // numbers in order; a number not ready yet waits for its ready day and the
        // ready ones move up; nothing before today. Done rows keep their saved date.
        const open = machineBatches.filter(r => r.planNumber > 0 && !r.procDone)
        const dates = scheduleDates(open.map(r => ({ num: r.planNumber, code: r.displayProcess, ready: r.readyDate || undefined })),
          baseDate, newHolidaySet, hs, cleaningPlanFrom(foundMachine, factoryRes?.value), todayYMD)   // 🧹 cleaning hours come off that day
        for (const r of machineBatches)
          r.plannedDate = !(r.planNumber > 0) ? '' : r.procDone ? (r.plannedDate_db || '') : (dates.get(r.planNumber) || '')
        // the saved dates (Date Calculator, Orders) follow once per visit
        if (canEdit && !autoRedated.current && open.some(r => r.plannedDate && r.plannedDate !== r.plannedDate_db)) {
          autoRedated.current = true
          fetch('/api/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'redate_machine', machine_id: foundMachine.id }) }).catch(() => {})
        }
      }
      setBatches(machineBatches)
      setRawBatches(allBatches)
    } catch (err) {
      console.error('Machine page loadData error:', err)
    }
  }
  useAutoRefresh(() => loadData(), { enabled: !permLoading && canView })   // Factory Settings interval, plus when the tab comes back

  // ── Plan numbers are saved by the server (action 'plan_numbers'): it works
  // out each planned date and merges the number into the batch's plan in the
  // database, so two pages saving at once never undo each other.
  const savePlanNumbers = async (body: Record<string, any>): Promise<{ ok: boolean; plans: Record<string, any>; error?: string }> => {
    if (!machine?.id) return { ok: false, plans: {}, error: 'Machine not loaded' }
    const res = await fetch('/api/batches', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'plan_numbers', machine_id: machine.id, ...body }),
    }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    return { ok: !!res.ok, plans: res.plans || {}, error: res.error }
  }

  // Anchor dates for the Date Calculator (batch_date_plans) from the saved plans
  const saveAnchors = async (plans: Record<string, any>) => {
    await Promise.all(Object.entries(plans).map(([uuid, plan]: [string, any]) => {
      const batchRow = batches.find(b => b.id === uuid)
      const anchors: Record<string, string> = {}
      for (const [code, isoDate] of Object.entries(plan?.byProcessDates || {})) {
        if (isoDate) anchors[code] = String(isoDate).slice(0, 10)
      }
      if (!batchRow || !Object.keys(anchors).length) return null
      return fetch('/api/date-plans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_anchors', batch_id: uuid, batch_id_str: batchRow.batchId, anchors }),
      }).catch(() => {})
    }))
  }

  const updatePlanNumber = async (batchUUID: string, processCode: string, value: string, _existingPlan: any) => {
    const n = parseInt(value, 10)
    const planNum = (!n || n < 1) ? null : n
    const r = await savePlanNumbers({ set: [{ batch: batchUUID, code: processCode, num: planNum }] })
    if (!r.ok) { alert('Plan number not saved: ' + (r.error || 'Unknown error')); loadData(); return }
    if (planNum) await saveAnchors(r.plans)
    loadData()
  }

  // Ticking "Faulty" raises a proper faulty record at the batch's current
  // process (same as the FMS page). A faulty batch is cleared on the Faulty
  // page (Mark OK / Reprocess), not by unticking here.
  // Done on the machine sheet = the same server step as Done on the FMS page
  // (process_done): only for a batch running at this row's process, and only
  // when its collab partners have arrived too.
  const handleDone = async (row: any) => {
    const raw = rawBatches.find(b => b.id === row.id)
    if (!raw || !sameCode(raw.current_process, row.currentProcess) || raw.status !== 'in-process') {
      alert(`${row.batchId} is not running at ${row.currentProcess} any more — refresh the page.`); loadData(); return
    }
    const block = collabBlockMessage(raw, row.currentProcess, rawBatches)
    if (block) { alert(block); return }
    if (!confirm(`Mark ${row.batchId} done in ${row.currentProcess}?`)) return
    const { error, next_process } = await markProcessDone(row.id, row.currentProcess)
    if (error) alert('Not marked done: ' + error)
    else if (next_process) alert(`✓ ${row.batchId} → ${next_process}`)
    loadData()
  }

  const toggleFaulty = async (batchId: string, _orderId: string, currentFaulty: boolean) => {
    if (currentFaulty) { alert('This batch is faulty — clear it on the Faulty page (Mark OK or Reprocess).'); return }
    const row = batches.find(b => b.id === batchId)
    const fresh = await fetch(`/api/batches?id=${batchId}`, { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    const cur = fresh?.data?.[0]
    if (!cur?.current_process || cur.status !== 'in-process') {
      alert(`${row?.batchId || 'This batch'} is not running at a process right now — it can't be marked faulty here.`); return
    }
    const reason = prompt(`Mark ${cur.batch_id} faulty at ${cur.current_process}? Enter the fault:`)
    if (!reason || !reason.trim()) return
    const res = await fetch('/api/batches', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_faulty', batch_id: batchId, process_code: cur.current_process,
        faulty_type: reason.trim(), faulty_kg: parseFloat(cur.kg) || 0 }),
    }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!res.ok) alert('Error: ' + res.error)
    loadData()
  }

  // Handle collaboration confirmation — saves to Supabase
  // Plan numbers are stored PER PROCESS: date_calc_plan = { planNumber: N, byProcess: { S: N1, D: N2 } }
  // This way SCQ and Dyeing rows for the same batch get independent plan numbers
  const handleCollaborationConfirm = async (
    collabGroups: any[],
    skipBatchIds: string[],
    joinsIn: GroupJoin[] = [],
    anyColour = false
  ) => {
    // Each group (collab) gets ONE number, then every other unnumbered row its
    // own — the numbers themselves are handed out by the server while this
    // machine is locked (the next free ones after the highest on this machine).
    const rowFor = (key: string) => batches.find(b => b.rowKey === key || b.batchId === key)
    const groups: { batch: string; code: string }[][] = []
    const used = new Set<string>()
    // collab top-up: these batches take the number of an open group
    const join: { batch: string; code: string; num: number }[] = []
    for (const j of joinsIn) {
      const row = rowFor(j.batchId)
      if (!row || used.has(row.rowKey)) continue
      used.add(row.rowKey); join.push({ batch: row.id, code: row.currentProcess, num: j.num })
    }
    // Numbers go in the order the popup shows (Run Numbering's shade cycle):
    // a collab group takes its number where its first batch stands
    const groupOf = new Map<string, any>()
    for (const group of collabGroups) for (const item of group.batches || []) { const row = rowFor(item.batchId); if (row) groupOf.set(row.rowKey, group) }
    const order = [...collabBatches, ...batches.filter(b => !collabBatches.some(c => c.rowKey === b.rowKey))]
    for (const b of order) {
      if (used.has(b.rowKey)) continue
      const group = groupOf.get(b.rowKey)
      if (group) {
        const g: { batch: string; code: string }[] = []
        for (const item of group.batches || []) {
          const row = rowFor(item.batchId)
          if (!row || used.has(row.rowKey)) continue
          used.add(row.rowKey); g.push({ batch: row.id, code: row.currentProcess })
        }
        if (g.length) groups.push(g)
        continue
      }
      if (b.planNumber || b.procDone || b.orderHold || b.heldRow) continue
      if (skipBatchIds.includes(b.rowKey) || skipBatchIds.includes(b.batchId)) continue
      used.add(b.rowKey); groups.push([{ batch: b.id, code: b.currentProcess }])
    }
    const members = batches.filter(b => b.currentProcess).map(b => ({ batch: b.id, code: b.currentProcess }))
    const r = await savePlanNumbers({ auto: { members, groups }, join, any_colour: anyColour })
    if (!r.ok) alert('Numbering not saved: ' + (r.error || 'Unknown error'))
    else await saveAnchors(r.plans)

    await loadData()
    setShowCollabModal(false)
  }

  const runNumbering = () => {
    // batches of an order on hold are never numbered
    const unnumbered = batches.filter(b => !b.planNumber && !b.procDone && !b.orderHold && !b.heldRow)
    if (unnumbered.length === 0) { alert('No batches to number'); return }

    // Sort by shade type (Light → Medium → Dark → Extra Dark) before opening modal
    // This ensures Run Numbering assigns numbers in shade sequence
    // the shade cycle goes on from the last numbered shade step (SCQ / Washing colours don't count)
    const maxExisting = Math.max(0, ...batches.filter(b => !b.alone).map(b => b.planNumber || 0))
    const lastNumberedBatch = maxExisting > 0 ? batches.find(b => !b.alone && b.planNumber === maxExisting) : undefined
    const lastShadeRank = lastNumberedBatch ? shadeRank(lastNumberedBatch.shadeType) : 1
    const shadeCycle = [1, 2, 3, 4]
    const circularWeight = (rank: number) => {
      if (!shadeCycle.includes(rank)) return 99
      const startIdx = Math.max(0, shadeCycle.indexOf(lastShadeRank))
      const idx = shadeCycle.indexOf(rank)
      return (idx - startIdx + shadeCycle.length) % shadeCycle.length
    }

    const sorted = [...unnumbered].sort((a, b) => {
      // Primary: shade sequence (circular from last numbered shade)
      const shadeDiff = circularWeight(shadeRank(a.shadeType)) - circularWeight(shadeRank(b.shadeType))
      if (shadeDiff !== 0) return shadeDiff
      // same shade → the same colour together
      const colDiff = String(a.color || '').trim().toUpperCase().localeCompare(String(b.color || '').trim().toUpperCase())
      if (colDiff !== 0) return colDiff
      // Secondary: same shade → group by process (SCQ before Dyeing within same shade)
      const procA = a.currentProcess || ''
      const procB = b.currentProcess || ''
      if (procA !== procB) return procA.localeCompare(procB)
      // Tertiary: by batch id
      return (a.batchId || '').localeCompare(b.batchId || '')
    })

    // SCQ / Washing ("Runs alone"): in the order the batches came, each alone,
    // colour not looked at. The other steps (Dyeing …) keep the shade order
    // above, in their own places of that list.
    const came = [...unnumbered].sort((a, b) => String(a.timeStamp || '').localeCompare(String(b.timeStamp || ''))
      || String(a.batchId || '').localeCompare(String(b.batchId || ''), undefined, { numeric: true })
      || (a.processRoute || []).indexOf(a.currentProcess) - (b.processRoute || []).indexOf(b.currentProcess))
    const shadeRows = sorted.filter(r => !r.alone)
    let k = 0
    const order = came.map(r => r.alone ? r : shadeRows[k++])

    setCollabBatches(order)
    setShowCollabModal(true)
  }

  const clearNumbering = async () => {
    if (!confirm('Are you sure you want to clear all plan numbers for this machine?')) return
    // Only the numbers of THIS machine's processes are removed (one server
    // step) — a batch numbered on another machine keeps that number.
    const set = batches.filter(b => b.planNumber && b.currentProcess)
      .map(b => ({ batch: b.id, code: b.currentProcess, num: null }))
    if (!set.length) { alert('Nothing to clear.'); return }
    const r = await savePlanNumbers({ set })
    await loadData()
    alert(r.ok ? '✅ Numbering cleared for this machine' : '⚠ Not cleared: ' + (r.error || 'Unknown error'))
  }

  const applyFilters = () => {
    let filtered = showDone ? [...batches] : batches.filter(b => !b.procDone)
    
    if (shadeFilter !== 'all') {
      filtered = filtered.filter(b => b.shadeType.toLowerCase() === shadeFilter.toLowerCase())
    }
    
    Object.keys(filters).forEach(key => {
      const filterValue = filters[key].toLowerCase().trim()
      if (filterValue) {
        filtered = filtered.filter(batch => {
          const value = String(batch[key] || '').toLowerCase()
          return value.includes(filterValue)
        })
      }
    })
    
    setFilteredBatches(filtered)
  }

  const handleFilterChange = (column: string, value: string) => {
    setFilters(prev => ({ ...prev, [column]: value }))
  }

  const getStatusBadge = (status: string) => {
    const badges: any = {
      new: { bg: '#DBEAFE', color: '#1E40AF', label: 'New' },
      pending: { bg: '#FEF3C7', color: '#92400E', label: 'Pending' },
      'in-process': { bg: '#DBEAFE', color: '#1E40AF', label: 'In Process' },
      done: { bg: '#D1FAE5', color: '#065F46', label: 'Done' }
    }
    const badge = badges[status] || { bg: '#F3F4F6', color: '#6B7280', label: status }
    return (
      <span style={{
        padding: '4px 10px',
        borderRadius: '4px',
        fontSize: '11px',
        fontWeight: 600,
        background: badge.bg,
        color: badge.color,
        whiteSpace: 'nowrap'
      }}>
        {badge.label}
      </span>
    )
  }



  const visibleColumns = COLUMNS.filter(col => !hiddenColumns.has(col.key))

  if (permLoading) return <div className="content"><div className="card"><div style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}>Loading…</div></div></div>
  if (!canView) return <AccessDenied pageName={machine?.name || machineId} />

  if (!machine) {
    return (
      <div className="content">
        <div className="card">
          <div className="empty-state" style={{ padding: '60px' }}>
            <div style={{ fontSize: '36px', marginBottom: '10px' }}>🏭</div>
            <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '6px' }}>
              Machine Not Found
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginBottom: '20px' }}>
              Machine ID "{machineId}" does not exist.
            </div>
            <button className="primary" onClick={() => router.push('/machines')}>
              ← Back to All Machines
            </button>
          </div>
        </div>
      </div>
    )
  }

  const totalBatches = batches.length
  const activeBatches = batches.filter(b => !b.procDone).length
  const numberedBatches = batches.filter(b => b.planNumber && b.planNumber > 0).length
  const unnumberedBatches = batches.filter(b => !b.procDone && !b.orderHold && !b.heldRow && !(b.planNumber > 0)).length

  // ── Open groups (collab top-up): numbered rows of one process + number that
  // are not done / faulty yet and are under Factory Settings → Max batch load %
  const loadPct = parseFloat(factory?.maxLoadPct) || 80
  const groupCap = Math.round((parseFloat(machine.capacity) || 0) * loadPct) / 100
  const openGroups: OpenGroup[] = (() => {
    const m = new Map<string, any[]>()
    for (const r of batches) if (r.planNumber > 0 && r.currentProcess) {
      const k = `${r.planNumber}|${r.currentProcess}`
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(r)
    }
    const out: OpenGroup[] = []
    for (const rows of m.values()) {
      if (rows.some(r => r.procDone || r.procStarted || r.alone)) continue   // SCQ / Washing run alone
      const kg = rows.reduce((t, r) => t + (parseFloat(r.kg) || 0), 0)
      if (groupCap > 0 && kg >= groupCap - 1e-6) continue
      out.push({ num: rows[0].planNumber, code: rows[0].currentProcess, processName: rows[0].processName, color: rows[0].color,
        kg: Math.round(kg * 100) / 100, plannedDate: rows[0].plannedDate || '',
        members: rows.map(r => ({ label: withSubProd(r.batchId, r.subProdNo), kg: parseFloat(r.kg) || 0 })) })
    }
    return out.sort((a, b) => a.num - b.num)
  })()
  // ➕ on the sheet only for a group that a waiting batch can join now:
  // not numbered, not on hold, same process, same colour, fits the room left
  const sameCol = (a: string, b: string) => (a || '').trim().toUpperCase() === (b || '').trim().toUpperCase()
  const joinable = (g: OpenGroup) => batches.some(r => !(r.planNumber > 0) && !r.procDone && !r.orderHold && !r.heldRow
    && sameCode(r.currentProcess, g.code) && sameCol(r.color, g.color) && (parseFloat(r.kg) || 0) <= groupCap - g.kg + 1e-6)
  const openByKey = new Map(openGroups.filter(joinable).map(g => [`${g.num}|${g.code}`, g]))
  const today = todayIST()
  const sameColour = (a: string, b: string) => (a || '').trim().toUpperCase() === (b || '').trim().toUpperCase()

  // ➕ Add to group (on a numbered row): a waiting batch joins this number
  const joinGroup = async (g: OpenGroup, row: any) => {
    const other = !sameColour(row.color, g.color)
    if (other && !isAdmin) { alert(`Only ${g.color} can join #${g.num}.`); return }
    if (other && !confirm(`${row.batchId} is ${row.color}, #${g.num} is ${g.color}. Add it anyway (admin)?`)) return
    if (g.plannedDate && g.plannedDate <= today && !confirm(`#${g.num} was planned for ${formatDate(g.plannedDate)}.\nMake sure it hasn't gone into the machine yet.\n\nAdd anyway?`)) return
    setJoinBusy(true)
    try {
      const r = await savePlanNumbers({ join: [{ batch: row.id, code: row.currentProcess, num: g.num }], any_colour: other })
      if (!r.ok) { alert('Not added: ' + (r.error || 'Unknown error')); return }
      await saveAnchors(r.plans)
      setJoinFor(null)
      await loadData()
    } finally { setJoinBusy(false) }
  }

  // 🧹 Cleaning done
  const markCleaningDone = async () => {
    if (!cleaning?.due) return
    if (!confirm(`Mark cleaning of ${machine.name} done (for ${formatDate(cleaning.due.date)})?`)) return
    setCleaningBusy(true)
    try {
      const r = await fetch('/api/machine-cleaning', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'done', machine_id: machine.id, due_date: cleaning.due.date,
          last_plan_no: Math.max(0, ...batches.map(b => b.planNumber || 0)) }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert('Not saved: ' + (r.error || 'Unknown error')); return }
      setCleaning(c => c ? { ...c, due: null } : c)
    } finally { setCleaningBusy(false) }
  }
  const cleaningBanner = cleaning?.due ? (
    <div style={{ marginBottom: 12, padding: '12px 16px', borderRadius: 10, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
      background: cleaning.due.state === 'today' ? '#FEF3C7' : '#FEE2E2', border: `1px solid ${cleaning.due.state === 'today' ? '#F59E0B' : '#F87171'}` }}>
      <div style={{ fontSize: 22 }}>🧹</div>
      <div style={{ flex: 1, minWidth: 220 }}>
        <div style={{ fontWeight: 800, fontSize: 14, color: cleaning.due.state === 'today' ? '#92400E' : '#991B1B' }}>
          {cleaning.due.state === 'today' ? `Cleaning due today — ${formatDate(cleaning.due.date)}` : `Cleaning overdue since ${formatDate(cleaning.due.date)}`}
          {cleaning.hours != null ? ` · takes ${cleaning.hours} h` : ''}
        </div>
        <div style={{ fontSize: 12, color: cleaning.due.state === 'today' ? '#92400E' : '#991B1B' }}>
          The cleaning hours are taken out of that day's plan. Last plan number on this machine: <b>#{Math.max(0, ...batches.map(b => b.planNumber || 0))}</b>.
        </div>
      </div>
      {canEdit && <button onClick={markCleaningDone} disabled={cleaningBusy}
        style={{ padding: '8px 16px', fontSize: 13, fontWeight: 700, border: 'none', borderRadius: 6, background: '#16A34A', color: 'white', cursor: 'pointer' }}>
        {cleaningBusy ? 'Saving…' : '✓ Cleaning done'}</button>}
    </div>
  ) : null

  // ➕ Add to group popup
  const joinPopup = joinFor ? (() => {
    const g = joinFor
    const room = Math.max(0, groupCap - g.kg)
    const cands = batches.filter(r => !r.planNumber && !r.procDone && !r.orderHold && !r.heldRow && sameCode(r.currentProcess, g.code))
    return (
      <div onClick={() => !joinBusy && setJoinFor(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, width: '100%', maxWidth: 560, maxHeight: '85vh', overflow: 'auto', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.15)' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>➕ Add to group #{g.num} · {g.processName} · {g.color}</div>
              <div style={{ fontSize: 12, color: '#718096', marginTop: 2 }}>{g.members.map(m => `${m.label} ${m.kg} Kg`).join(' · ')}</div>
              <div style={{ fontSize: 12, marginTop: 4 }}><b>{g.kg} / {groupCap} Kg</b> ({loadPct} % of {machine.capacity} Kg) · room <b>{room.toFixed(1)} Kg</b>{g.plannedDate ? ` · planned ${formatDate(g.plannedDate)}` : ''}</div>
            </div>
            <button onClick={() => setJoinFor(null)} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#718096' }}>×</button>
          </div>
          <div style={{ padding: 12 }}>
            {cands.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: '#94A3B8', fontSize: 13 }}>No waiting {g.processName} batch without a number on this machine.</div>}
            {cands.map(r => {
              const kg = parseFloat(r.kg) || 0
              const fits = kg <= room + 1e-6
              const colourOk = sameColour(r.color, g.color)
              const can = fits && (colourOk || isAdmin)
              return (
                <div key={r.rowKey} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', border: '1px solid #E2E8F0', borderRadius: 8, marginBottom: 6, opacity: can ? 1 : 0.55 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 12 }}>{withSubProd(r.batchId, r.subProdNo)}</div>
                    <div style={{ fontSize: 11, color: '#718096' }}>{r.color} · {r.orderNo} · {kg} Kg</div>
                    {!fits && <div style={{ fontSize: 10, color: '#B91C1C' }}>too heavy — {(g.kg + kg).toFixed(1)} Kg is over {groupCap} Kg</div>}
                    {fits && !colourOk && <div style={{ fontSize: 10, color: '#92400E' }}>different colour{isAdmin ? ' — admin can still add' : ''}</div>}
                  </div>
                  <button disabled={!can || joinBusy} onClick={() => joinGroup(g, r)}
                    style={{ padding: '5px 12px', fontSize: 12, fontWeight: 700, border: 'none', borderRadius: 6, background: can ? '#2563EB' : '#CBD5E0', color: 'white', cursor: can ? 'pointer' : 'not-allowed' }}>
                    {joinBusy ? '…' : 'Add'}</button>
                </div>
              )
            })}
            {g.plannedDate && g.plannedDate <= today && <div style={{ fontSize: 11, color: '#B45309', marginTop: 4 }}>⚠ #{g.num} was planned for {formatDate(g.plannedDate)} — make sure it hasn't gone into the machine yet.</div>}
          </div>
        </div>
      </div>
    )
  })() : null
  const modalExtra = { loadPct, openGroups, isAdmin, todayYMD: today }
  const doneRows = batches.filter(b => b.procDone).length

  // ── Phone: card layout, same data and actions (components/MobileMachineSheet.tsx)
  if (isMobile) {
    return (
      <>
        {cleaningBanner && <div style={{ padding: '10px 10px 0' }}>{cleaningBanner}</div>}
        <MobileMachineSheet machine={machine} rows={filteredBatches} canEdit={canEdit}
          shadeFilter={shadeFilter} setShadeFilter={setShadeFilter} showDone={showDone} setShowDone={setShowDone}
          counts={{ total: totalBatches, active: activeBatches, numbered: numberedBatches, unnumbered: unnumberedBatches, done: doneRows }}
          onPlanNumber={(row, v) => updatePlanNumber(row.id, row.currentProcess, v, row.date_calc_plan_raw)}
          onDone={handleDone} onFaulty={row => toggleFaulty(row.id, row.orderId, row.faulty || false)}
          onRunNumbering={runNumbering} onRefresh={loadData} />
        <BatchCollaborationModal
          isOpen={showCollabModal}
          onClose={() => setShowCollabModal(false)}
          availableBatches={collabBatches.map(b => ({
            batchId: b.rowKey || b.batchId, batchIdLabel: withSubProd(b.batchId, b.subProdNo), orderNumber: b.orderNo, orderId: b.orderId,
            color: b.color, processCode: b.currentProcess, processName: b.processName, kg: parseFloat(b.kg) || 0, alone: !!b.alone, type: b.type, note: b.note || '' }))}
          machineCapacity={machine?.capacity || 500}
          machineName={machine?.name || machineId}
          onConfirm={handleCollaborationConfirm}
          {...modalExtra}
        />
        {joinPopup}
      </>
    )
  }

  // ── Desktop (new look): one scroll area (the table), tabs, day bands ─────
  const kgOf = (r: any) => parseFloat(r.kg) || 0
  const activeRows = batches.filter(b => !b.procDone && !b.heldRow)
  const weekAgo = (() => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().slice(0, 10) })()
  const kpiNumbered = activeRows.filter(b => b.planNumber > 0)
  const kpiUnnumbered = activeRows.filter(b => !(b.planNumber > 0))
  const busyUntil = kpiNumbered.reduce((m, r) => (r.plannedDate && r.plannedDate > m ? r.plannedDate : m), '')
  const q = search.trim().toLowerCase()
  const SEARCH_KEYS = ['batchId', 'subProdNo', 'orderNo', 'party', 'subParty', 'article', 'color', 'lotNo', 'labNo', 'challanNo', 'supervisor']
  const baseRows = batches.filter(b => {
    if (shadeFilter !== 'all' && String(b.shadeType || '').toLowerCase() !== shadeFilter) return false
    if (q && !SEARCH_KEYS.some(k => String(b[k] ?? '').toLowerCase().includes(q))) return false
    for (const [k, v] of Object.entries(filters)) {
      const fv = String(v || '').trim().toLowerCase()
      if (fv && !String(k === 'status' ? statusText(b) : b[k] ?? '').toLowerCase().includes(fv)) return false
    }
    return true
  })
  // Done: the last 7 days (older ones by search) · held rows sit in their own band, not counted
  const inTab = (b: any, t: string) => t === 'done' ? !!b.procDone && (!!q || !b.doneAt || b.doneAt >= weekAgo)
    : b.procDone || b.heldRow ? false
    : t === 'numbered' ? b.planNumber > 0 : t === 'unnumbered' ? !(b.planNumber > 0) : true
  const heldRows = tab === 'done' ? [] : baseRows.filter(b => b.heldRow && !b.procDone)
  const tabCount = (t: string) => baseRows.filter(b => inTab(b, t)).length
  // plan order: numbered rows by number (then date), the rest after
  const deskRows = baseRows.filter(b => inTab(b, tab)).sort((a, b) =>
    ((a.planNumber > 0 ? 0 : 1) - (b.planNumber > 0 ? 0 : 1))
    // grouped by day: day order first (a ready number moves up into an earlier day), so each day shows once
    || (groupDay && a.planNumber > 0 && b.planNumber > 0 ? String(a.plannedDate || '9').localeCompare(String(b.plannedDate || '9')) : 0)
    || ((a.planNumber || 0) - (b.planNumber || 0))
    || String(a.batchId).localeCompare(String(b.batchId), undefined, { numeric: true }))
  // collab groups: the same number on the same process
  const groupSize = new Map<string, number>()
  for (const r of batches) if (r.planNumber > 0) { const k = `${r.planNumber}|${r.currentProcess}`; groupSize.set(k, (groupSize.get(k) || 0) + 1) }
  const cleanPlan = cleaningPlanFrom(machine, factory)
  const dayLabel = (ymd: string) => { const d = new Date(ymd + 'T00:00:00Z'); return `${d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })} ${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` }
  const bandFor = (rows: any[], key: string) => {
    if (key === 'none') {
      const kg = rows.reduce((t, r) => t + kgOf(r), 0)
      return <><b>⏳ Not numbered</b><span className="ord-tiny" style={{ marginLeft: 8 }}>{rows.length} batch{rows.length === 1 ? '' : 'es'} · {Math.round(kg).toLocaleString('en-IN')} kg{canEdit && tab !== 'done' ? ' — press 🔢 Run Numbering' : ''}</span></>
    }
    if (key === 'nodate') return <><b>📅 No date yet</b></>
    if (key === 'hold') return <><b>⏸ On hold ({rows.length})</b><span className="ord-tiny" style={{ marginLeft: 8 }}>not numbered, not counted — they come back when the order is released</span></>
    const nums = new Map<number, string>()
    for (const r of rows) if (r.planNumber > 0 && !nums.has(r.planNumber)) nums.set(r.planNumber, r.currentProcess)
    const hrs = [...nums.values()].reduce((t, c) => t + (hoursInfo.hoursByCode[c] || hoursInfo.defaultBatchHours), 0)
    const kg = rows.reduce((t, r) => t + kgOf(r), 0)
    const cl = isCleaningDay(cleanPlan, key, holidaySet)
    return <><b>📅 {dayLabel(key)}</b><span className="ord-tiny" style={{ marginLeft: 8 }}>
      {rows.length} batch{rows.length === 1 ? '' : 'es'}{nums.size !== rows.length ? ` · ${nums.size} number${nums.size === 1 ? '' : 's'}` : ''} · {Math.round(kg).toLocaleString('en-IN')} kg · {Math.round(hrs * 10) / 10} h
      {key < today && tab !== 'done' ? <b style={{ color: '#B91C1C' }}> · date passed</b> : null}</span>
      {cl && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: '#92400E' }}>🧹 cleaning {cleanPlan?.hours} h</span>}</>
  }
  // rows with their day bands
  const blocks: { key: string; rows: any[] }[] = []
  if (groupDay) {
    for (const r of deskRows) {
      const key = r.planNumber > 0 ? (r.plannedDate || 'nodate') : 'none'
      const last = blocks[blocks.length - 1]
      if (last && last.key === key) last.rows.push(r); else blocks.push({ key, rows: [r] })
    }
  } else blocks.push({ key: '', rows: deskRows })
  if (heldRows.length) blocks.push({ key: 'hold', rows: heldRows })
  const visCols = visibleColumns
  const tableW = visCols.reduce((t, c) => t + colW(c), 0)
  const activeColFilters = Object.values(filters).filter(v => String(v || '').trim()).length
  const machineNo = (() => { const m = (machine.name || '').match(/\d+$/); return m ? '#' + m[0] : (machine.name || 'M').substring(0, 2).toUpperCase() })()
  const hoursText = (() => {
    const codes = [...new Set(batches.map(b => b.displayProcess).filter(Boolean))] as string[]
    const own = machine.hours_by_code || {}
    const parts = codes.map(c => `${c} ${hoursInfo.hoursByCode[c] || hoursInfo.defaultBatchHours} h${parseFloat(own[c]) > 0 ? ' (this machine)' : ''}`)
    return parts.length ? parts.join(' · ') : `${hoursInfo.defaultBatchHours} h per batch`
  })()

  const renderCell = (col: typeof COLUMNS[number], batch: any, idx: number): React.ReactNode => {
    switch (col.key) {
      case 'planNumber': {
        const g = openByKey.get(`${batch.planNumber}|${batch.currentProcess}`)
        const inGroup = (groupSize.get(`${batch.planNumber}|${batch.currentProcess}`) || 0) > 1
        return <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="number" min="1"
              key={batch.rowKey + '-' + (batch.planNumber || 'empty')}
              defaultValue={batch.planNumber || ''}
              data-plan-idx={idx} data-batch-id={batch.id} data-process={batch.currentProcess}
              disabled={!canEdit || batch.procDone || (batch.orderHold && !batch.planNumber)}
              onBlur={(e) => {
                if (enterSaved.current.delete(batch.rowKey)) return
                const val = e.target.value
                if (val !== String(batch.planNumber || '')) updatePlanNumber(batch.id, batch.currentProcess, val, batch.date_calc_plan_raw)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                const val = (e.target as HTMLInputElement).value
                if (val !== String(batch.planNumber || '')) { enterSaved.current.add(batch.rowKey); updatePlanNumber(batch.id, batch.currentProcess, val, batch.date_calc_plan_raw) }
                const nextInput = document.querySelector<HTMLInputElement>(`input[data-plan-idx="${idx + 1}"]`)
                if (nextInput && !nextInput.disabled) { nextInput.focus(); nextInput.select() }
                enterSaved.current.delete(batch.rowKey)
              }}
              placeholder={batch.orderHold ? '⏸' : '—'}
              style={{ width: 46, padding: '3px 4px', fontSize: 13, fontWeight: 800, textAlign: 'center', borderRadius: 5,
                color: batch.planNumber ? '#047857' : '#94A3B8', border: `1px solid ${batch.planNumber ? '#10B981' : 'var(--border-medium)'}`, background: 'var(--bg-primary)' }} />
            {inGroup && <span title="Collab group — these batches share one number" style={{ color: '#7C3AED', fontWeight: 700 }}>⛓</span>}
            {canEdit && g && <button onClick={() => setJoinFor(g)} title={`➕ Add a waiting ${g.color} batch to #${g.num} — ${g.kg} / ${groupCap} Kg, room ${Math.max(0, groupCap - g.kg).toFixed(0)} kg`}
              style={{ padding: '1px 5px', fontSize: 10.5, fontWeight: 700, border: '1px solid #BFDBFE', borderRadius: 4, background: '#EFF6FF', color: '#1D4ED8', cursor: 'pointer', whiteSpace: 'nowrap' }}>
              ➕{Math.max(0, groupCap - g.kg).toFixed(0)}</button>}
          </div>
        </>
      }
      case 'plannedDate': {
        // ⏳ the earlier steps are not done yet → it can come here only from its ready day
        const wait = !batch.procDone && batch.readyDate && batch.readyDate > today
          ? <div className="ord-tiny" style={{ color: '#B45309', whiteSpace: 'normal' }} title="Earlier steps not done yet — counted with Process Days">
              ⏳ ready {batch.readyDate.slice(8, 10)}/{batch.readyDate.slice(5, 7)} — after {(batch.readyAfter || []).map((c: string) => processNames[c] || c).join(', ')}</div> : null
        return <>{batch.plannedDate
          ? <b style={{ color: batch.plannedDate < today && !batch.procDone ? '#B91C1C' : '#047857' }}>{formatDate(batch.plannedDate)}</b>
          : <span className="ord-nil">—</span>}{wait}</>
      }
      case 'batchId': return <b style={{ color: 'var(--accent)' }}>{batch.batchId}</b>
      case 'subProdNo': return <SubProdCell value={batch.subProdNo} />
      case 'bookNo': case 'planningNo': {
        const field = col.key === 'bookNo' ? 'book_no' : 'planning_no'
        return <BatchTextCell batchId={batch.id} field={field} value={batch[col.key]} canEdit={canEdit && !batch.procDone} width={Math.max(70, colW(col) - 20)}
          onSaved={v => setBatches(prev => prev.map(r => r.id === batch.id ? { ...r, [col.key]: v || '' } : r))} />
      }
      case 'shadeType': {
        const s = String(batch.shadeType || '')
        const dark = /dark/i.test(s)
        return <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
          background: /extra/i.test(s) ? '#111827' : dark ? '#374151' : /light/i.test(s) ? '#DBEAFE' : '#E0E7FF',
          color: dark ? '#fff' : /light/i.test(s) ? '#1E40AF' : '#3730A3' }}
          title={batch.shadeGuess ? `${batch.color} is not in Shade Master — shade guessed from the name. Add it in Setup → Shade Master.` : 'From Shade Master'}>
          {s || '—'}{batch.shadeGuess ? ' ?' : ''}</span>
      }
      case 'timeStamp': return batch.timeStamp ? formatDate(batch.timeStamp) : <span className="ord-nil">—</span>
      case 'color': return <b>{batch.color || '—'}</b>
      case 'subParty': return <span style={{ color: 'var(--text-secondary)' }}>{batch.subParty && batch.subParty !== '-' ? batch.subParty : '—'}</span>
      case 'kg': return <b>{batch.kg}</b>
      case 'processName': return <b style={{ color: '#2563EB' }}>{batch.processName || '—'}</b>
      case 'status': {
        const cur = batch.current_process
        const curName = cur ? (processNames[cur] || cur) : ''
        const pill = (bg: string, fg: string, text: string, href?: string) => href
          ? <a href={href} title={`Open the ${curName} sheet`} style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: bg, color: fg, textDecoration: 'none', whiteSpace: 'nowrap' }}>{text}</a>
          : <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: bg, color: fg, whiteSpace: 'nowrap' }}>{text}</span>
        return batch.reprocessedTo ? pill('#E5E7EB', '#4B5563', `⟳ Reprocessed → ${batch.reprocessedTo}`, `/batches/${encodeURIComponent(batch.reprocessedTo)}`)
          : batch.procFaulty ? pill('#FEE2E2', '#991B1B', '⚠ Faulty here — slot freed', '/faulty')
          : batch.procDone ? pill('#DCFCE7', '#166534', batch.procFob ? '✓ Done · FOB' : '✓ Done')
          : batch.faulty ? pill('#FEE2E2', '#991B1B', `⚠ Faulty${cur ? ` at ${curName}` : ''}`, cur ? `/fms/${encodeURIComponent(cur)}` : undefined)
          : batch.status === 'hold' || batch.orderHold ? pill('#F3F4F6', '#6B7280', '⏸ On hold')
          : cur ? pill(batch.atThisProcess ? '#DBEAFE' : '#EEF2FF', batch.atThisProcess ? '#1E40AF' : '#3730A3', `● ${curName} sheet`, `/fms/${encodeURIComponent(cur)}`)
          : pill('#FEF3C7', '#92400E', 'Not sent yet', '/first-process-batch')
      }
    }
    const v = batch[col.key]
    return v === null || v === undefined || v === '' || v === '-' ? <span className="ord-nil">—</span> : String(v)
  }

  return (
    <div className="content machine-sheet-page" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 42px)', padding: '12px 20px 0', overflow: 'hidden' }}>
      {/* Print view: only this is printed (app/globals.css @media print) — the rows and columns shown on screen */}
      <div className="print-only">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>{machine.name} — Machine Sheet</div>
          <div style={{ fontSize: 10, color: '#555' }}>
            Capacity {machine.capacity} Kg · {deskRows.length} rows · printed {new Date().toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
        <table className="print-table">
          <thead><tr>{visCols.map(col => <th key={col.key}>{col.label}</th>)}</tr></thead>
          <tbody>
            {deskRows.map(batch => (
              <tr key={batch.rowKey}>
                {visCols.map(col => {
                  let v: any = batch[col.key]
                  if (col.key === 'status') v = statusText(batch)
                  else if (col.key === 'timeStamp' || col.key === 'plannedDate') v = batch[col.key] ? formatDate(batch[col.key]) : ''
                  const wrapCell = ['typeOfFinish', 'typeOfPacking', 'remarks', 'article', 'party', 'subParty', 'color'].includes(col.key)
                  return <td key={col.key} className={wrapCell ? 'wrap' : ''}>{v == null || v === '' ? '' : String(v)}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Header: the machine, its numbers, the machine switcher */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, flexShrink: 0, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 10, background: '#0F766E', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 13 }}>{machineNo}</div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{machine.name}</div>
          <div className="ord-tiny" style={{ fontSize: 12 }} title="Hours per batch: this machine's own (Machine Master → ⏱ Hours), else Process Master · working hours per day (Factory Settings)">
            {[machine.machine_type || machine.type, `${machine.capacity} kg`, `group limit ${groupCap} kg (${loadPct} %)`, `${hoursInfo.hoursPerDay} h/day`, hoursText].filter(Boolean).join(' · ')}
            {cleaning?.days?.length ? <span style={{ color: '#92400E', fontWeight: 600 }}> · 🧹 Cleaning {cleaning.days.join(' & ')} · {cleaning.hours} h</span> : null}
          </div>
        </div>
        <div style={{ display: 'flex', marginLeft: 12 }}>
          {[
            [activeRows.length, 'waiting', ''],
            [kpiNumbered.length, 'numbered', '#047857'],
            [kpiUnnumbered.length, 'not numbered', kpiUnnumbered.length ? '#B45309' : ''],
            [Math.round(activeRows.reduce((t, r) => t + kgOf(r), 0)).toLocaleString('en-IN'), 'kg waiting', ''],
            [busyUntil ? `${busyUntil.slice(8, 10)}/${busyUntil.slice(5, 7)}` : '—', 'busy until', ''],
          ].map(([v, l, c]) => (
            <div key={String(l)} style={{ display: 'flex', flexDirection: 'column', padding: '2px 12px', borderLeft: '1px solid var(--border-light)' }}>
              <b style={{ fontSize: 17, lineHeight: 1.1, color: (c as string) || undefined }}>{v}</b>
              <span style={{ fontSize: 10.5, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{l}</span>
            </div>
          ))}
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <MachineNav currentId={machine.id} />
          <button className="ord-btn" onClick={() => router.push('/machines')} title="All machines">← Machines</button>
        </div>
      </div>

      {cleaningBanner && <div style={{ flexShrink: 0 }}>{cleaningBanner}</div>}

      {/* Tabs + shade chips */}
      <div className="ord-top" style={{ flexShrink: 0 }}>
        <div className="ord-tabs">
          {([['waiting', 'Waiting'], ['unnumbered', 'Not numbered'], ['numbered', 'Numbered'], ['done', 'Done']] as const).map(([k, l]) => (
            <button key={k} className={'ord-tab' + (tab === k ? ' cur' : '')} onClick={() => setTab(k)}><b>{tabCount(k)}</b>{l}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 14, flexWrap: 'wrap' }}>
          <span className="ord-tiny">Shade</span>
          {['all', 'light', 'medium', 'dark', 'extra dark'].map(s => (
            <button key={s} className={'ord-btn' + (shadeFilter === s ? ' on' : '')} style={{ padding: '4px 10px' }} onClick={() => setShadeFilter(s)}>
              {s === 'all' ? 'All' : s.replace(/\b\w/g, c => c.toUpperCase())}</button>
          ))}
        </div>
      </div>

      {/* Toolbar */}
      <div className="ord-bar" style={{ flexShrink: 0 }}>
        <input value={search} onChange={e => setSearch(e.target.value)} className="ord-search" placeholder="Search batch, sub prod no, order, party, article, colour, lot…" />
        <button className={'ord-btn' + (filterRow || activeColFilters ? ' on' : '')} onClick={() => setPref('filterRow', !filterRow, setFilterRow)}>⏷ Filter{activeColFilters ? ` (${activeColFilters})` : ''}</button>
        {activeColFilters > 0 && <button className="ord-btn" onClick={() => setFilters({})} title="Clear the column filters">✕</button>}
        <button className={'ord-btn' + (wrap ? ' on' : '')} onClick={() => setPref('wrap', !wrap, setWrap)} title="Long text wraps onto more lines (on) or is cut with … (off)">↵ Wrap text</button>
        <button className={'ord-btn' + (groupDay ? ' on' : '')} onClick={() => setPref('groupDay', !groupDay, setGroupDay)} title="One band per planned day">📅 Group by day</button>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn mc-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns ({visCols.length}/{COLUMNS.length})</button>
          {colsMenu && (
            <div className="ord-colsmenu" style={{ maxHeight: 420, overflowY: 'auto' }}>
              <div className="ord-mhead">Show columns</div>
              {COLUMNS.map(c => (
                <label key={c.key} style={{ opacity: c.canHide ? 1 : 0.5 }}>
                  <input type="checkbox" checked={!hiddenColumns.has(c.key)} disabled={!c.canHide} onChange={() => toggleColumnVisibility(c.key)} />
                  {c.label.charAt(0) + c.label.slice(1).toLowerCase()}
                </label>
              ))}
              <div className="ord-mhead" style={{ cursor: 'pointer' }} onClick={() => { setWidths({}); saveWidths({}) }}>↺ Reset column widths</div>
            </div>
          )}
        </div>
        <span className="ord-meta"><b>{deskRows.length}</b> batch{deskRows.length === 1 ? '' : 'es'} · <b>{Math.round(deskRows.reduce((t, r) => t + kgOf(r), 0)).toLocaleString('en-IN')}</b> kg</span>
        {canEdit && <button className="ord-btn" onClick={runNumbering} disabled={unnumberedBatches === 0}
          style={unnumberedBatches ? { background: '#16A34A', borderColor: '#16A34A', color: '#fff', fontWeight: 700 } : { opacity: 0.55 }}>
          🔢 Run Numbering{unnumberedBatches ? ` (${unnumberedBatches})` : ''}</button>}
        {canEdit && numberedBatches > 0 && <button className="ord-btn" title="Work out the planned date of every numbered row again (after changing hours, cleaning or Factory Settings)"
          onClick={async () => {
            const r = await fetch('/api/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'redate_machine', machine_id: machine.id }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
            if (!r.ok) { alert('Dates not recalculated: ' + (r.error || 'Unknown error')); return }
            await loadData()
          }}>📅 Recalculate dates</button>}
        <button className="ord-btn" onClick={() => { (window as any).__dfFitPrint?.(); setTimeout(() => window.print(), 50) }} title="Print this sheet (the rows and columns shown now)">🖨 Print</button>
        {canEdit && numberedBatches > 0 && (
          <div style={{ position: 'relative' }}>
            <button className={'ord-btn mc-morebtn' + (moreMenu ? ' on' : '')} onClick={() => setMoreMenu(v => !v)} title="More">⋯</button>
            {moreMenu && (
              <div className="ord-colsmenu" style={{ right: 0, left: 'auto', minWidth: 210 }}>
                <div className="ord-mhead" style={{ cursor: 'pointer', color: '#B91C1C', textTransform: 'none', fontSize: 13 }}
                  onClick={() => { setMoreMenu(false); clearNumbering() }}>✕ Clear all numbers on this machine</div>
              </div>
            )}
          </div>
        )}
        <RefreshStamp />
        <button className="ord-btn" onClick={() => loadData()} title="Refresh">⟳</button>
      </div>

      {/* The table — the only part that scrolls */}
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className={'ord-grid mc-grid' + (wrap ? '' : ' mc-nowrap')} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: tableW, minWidth: '100%' }}>
          <colgroup>{visCols.map(c => <col key={c.key} style={{ width: colW(c) }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visCols.map(c => (
                <th key={c.key} className={(c.key === 'status' ? 'stkR ' : '') + (['kg', 'qtyMtr', 'noOfTaka'].includes(c.key) ? 'num' : '')} title={c.label}>
                  {c.label}
                  <div className="ord-rz" onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setResizing({ key: c.key, startX: e.pageX, startW: colW(c) }) }} />
                </th>
              ))}
            </tr>
            {(filterRow || activeColFilters > 0) && (
              <tr className="f">
                {visCols.map(c => (
                  <th key={`f-${c.key}`} className={c.key === 'status' ? 'stkR' : ''}>
                    {c.key !== 'planNumber' && <input value={filters[c.key] || ''} placeholder="Filter…" onChange={e => handleFilterChange(c.key, e.target.value)} />}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {deskRows.length === 0 && !heldRows.length ? (
              <tr><td colSpan={visCols.length} style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>
                {batches.length === 0 ? 'No batches on this machine.' : 'No batches here — try another tab, shade or filter.'}</td></tr>
            ) : (() => {
              let idx = -1
              return blocks.map(bl => (
                <React.Fragment key={'b-' + bl.key + '-' + (bl.rows[0]?.rowKey || '')}>
                  {(groupDay || bl.key === 'hold') && <tr className="spl-grp"><td colSpan={visCols.length}>{bandFor(bl.rows, bl.key)}</td></tr>}
                  {bl.rows.map(batch => {
                    idx++
                    const i = idx
                    const inGroup = (groupSize.get(`${batch.planNumber}|${batch.currentProcess}`) || 0) > 1
                    const cls = [batch.procDone ? 'spl-done' : batch.orderHold ? 'ord-hold' : '', i % 2 ? 'odd' : ''].filter(Boolean).join(' ')
                    return (
                      <tr key={batch.rowKey} className={cls}>
                        {visCols.map((c, ci) => (
                          <td key={c.key} className={(c.key === 'status' ? 'stkR ' : '') + (['kg', 'qtyMtr', 'noOfTaka'].includes(c.key) ? 'num' : '')}
                            style={ci === 0 && inGroup ? { boxShadow: 'inset 4px 0 0 #7C3AED' } : undefined}>
                            {renderCell(c, batch, i)}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </React.Fragment>
              ))
            })()}
          </tbody>
        </table>
      </div>
      <div className="ord-legend" style={{ flexShrink: 0 }}>
        Rows in plan order{groupDay ? ', one band per planned day (hours per batch, cleaning hours taken off)' : ''} · ⛓ purple bar = collab group (one number) · ➕ = add to this group (kg of room left, up to {groupCap} kg) · red date = date passed · drag a column edge to resize (remembered on this computer) · ↵ Wrap text on/off · shade from Shade Master ("?" = not there, guessed from the name)
      </div>

      {/* Batch Collaboration Modal */}
      <BatchCollaborationModal
        isOpen={showCollabModal}
        onClose={() => setShowCollabModal(false)}
        availableBatches={collabBatches.map(b => ({
          batchId:      b.rowKey || b.batchId,  // use rowKey (batchId-processCode) as unique id
          batchIdLabel: withSubProd(b.batchId, b.subProdNo),   // display label (without process suffix) · Sub Prod No.
          orderNumber:  b.orderNo,
          orderId:      b.orderId,
          color:        b.color,
          processCode:  b.currentProcess,        // e.g. 'S', 'D'
          processName:  b.processName,           // e.g. 'SCQ', 'Dyeing'
          kg:           parseFloat(b.kg) || 0,
          alone:        !!b.alone,                // SCQ / Washing — never grouped
          type:         b.type,
          note:         b.note || ''
        }))}
        machineCapacity={machine?.capacity || 500}
        machineName={machine?.name || machineId}
        onConfirm={handleCollaborationConfirm}
        {...modalExtra}
      />
      {joinPopup}
    </div>
  )
}

const filterHeaderStyle: React.CSSProperties = {
  padding: '4px 8px',
  borderBottom: '1px solid #E2E8F0',
  textAlign: 'left',
  background: 'white'
}

const filterInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '4px 6px',
  fontSize: '10px',
  border: '1px solid #E2E8F0',
  borderRadius: '3px',
  outline: 'none'
}

const thStyle: React.CSSProperties = {
  padding: '8px 12px',
  textAlign: 'left',
  fontSize: '9px',
  fontWeight: 700,
  color: '#4A5568',
  textTransform: 'uppercase',
  letterSpacing: '0.5px',
  borderBottom: '2px solid #CBD5E0',
  borderRight: '1px solid #E2E8F0',
  whiteSpace: 'nowrap'
}

const tdStyle: React.CSSProperties = {
  padding: '10px 12px',
  fontSize: '11px',
  color: '#2D3748',
  borderRight: '1px solid #F7FAFC',
  whiteSpace: 'nowrap'
}
