"use client"
import { Table, Card, Space, Button, Modal, Form, Input, DatePicker, Select, Tag, InputNumber, Checkbox, Upload, Radio, App, Drawer, Descriptions, Tabs, Tooltip, Row, Col, Divider, Popconfirm } from 'antd'
import { useRouter } from 'next/navigation'
import type { UploadProps } from 'antd'
import { useEffect, useState, useRef, useMemo } from 'react'
import dayjs from 'dayjs'
import dynamic from 'next/dynamic'
const FullCalendar = dynamic(() => import('@fullcalendar/react'), { ssr: false })
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import { API_BASE, getJSON, authHeaders } from '../../lib/api'
import { sortOrders } from '../../lib/orderSort'
import { orderCancellationPermissionState } from '../../lib/orderPermissions'
import { filterOrdersForCalendar, orderSourcePlatform, type OrderCalendarPlatformFilter } from '../../lib/orderCalendar'
import { monthSegments, getMonthSegmentsForProperty, calcOrderMonthAmounts, toDayStr } from '../../lib/orders'
import { sortActivePropertiesByRegionThenCode } from '../../lib/properties'
import { hasPerm } from '../../lib/auth'
import { buildSegments, placeIntoLanes } from '../../lib/calendarTimeline'
import AuditTrail from '../../components/AuditTrail'
import TableRowActions from '../../components/TableRowActions'
import styles from './orders.module.css'

type Order = { id: string; source?: string; stay_type?: 'guest' | 'owner'; checkin?: string; checkout?: string; status?: string; property_id?: string; property_code?: string; confirmation_code?: string; guest_name?: string; guest_phone?: string; note?: string; price?: number; cleaning_fee?: number; net_income?: number; avg_nightly_price?: number; nights?: number; email_header_at?: string; total_payment_raw?: number; processed_status?: string }
// guest_phone 在后端已支持，这里表单也支持录入
type CleaningTask = { id: string; status: 'pending'|'scheduled'|'done' }
type PlatformFilter = OrderCalendarPlatformFilter
const debugOnce = (..._args: any[]) => {}
const BOOKING_NET_RATE = 0.83
const PLATFORM_FILTER_OPTIONS: { value: PlatformFilter; label: string }[] = [
  { value: 'all', label: '全部平台' },
  { value: 'airbnb', label: 'Airbnb' },
  { value: 'booking', label: 'Booking.com' },
  { value: 'offline', label: 'Direct reservation' },
  { value: 'other', label: 'Other source' },
]
function rawMailKey(row: any) {
  return JSON.stringify([row.source, row.account, row.uid, row.message_id])
}

function rawMailIdentity(row: any) {
  const { source, account, uid, message_id } = row
  if (source !== 'imap' || (account !== null && (typeof account !== 'string' || !account.trim()))) return null
  if (uid === undefined || message_id === undefined || (!uid && !message_id)) return null
  return { source, account, uid, message_id }
}

export default function OrdersPage() {
  const { message } = App.useApp()
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [data, setData] = useState<Order[]>([])
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()
  const [editOpen, setEditOpen] = useState(false)
  const [editForm] = Form.useForm()
  const [current, setCurrent] = useState<Order | null>(null)
  const [codeQuery, setCodeQuery] = useState('')
  const [confQuery, setConfQuery] = useState('')
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all')
  const [dateRange, setDateRange] = useState<[any, any] | null>(null)
  const [hasDeductionOnly, setHasDeductionOnly] = useState(false)
  const [properties, setProperties] = useState<{ id: string; code?: string; address?: string; region?: string; archived?: boolean | null }[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importPercent, setImportPercent] = useState<number>(0)
  const [importTotal, setImportTotal] = useState<number | null>(null)
  const [importProcessed, setImportProcessed] = useState<number>(0)
  const [importStage, setImportStage] = useState<'idle'|'uploading'|'processing'|'done'|'error'>('idle')
  const [stuckReason, setStuckReason] = useState<string>('')
  const [lastProgressAt, setLastProgressAt] = useState<number>(0)
  const [uploadBytes, setUploadBytes] = useState<number>(0)
  const [uploadBytesTotal, setUploadBytesTotal] = useState<number>(0)
  const [importSummary, setImportSummary] = useState<{ inserted: number; skipped: number; reason_counts?: Record<string, number> } | null>(null)
  const [importResults, setImportResults] = useState<any[]>([])
  const [importErrors, setImportErrors] = useState<any[]>([])
  const [unmatched, setUnmatched] = useState<any[]>([])
  const [importPlatform, setImportPlatform] = useState<'airbnb'|'booking'|'other'>('airbnb')
  const [view, setView] = useState<'list'|'calendar'>('list')
  const [calMonth, setCalMonth] = useState(dayjs())
  const [calPid, setCalPid] = useState<string | undefined>(undefined)
  const calRef = useRef<HTMLDivElement | null>(null)
  const [calApi, setCalApi] = useState<any>(null)
  const lastPctSetRef = useRef<number>(0)
  const [monthFilter, setMonthFilter] = useState<any | null>(null)
  const [sortKey, setSortKey] = useState<'email_header_at'|'checkin'|'checkout'>('email_header_at')
  const [sortOrder, setSortOrder] = useState<'ascend'|'descend'>('descend')
  const [deductAmountEdit, setDeductAmountEdit] = useState<number>(0)
  const [deductDescEdit, setDeductDescEdit] = useState<string>('')
  const [deductNoteEdit, setDeductNoteEdit] = useState<string>('')
  const [detailOpen, setDetailOpen] = useState(false)
  const [detail, setDetail] = useState<Order | null>(null)
  const [detailDeductions, setDetailDeductions] = useState<any[]>([])
  const [detailLateCheckoutAmount, setDetailLateCheckoutAmount] = useState<number>(0)
  const [detailDedAmount, setDetailDedAmount] = useState<number>(0)
  const [detailDedDesc, setDetailDedDesc] = useState<string>('')
  const [detailDedNote, setDetailDedNote] = useState<string>('')
  const [detailEditing, setDetailEditing] = useState<any | null>(null)
  const [editDeductions, setEditDeductions] = useState<any[]>([])
  const [editDeductionEditing, setEditDeductionEditing] = useState<any | null>(null)
  const [detailLoading, setDetailLoading] = useState<boolean>(false)
  const detailRequestGenerationRef = useRef(0)
  function sumActiveDeductions(rows: any[]): number {
    const arr = Array.isArray(rows) ? rows : []
    const sum = arr.reduce((s, r) => {
      const active = (r as any)?.is_active !== false
      if (!active) return s
      return s + (Number((r as any)?.amount || 0) || 0)
    }, 0)
    return Number(sum.toFixed(2))
  }
  function roundMoney(v: any): number {
    const n = Number(v || 0)
    if (!Number.isFinite(n)) return 0
    return Number(n.toFixed(2))
  }
  function isCanceledStatus(raw: any): boolean {
    const s = String(raw || '').trim().toLowerCase()
    return s.includes('cancel')
  }
  const editCancelPermission = orderCancellationPermissionState({
    currentStatus: current?.status,
    hasCancelPermission: hasPerm('order.cancel'),
    hasCancelOverridePermission: hasPerm('order.cancel.override'),
  })
  function getLateCheckoutAmount(v: any): number {
    return roundMoney(v?.late_checkout ? 20 : Number(v?.late_checkout_fee || 0))
  }
  function getLateCheckoutFormFields(amount: number) {
    const n = roundMoney(amount)
    if (n <= 0) return { late_checkout: false, late_checkout_fee: undefined }
    if (Math.abs(n - 20) < 0.005) return { late_checkout: true, late_checkout_fee: undefined }
    return { late_checkout: false, late_checkout_fee: n }
  }
  function computeLandlordRentNet(price: any, cleaning: any, status: any, cancelFee?: any): number {
    const base = isCanceledStatus(status) ? Number(cancelFee || 0) : Number(price || 0)
    return Math.max(0, roundMoney(base - Number(cleaning || 0)))
  }
  async function getLinkedIncomeRows(orderId: string, category: string): Promise<any[]> {
    const qs = new URLSearchParams({ ref_type: 'order', ref_id: String(orderId), category })
    const rows = await getJSON<any[]>(`/finance?${qs.toString()}`).catch(() => [])
    return (Array.isArray(rows) ? rows : []).filter((row: any) => (
      String(row?.kind || '').toLowerCase() === 'income' &&
      String(row?.ref_type || '') === 'order' &&
      String(row?.ref_id || '') === String(orderId) &&
      String(row?.category || '').toLowerCase() === String(category || '').toLowerCase()
    ))
  }
  async function getLinkedIncomeAmount(orderId: string, category: string): Promise<number> {
    const rows = await getLinkedIncomeRows(orderId, category)
    const first = rows.find((r: any) => String(r?.kind || '').toLowerCase() === 'income') || rows[0]
    return roundMoney(first?.amount || 0)
  }
  async function syncLinkedIncome(params: { orderId?: string | null; amount: number; category: string; note: string; propertyId?: string; occurredAt?: string }) {
    const orderId = String(params.orderId || '').trim()
    if (!orderId) return
    const amount = roundMoney(params.amount)
    if (amount <= 0) {
      const existing = await getLinkedIncomeRows(orderId, params.category)
      await Promise.all(existing.map((row: any) => (
        row?.id ? fetch(`${API_BASE}/finance/${encodeURIComponent(String(row.id))}`, { method: 'DELETE', headers: { ...authHeaders() } }).catch(() => null) : Promise.resolve(null)
      )))
      return
    }
    const tx = {
      kind: 'income',
      amount,
      currency: 'AUD',
      occurred_at: params.occurredAt || new Date().toISOString().slice(0, 10),
      note: params.note,
      category: params.category,
      property_id: params.propertyId,
      ref_type: 'order',
      ref_id: orderId,
    }
    await fetch(`${API_BASE}/finance`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(tx) }).catch(() => {})
  }
  function getLandlordNetIncomeForOrder(o: any): number {
    return roundMoney(o?.net_income ?? 0)
  }
  function hasAmountValue(v: any): boolean {
    if (v === null || v === undefined || v === '') return false
    return Number.isFinite(Number(v))
  }
  function getOrderStoredNet(o: any): number {
    if (hasAmountValue(o?.net_income)) return roundMoney(o.net_income)
    const total = hasAmountValue(o?.price) ? Number(o.price) : 0
    return roundMoney(total - Number(o?.cleaning_fee || 0))
  }
  function getOrderTotalRent(o: any): number {
    const storedPrice = hasAmountValue(o?.__src_price) ? Number(o.__src_price) : (hasAmountValue(o?.price) ? Number(o.price) : 0)
    const storedNet = getOrderStoredNet(o)
    const cleaning = Number(o?.cleaning_fee || o?.__src_cleaning_fee || 0)
    if (storedPrice > 0 || storedNet <= 0) return roundMoney(storedPrice)
    return roundMoney(storedNet + cleaning)
  }
  function normalizeOrderListAmounts(o: any, nights: number) {
    const cleaning = Number(o?.cleaning_fee || 0)
    const net = getOrderStoredNet(o)
    const total = getOrderTotalRent({ ...o, cleaning_fee: cleaning, net_income: net })
    const avg = nights > 0 ? Number((net / nights).toFixed(2)) : 0
    return { ...o, __rid: o.id, nights, net_income: net, avg_nightly_price: avg, __src_price: total > 0 ? total : undefined }
  }
  function computeVisibleNetIncomeForOrder(o: any, deductionTotal: number): number {
    const include = (!isCanceledStatus(o?.status)) || !!(o?.count_in_income)
    if (!include) return 0
    const net = getLandlordNetIncomeForOrder(o)
    return Math.max(0, Number((net - Number(deductionTotal || 0)).toFixed(2)))
  }
  function applyDeductionTotalsToLocalOrder(orderId: string, deductions: any[]) {
    const sum = sumActiveDeductions(deductions)
    setData(prev => prev.map(x => {
      if (String(x.id) !== String(orderId)) return x
      const visible = computeVisibleNetIncomeForOrder(x as any, sum)
      return { ...(x as any), internal_deduction_total: sum, visible_net_income: visible } as any
    }))
    setCurrent(prev => {
      if (!prev || String(prev.id) !== String(orderId)) return prev
      const visible = computeVisibleNetIncomeForOrder(prev as any, sum)
      return { ...(prev as any), internal_deduction_total: sum, visible_net_income: visible } as any
    })
    setDetail(prev => {
      if (!prev || String(prev.id) !== String(orderId)) return prev
      const visible = computeVisibleNetIncomeForOrder(prev as any, sum)
      return { ...(prev as any), internal_deduction_total: sum, visible_net_income: visible } as any
    })
  }
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewSamples, setPreviewSamples] = useState<any[]>([])
  const [previewStats, setPreviewStats] = useState<any | null>(null)
  const [previewFailures, setPreviewFailures] = useState<any[]>([])
  const [previewSkips, setPreviewSkips] = useState<any[]>([])
  const [previewDryRun, setPreviewDryRun] = useState<boolean>(true)
  const [previewJobId, setPreviewJobId] = useState<string>('')
  const [previewFailuresHistory, setPreviewFailuresHistory] = useState<any[]>([])
  const [previewAutoUids, setPreviewAutoUids] = useState<number[]>([])
  const [previewDay, setPreviewDay] = useState<any>(dayjs())
  const [previewUidsText, setPreviewUidsText] = useState<string>('')
  type PreviewRow = { confirmation_code?: string; guest_name?: string; listing_name?: string; checkin?: string; checkout?: string; nights?: number; youEarn?: number | null; cleaning_fee?: number | null; net_income?: number | null; avg_nightly_price?: number | null; property_match?: boolean }
  const [rows, setRows] = useState<PreviewRow[]>([])
  const [selfCheckOpen, setSelfCheckOpen] = useState(false)
  const [selfCheckLoading, setSelfCheckLoading] = useState(false)
  const [selfCheckData, setSelfCheckData] = useState<any | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [zeroAmountBackfillLoading, setZeroAmountBackfillLoading] = useState(false)
  const [dupOpen, setDupOpen] = useState(false)
  const [dupLoading, setDupLoading] = useState(false)
  const [dupResult, setDupResult] = useState<any | null>(null)
  const [creatingOrder, setCreatingOrder] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])
  function normalizePropertyLookupKey(id?: string) {
    const raw = String(id || '').trim()
    if (!raw) return ''
    const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(true|false)?$/i.exec(raw)
    return m ? m[1] : raw
  }
  function getPropertyById(id?: string) {
    const key = normalizePropertyLookupKey(id)
    const lower = key.toLowerCase()
    return (Array.isArray(properties) ? properties : []).find(p => String(p.id || '') === key || String(p.code || '').toLowerCase() === lower)
  }
  function getPropertyCodeLabel(o: Order) {
    const p = getPropertyById(o.property_id)
    return (p?.code || o.property_code || p?.address || normalizePropertyLookupKey(o.property_id) || '')
  }
  function searchText(...values: any[]) {
    return values.map(v => String(v || '').trim()).filter(Boolean).join(' ').toLowerCase()
  }
  function getOrderPropertySearchText(o: Order) {
    const p = getPropertyById(o.property_id)
    return searchText(
      getPropertyCodeLabel(o),
      o.property_code,
      normalizePropertyLookupKey(o.property_id),
      p?.code,
      p?.address,
      (o as any).property_name,
      (o as any).listing_name,
    )
  }
  function matchesOrderTextFilters(o: Order, roomInput: string, confirmationInput: string) {
    const q = String(roomInput || '').trim().toLowerCase()
    const cq = String(confirmationInput || '').trim().toLowerCase()
    const text = searchText(getOrderPropertySearchText(o), o.source, o.guest_name)
    const confirmation = String((o as any).confirmation_code || '').trim().toLowerCase()
    const ded = Number((o as any).internal_deduction_total ?? (o as any).internal_deduction ?? 0) || 0
    return (!q || text.includes(q))
      && (!cq || confirmation.includes(cq))
      && (!hasDeductionOnly || ded > 0)
      && matchesPlatformFilter(o)
  }
  function fmtDay(s?: string) {
    if (!s) return ''
    const ds = toDayStr(s)
    const d = dayjs(ds, 'YYYY-MM-DD', true)
    return d.isValid() ? d.format('DD/MM/YYYY') : s
  }
  const uploadProps: UploadProps = {
    customRequest: async (options: any) => {
      const { file, onSuccess, onError } = options || {}
      console.log('IMPORT CLICKED')
      console.log('CSV FILE', file)
      setImporting(true)
      setImportStage('uploading')
      setStuckReason('')
      setUploadBytes(0); setUploadBytesTotal(0)
      try {
        const f: File = file as File
        const isCsv = (f.type || '').includes('csv') || (f.name || '').toLowerCase().endsWith('.csv')
        if (isCsv) {
          const text = await f.text()
          try {
            const worker = new Worker(new URL('../../workers/orderImportWorker.ts', import.meta.url))
            worker.onmessage = (ev: MessageEvent) => { try { const t = Number((ev.data||{}).total||0); if (t>=0) setImportTotal(t) } catch {} }
            worker.postMessage({ text })
          } catch {}
          console.log('CALLING IMPORT API', `${API_BASE}/orders/import/start?channel=${importPlatform}`)
          const xhr = new XMLHttpRequest()
          xhr.open('POST', `${API_BASE}/orders/import/start?channel=${importPlatform}`)
          Object.entries(authHeaders()).forEach(([k,v])=> xhr.setRequestHeader(k, v))
          xhr.setRequestHeader('Content-Type','text/csv')
          xhr.upload.onprogress = (e: any) => {
            if (e.lengthComputable) {
              const pctUpload = Math.round((e.loaded / e.total) * 60)
              const now = Date.now(); if (now - (lastPctSetRef.current || 0) > 100) { setImportPercent(pctUpload); lastPctSetRef.current = now }
              setUploadBytes(e.loaded); setUploadBytesTotal(e.total)
              setLastProgressAt(Date.now())
            }
          }
          xhr.onload = () => {
            let j: any = null
            try { j = JSON.parse(xhr.responseText || '{}') } catch {}
            if (xhr.status>=200 && xhr.status<300) {
              const jobId = String(j?.job_id||'')
              if (!jobId) { setImportStage('error'); setStuckReason('缺少job_id'); setImporting(false); return }
              setImportStage('processing')
              const timer = window.setInterval(async () => {
                try {
                  const res = await fetch(`${API_BASE}/orders/import/jobs/${encodeURIComponent(jobId)}/progress`, { headers: { ...authHeaders() } })
                  const p = await res.json().catch(()=>({}))
                  if (res.ok) {
                    const total = Number(p?.total||0)
                    const parsed = Number(p?.parsed||0)
                    const inserted = Number(p?.inserted||0)
                    const skipped = Number(p?.skipped||0)
                    if (total>0) setImportTotal(t => (t || total))
                    setImportProcessed(parsed)
                    const pctProc = total>0 ? Math.min(100, Math.round(60 + 40 * (parsed/total))) : 80
                    setImportPercent(pctProc)
                    if (parsed >= total && total>0) {
                      window.clearInterval(timer)
                      const reason_counts = (p?.reason_counts || {})
                      setImportSummary({ inserted, skipped, reason_counts })
                      setImportStage('done')
                      setImportPercent(100)
                      message.success(`导入完成：新增 ${inserted}，跳过 ${skipped}`)
                      try {
                        const resU = await fetch(`${API_BASE}/orders/import/unmatched?limit=200&since_minutes=120&channel=${encodeURIComponent(String(importPlatform))}`, { headers: { ...authHeaders() } })
                        const jU = await resU.json().catch(()=>[])
                        const arr = Array.isArray(jU) ? jU.map((r:any)=> ({ id: r.id, listing_name: r.listing_name, confirmation_code: r.confirmation_code, channel: r.channel || importPlatform, reason: 'unmatched_property' })) : []
                        setUnmatched(arr)
                      } catch {}
                      setImporting(false)
                      load()
                    }
                  } else {
                    window.clearInterval(timer)
                    setImportStage('error')
                    setStuckReason(`进度查询错误：HTTP ${res.status}`)
                    setImporting(false)
                  }
                } catch (e: any) {
                  window.clearInterval(timer)
                  setImportStage('error')
                  setStuckReason(String(e?.message||'进度查询失败'))
                  setImporting(false)
                }
              }, 1000)
            } else {
              setImportStage('error')
              setStuckReason(`服务器返回错误：HTTP ${xhr.status}`)
              onError && onError(j)
              message.error(j?.message || `导入失败（HTTP ${xhr.status}）`)
              setImporting(false)
            }
          }
          xhr.onerror = () => {
            setImportStage('error')
            setStuckReason('网络错误或连接中断')
            message.error('导入失败：网络错误')
            onError && onError(new Error('network error'))
            setImporting(false)
          }
          xhr.timeout = 120000
          xhr.ontimeout = () => {
            setImportStage('error')
            setStuckReason('请求超时（服务器解析耗时过长或网络问题）')
            message.error('导入失败：请求超时')
            setImporting(false)
          }
          xhr.send(text)
        } else {
          const reader = new FileReader()
          const b64: string = await new Promise((resolve) => { reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(f) })
          const payload = { platform: importPlatform, fileType: 'excel', fileContent: b64 }
          console.log('CALLING IMPORT API (excel)', `${API_BASE}/orders/actions/importBookings`)
          const xhr = new XMLHttpRequest()
          xhr.open('POST', `${API_BASE}/orders/actions/importBookings`)
          Object.entries(authHeaders()).forEach(([k,v])=> xhr.setRequestHeader(k, v))
          xhr.setRequestHeader('Content-Type','application/json')
          xhr.upload.onprogress = (e: any) => {
            if (e.lengthComputable) {
              const pctUpload = Math.round((e.loaded / e.total) * 60)
              const now = Date.now(); if (now - (lastPctSetRef.current || 0) > 100) { setImportPercent(pctUpload); lastPctSetRef.current = now }
              setUploadBytes(e.loaded); setUploadBytesTotal(e.total)
              setLastProgressAt(Date.now())
            }
          }
          xhr.onload = () => {
            setImportStage('processing')
            let j: any = null
            try { j = JSON.parse(xhr.responseText || '{}') } catch {}
            if (xhr.status>=200 && xhr.status<300) {
              const errors = Array.isArray(j?.errors) ? j.errors : []
              setImportSummary({ inserted: Number(j?.successCount || 0), skipped: Number(j?.errorCount || 0) })
              setImportResults([])
              setImportErrors(errors.slice(0, 200))
              const processed = Number(j?.successCount||0) + Number(j?.errorCount||0)
              setImportProcessed(processed)
              setImportPercent(100)
              setImportStage('done')
              message.success(`导入完成：新增 ${j?.successCount || 0}，失败 ${j?.errorCount || 0}`)
              const list = errors.filter((e:any)=> e?.reason === '找不到房号' || e?.reason === 'unmatched_property').map((e:any)=> ({ id: e.stagingId, listing_name: e.listing_name, confirmation_code: e.confirmation_code, channel: 'unknown', reason: 'unmatched_property' }))
              setUnmatched(list)
              onSuccess && onSuccess(j, file)
              load()
            } else {
              setImportStage('error')
              setStuckReason(`服务器返回错误：HTTP ${xhr.status}`)
              onError && onError(j)
              message.error(j?.message || `导入失败（HTTP ${xhr.status}）`)
            }
            setImporting(false)
          }
          xhr.onerror = () => {
            setImportStage('error')
            setStuckReason('网络错误或连接中断')
            message.error('导入失败：网络错误')
            onError && onError(new Error('network error'))
            setImporting(false)
          }
          xhr.timeout = 120000
          xhr.ontimeout = () => {
            setImportStage('error')
            setStuckReason('请求超时（服务器解析耗时过长或网络问题）')
            message.error('导入失败：请求超时')
            setImporting(false)
          }
          xhr.send(JSON.stringify(payload))
        }
      } catch (err: any) {
        console.error('IMPORT ERROR', err)
        onError && onError(err)
        message.error('导入失败')
        setImportStage('error')
        setStuckReason(String(err?.message||'未知错误'))
        setImporting(false)
      }
    },
    onChange(info) { console.log('UPLOAD CHANGE', info?.file?.status, info) },
    onDrop(e) { console.log('UPLOAD DROP', e?.dataTransfer?.files) },
    multiple: false,
    showUploadList: false,
    accept: '.csv,.xlsx,.xls,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel'
  }

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now()
      if (importStage === 'uploading') {
        if (lastProgressAt && now - lastProgressAt > 5000) setStuckReason('上传进度长时间无变化，可能网络慢或文件较大')
      } else if (importStage === 'processing') {
        if (lastProgressAt && now - lastProgressAt > 8000) setStuckReason('服务器正在解析导入数据，耗时较长（数据量大或去重检查）')
      }
    }, 1000)
    return () => { try { window.clearInterval(timer) } catch {} }
  }, [importStage, lastProgressAt])
  useEffect(() => {
    if (importSummary) setImportProcessed(Number(importSummary.inserted||0) + Number(importSummary.skipped||0))
  }, [importSummary])

  async function load() {
    try {
      const res = await getJSON<Order[]>('/orders')
      setData(Array.isArray(res) ? res : [])
    } catch {
      setData([])
      try { message.error('订单列表加载失败') } catch {}
    }
  }
  

  async function manualSyncOrders() {
    try {
      setSyncing(true)
      const body = { mode: 'incremental', max_per_run: 50, max_messages: 50, batch_size: 20, concurrency: 3, batch_sleep_ms: 500 }
      const res = await fetch(`${API_BASE}/jobs/email-sync/run`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(()=>null)
      if (res.status === 409) {
        const r = String(j?.reason||'')
        if (r==='cooldown') message.warning(`冷却中，cooldown_until=${String(j?.cooldown_until||'')}`)
        else if (r==='min_interval') message.warning(`未到最小间隔，next_allowed_at=${String(j?.next_allowed_at||'')}`)
        else message.warning(`有任务正在运行，运行开始时间=${String(j?.running_since||'')}`)
      }
      else if (res.status === 429) { message.warning(`冷却中，cooldown_until=${String(j?.cooldown_until||'')}`) }
      else if (res.ok) { message.success('已触发手动同步'); load() }
      else { message.error(j?.message || `触发失败（HTTP ${res.status}）`) }
    } catch { message.error('触发失败') } finally { setSyncing(false) }
  }
  async function backfillZeroAmountAirbnbOrders() {
    if (zeroAmountBackfillLoading) return
    setZeroAmountBackfillLoading(true)
    let preview: any = null
    try {
      const res = await fetch(`${API_BASE}/jobs/email-sync/backfill-zero-amount-airbnb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ dry_run: true }),
      })
      preview = await res.json().catch(() => null)
      if (!res.ok) {
        message.error(preview?.message || `查询失败（HTTP ${res.status}）`)
        return
      }
    } catch {
      message.error('查询失败')
      return
    } finally {
      setZeroAmountBackfillLoading(false)
    }
    const affected = Number(preview?.affected_count || 0)
    if (affected <= 0) {
      message.info('没有需要回补的0金额Airbnb订单')
      return
    }
    const accounts = (Array.isArray(preview?.groups) ? preview.groups : [])
      .map((g: any) => `${String(g.account || '')}: ${Number(g.affected_count || 0)}条`)
      .filter(Boolean)
      .join('；')
    Modal.confirm({
      title: '回补0金额Airbnb订单',
      content: `找到 ${affected} 条受影响订单。系统会按UID分批重跑邮件同步并补回金额。${accounts ? `账号：${accounts}` : ''}`,
      okText: '按UID回补',
      cancelText: '取消',
      onOk: async () => {
        setZeroAmountBackfillLoading(true)
        try {
          const res = await fetch(`${API_BASE}/jobs/email-sync/backfill-zero-amount-airbnb`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ batch_size: 10 }),
          })
          const j = await res.json().catch(() => null)
          if (res.status === 202 && j?.started) {
            message.success(`已启动后台回补，共 ${Number(j?.affected_count || 0)} 条，批次 ${Number(j?.batch_count || 0)} 个。稍后刷新列表查看金额。`)
            setTimeout(() => { load() }, 5000)
          } else if (res.status === 409) {
            message.warning('已有回补任务正在运行，请等终端完成后再刷新')
          } else if (res.ok || res.status === 207) {
            const failed = Number(j?.failed_batches || 0)
            const remaining = Number(j?.remaining || 0)
            if (failed > 0) message.warning(`回补完成但有 ${failed} 批失败，剩余0金额 ${remaining} 条`)
            else message.success(`回补完成，剩余0金额 ${remaining} 条`)
            load()
          } else {
            message.error(j?.message || `回补失败（HTTP ${res.status}）`)
          }
        } catch {
          message.error('回补失败')
        } finally {
          setZeroAmountBackfillLoading(false)
        }
      },
    })
  }
  async function previewTodayEmails() {
    if (previewLoading) return
    setPreviewOpen(true)
    setPreviewLoading(true)
    try {
      const body = previewDryRun
        ? { mode: 'preview', mel_day: previewDay.format('YYYY-MM-DD'), dry_run: true, batch_tag: 'airbnb_email_import_preview', max_messages: 50, limit: 200, job_timeout_ms: 60000, preview_limit: 20 }
        : { mode: 'backfill', from_date: previewDay.format('YYYY-MM-DD'), to_date: previewDay.format('YYYY-MM-DD'), dry_run: false, batch_tag: 'airbnb_email_import_preview', max_messages: 50, limit: 200, job_timeout_ms: 60000, preview_limit: 20 }
      const res = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => null)
      if (res.status === 409) {
        message.warning('正在同步中，请稍后再试')
      } else if (res.ok) {
        setPreviewStats((j?.summary || j) || {})
        setPreviewJobId(String(j?.job_id || ''))
        const arrDry = Array.isArray(j?.previewRows) ? j.previewRows : []
        const arrReal = Array.isArray(j?.insertedRows) ? j.insertedRows : []
        const baseArr = previewDryRun ? arrDry : arrReal
        const responseRows: PreviewRow[] = (Array.isArray(baseArr) ? baseArr : []).map((r: any) => ({
          confirmation_code: r?.confirmation_code ?? r?.code ?? null,
          guest_name: r?.guest_name ?? r?.guest ?? null,
          listing_name: r?.listing_name ?? r?.listing ?? null,
          checkin: r?.checkin ?? null,
          checkout: r?.checkout ?? null,
          nights: r?.nights ?? null,
          youEarn: r?.youEarn ?? r?.you_earn ?? r?.price ?? null,
          cleaning_fee: r?.cleaning_fee ?? null,
          net_income: r?.net_income ?? null,
          avg_nightly_price: r?.avg_nightly_price ?? null,
          property_match: r?.property_match ?? null,
        }))
        console.log('[email-sync-airbnb rows]', responseRows)
        setRows(responseRows)
        const fails = Array.isArray(j?.failures) ? j.failures : []
        setPreviewFailures(fails)
        const skips = Array.isArray(j?.skipped) ? j.skipped : []
        setPreviewSkips(skips)
        try {
          if (j?.job_id) {
            const r2 = await fetch(`${API_BASE}/jobs/runs/${encodeURIComponent(String(j.job_id))}/failures`, { headers: { ...authHeaders() } })
            const h = await r2.json().catch(()=>[])
            setPreviewFailuresHistory(Array.isArray(h) ? h : [])
          }
        } catch {}
        const s = (j?.summary || {})
        message.success(`预览完成：扫描 ${Number(s.scanned||0)}，命中 ${Number(s.matched||0)}，失败 ${Number(s.failed||0)}`)
        try {
          const counts: Record<string, number> = {}
          skips.forEach((x:any)=>{ const r = String(x?.reason||''); counts[r] = (counts[r]||0) + 1 })
          const parts = Object.keys(counts).map(k=> `${k}:${counts[k]}`)
          if (parts.length) message.info(`跳过 ${skips.length}（${parts.join(', ')}）`)
        } catch {}
      } else {
        let msg = (j && j.message) ? String(j.message) : `预览失败（HTTP ${res.status}）`
        if (/imap/i.test(msg)) msg = 'IMAP 连接失败'
        message.error(msg)
      }
    } catch {
      message.error('预览失败')
    } finally {
      setPreviewLoading(false)
    }
  }
  
  async function ingestAllAutoUids() {
    if (previewLoading) return
    const ids = Array.isArray(previewAutoUids) ? previewAutoUids : []
    if (!ids.length) { message.warning('无可导入 UID'); return }
    setPreviewLoading(true)
    try {
      const body = { mode: 'uids', uids: ids, dry_run: false, preview_limit: Math.max(20, ids.length), job_timeout_ms: 60000 }
      const res = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => null)
      if (res.ok) {
        setPreviewStats((j?.summary || j) || {})
        const arr = Array.isArray(j?.insertedRows) ? j.insertedRows : []
        const responseRows: PreviewRow[] = (Array.isArray(arr) ? arr : []).map((r: any) => ({
          confirmation_code: r?.confirmation_code ?? r?.code ?? null,
          guest_name: r?.guest_name ?? r?.guest ?? null,
          listing_name: r?.listing_name ?? r?.listing ?? null,
          checkin: r?.checkin ?? null,
          checkout: r?.checkout ?? null,
          nights: r?.nights ?? null,
          youEarn: r?.youEarn ?? r?.you_earn ?? r?.price ?? null,
          cleaning_fee: r?.cleaning_fee ?? null,
          net_income: r?.net_income ?? null,
          avg_nightly_price: r?.avg_nightly_price ?? null,
          property_match: r?.property_match ?? null,
        }))
        setRows(responseRows)
        const s = (j?.summary || {})
        message.success(`导入完成：扫描 ${Number(s.scanned||0)}，命中 ${Number(s.matched||0)}，新增 ${Number(s.inserted||0)}，重复 ${Number(s.duplicates||0)}，失败 ${Number(s.failed||0)}`)
        load()
      } else {
        let msg = (j && j.message) ? String(j.message) : `导入失败（HTTP ${res.status}）`
        message.error(msg)
      }
    } catch {
      message.error('导入失败')
    } finally { setPreviewLoading(false) }
  }
  async function previewByUids() {
    if (previewLoading) return
    const ids = String(previewUidsText || '')
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isFinite(n))
      .slice(0, 50)
    if (!ids.length) { message.warning('请输入 UID 列表，例如：74258,74259'); return }
    setPreviewOpen(true)
    setPreviewLoading(true)
    try {
      const body = { mode: 'uids', uids: ids, dry_run: true, preview_limit: Math.max(20, ids.length), job_timeout_ms: 60000 }
      const res = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => null)
      if (res.ok) {
        setPreviewStats((j?.summary || j) || {})
        setPreviewJobId(String(j?.job_id || ''))
        const arr = Array.isArray(j?.previewRows) ? j.previewRows : []
        const responseRows: PreviewRow[] = (Array.isArray(arr) ? arr : []).map((r: any) => ({
          confirmation_code: r?.confirmation_code ?? r?.code ?? null,
          guest_name: r?.guest_name ?? r?.guest ?? null,
          listing_name: r?.listing_name ?? r?.listing ?? null,
          checkin: r?.checkin ?? null,
          checkout: r?.checkout ?? null,
          nights: r?.nights ?? null,
          youEarn: r?.youEarn ?? r?.you_earn ?? r?.price ?? null,
          cleaning_fee: r?.cleaning_fee ?? null,
          net_income: r?.net_income ?? null,
          avg_nightly_price: r?.avg_nightly_price ?? null,
          property_match: r?.property_match ?? null,
        }))
        setRows(responseRows)
        const fails = Array.isArray(j?.failures) ? j.failures : []
        setPreviewFailures(fails)
        const skips = Array.isArray(j?.skipped) ? j.skipped : []
        setPreviewSkips(skips)
        const s = (j?.summary || {})
        message.success(`UID 预览完成：扫描 ${Number(s.scanned||0)}，命中 ${Number(s.matched||0)}，失败 ${Number(s.failed||0)}`)
      } else {
        let msg = (j && j.message) ? String(j.message) : `预览失败（HTTP ${res.status}）`
        message.error(msg)
      }
    } catch {
      message.error('预览失败')
    } finally {
      setPreviewLoading(false)
    }
  }
  async function ingestByUids() {
    if (previewLoading) return
    const ids = String(previewUidsText || '')
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isFinite(n))
      .slice(0, 50)
    if (!ids.length) { message.warning('请输入 UID 列表，例如：74258,74259'); return }
    setPreviewOpen(true)
    setPreviewLoading(true)
    try {
      const body = { mode: 'uids', uids: ids, dry_run: false, preview_limit: Math.max(20, ids.length), job_timeout_ms: 60000 }
      const res = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => null)
      if (res.ok) {
        setPreviewStats((j?.summary || j) || {})
        setPreviewJobId(String(j?.job_id || ''))
        const arr = Array.isArray(j?.insertedRows) ? j.insertedRows : []
        const responseRows: PreviewRow[] = (Array.isArray(arr) ? arr : []).map((r: any) => ({
          confirmation_code: r?.confirmation_code ?? r?.code ?? null,
          guest_name: r?.guest_name ?? r?.guest ?? null,
          listing_name: r?.listing_name ?? r?.listing ?? null,
          checkin: r?.checkin ?? null,
          checkout: r?.checkout ?? null,
          nights: r?.nights ?? null,
          youEarn: r?.youEarn ?? r?.you_earn ?? r?.price ?? null,
          cleaning_fee: r?.cleaning_fee ?? null,
          net_income: r?.net_income ?? null,
          avg_nightly_price: r?.avg_nightly_price ?? null,
          property_match: r?.property_match ?? null,
        }))
        setRows(responseRows)
        const fails = Array.isArray(j?.failures) ? j.failures : []
        setPreviewFailures(fails)
        const skips = Array.isArray(j?.skipped) ? j.skipped : []
        setPreviewSkips(skips)
        const s = (j?.summary || {})
        message.success(`UID 导入完成：扫描 ${Number(s.scanned||0)}，命中 ${Number(s.matched||0)}，新增 ${Number(s.inserted||0)}，重复 ${Number(s.duplicates||0)}，失败 ${Number(s.failed||0)}`)
        load()
      } else {
        let msg = (j && j.message) ? String(j.message) : `导入失败（HTTP ${res.status}）`
        message.error(msg)
      }
    } catch {
      message.error('导入失败')
    } finally {
      setPreviewLoading(false)
    }
  }
  async function previewAllMatchedUids() {
    if (previewLoading) return
    setPreviewLoading(true)
    try {
      const body = { mode: 'list_uids_first', first_limit: 50, preview_limit: 50, limit: 50, max_messages: 50, job_timeout_ms: 60000 }
      const res = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => null)
      if (res.status === 409) {
        await fetch(`${API_BASE}/jobs/email-sync-airbnb/unlock`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ scope: 'preview' }) }).catch(()=>{})
        const res2 = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
        const j2 = await res2.json().catch(()=>null)
        if (!res2.ok) { let msg = (j2 && j2.message) ? String(j2.message) : `拉取失败（HTTP ${res2.status}）`; message.error(msg); return }
        const ids2: number[] = Array.isArray(j2?.matched_uids) ? j2.matched_uids : []
        setPreviewAutoUids(ids2)
        const s2 = (j2?.summary || {})
        message.success(`拉取 UID（前200）：扫描 ${Number(s2.scanned||0)}，命中 ${ids2.length}`)
        const bodyPreview = { mode: 'uids', uids: ids2, dry_run: true, preview_limit: Math.max(20, ids2.length), job_timeout_ms: 60000 }
        const r3 = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(bodyPreview) })
        const j3 = await r3.json().catch(()=>null)
        if (!r3.ok) { let msg = (j3 && j3.message) ? String(j3.message) : `预览失败（HTTP ${r3.status}）`; message.error(msg); return }
        setPreviewStats((j3?.summary || j3) || {})
        setPreviewJobId(String(j3?.job_id || ''))
        const arr3 = Array.isArray(j3?.previewRows) ? j3.previewRows : []
        const responseRows3: PreviewRow[] = (Array.isArray(arr3) ? arr3 : []).map((r: any) => ({
          confirmation_code: r?.confirmation_code ?? r?.code ?? null,
          guest_name: r?.guest_name ?? r?.guest ?? null,
          listing_name: r?.listing_name ?? r?.listing ?? null,
          checkin: r?.checkin ?? null,
          checkout: r?.checkout ?? null,
          nights: r?.nights ?? null,
          youEarn: r?.youEarn ?? r?.you_earn ?? r?.price ?? null,
          cleaning_fee: r?.cleaning_fee ?? null,
          net_income: r?.net_income ?? null,
          avg_nightly_price: r?.avg_nightly_price ?? null,
          property_match: r?.property_match ?? null,
        }))
        setRows(responseRows3)
      } else if (res.ok) {
        const ids: number[] = Array.isArray(j?.matched_uids) ? j.matched_uids : []
        setPreviewAutoUids(ids)
        const s = (j?.summary || {})
        message.success(`拉取 UID（前200）：扫描 ${Number(s.scanned||0)}，命中 ${ids.length}`)
        const bodyPreview = { mode: 'uids', uids: ids, dry_run: true, preview_limit: Math.max(20, ids.length), job_timeout_ms: 60000 }
        const r3 = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(bodyPreview) })
        const j3 = await r3.json().catch(()=>null)
        if (!r3.ok) { let msg = (j3 && j3.message) ? String(j3.message) : `预览失败（HTTP ${r3.status}）`; message.error(msg); return }
        setPreviewStats((j3?.summary || j3) || {})
        setPreviewJobId(String(j3?.job_id || ''))
        const arr3 = Array.isArray(j3?.previewRows) ? j3.previewRows : []
        const responseRows3: PreviewRow[] = (Array.isArray(arr3) ? arr3 : []).map((r: any) => ({
          confirmation_code: r?.confirmation_code ?? r?.code ?? null,
          guest_name: r?.guest_name ?? r?.guest ?? null,
          listing_name: r?.listing_name ?? r?.listing ?? null,
          checkin: r?.checkin ?? null,
          checkout: r?.checkout ?? null,
          nights: r?.nights ?? null,
          youEarn: r?.youEarn ?? r?.you_earn ?? r?.price ?? null,
          cleaning_fee: r?.cleaning_fee ?? null,
          net_income: r?.net_income ?? null,
          avg_nightly_price: r?.avg_nightly_price ?? null,
          property_match: r?.property_match ?? null,
        }))
        setRows(responseRows3)
      } else {
        let msg = (j && j.message) ? String(j.message) : `拉取失败（HTTP ${res.status}）`
        message.error(msg)
      }
    } catch {
      message.error('拉取失败')
    } finally {
      setPreviewLoading(false)
    }
  }
  async function selfCheckUid(uid: number) {
    if (selfCheckLoading) return
    setSelfCheckOpen(true)
    setSelfCheckLoading(true)
    try {
      const body = { mode: 'single_uid', uid, dry_run: true, debug: true, dump_body_preview_len: 500 }
      const res = await fetch(`${API_BASE}/jobs/email-sync-airbnb`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) })
      const j = await res.json().catch(()=>null)
      if (res.ok) {
        setSelfCheckData(j || {})
        message.success(`自检完成：扫描 ${Number(j?.scanned||0)}，命中 ${Number(j?.matched||0)}，插入 ${Number(j?.inserted||0)}，失败 ${Number(j?.failed||0)}`)
      } else {
        message.error((j && j.message) ? String(j.message) : `自检失败（HTTP ${res.status}）`)
      }
    } catch {
      message.error('自检失败')
    } finally {
      setSelfCheckLoading(false)
    }
  }
  async function manualInsertFromEmail(rec: any) {
    try {
      const identity = rawMailIdentity(rec)
      if (!identity) {
        message.warning('邮件来源信息不完整，请在失败订单邮件列表核对')
        setPreviewOpen(false)
        openFailures()
        return
      }
      const pid = (rec as any).__pid || ''
      if (!pid) { message.warning('请选择房号'); return }
      const res = await fetch(`${API_BASE}/jobs/email-orders-raw/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ ...identity, property_id: pid }) })
      const j = await res.json().catch(()=>null)
      if (res.ok) { message.success('已手动插入订单'); openFailures(); load() } else {
        const msg = (j?.detail ? String(j.detail) : '') || (j?.message === 'duplicate' ? '确认码重复' : '') || (j?.message === 'property_not_found' ? '房号不存在' : '') || (j?.message ? String(j.message) : '')
        const codeSuffix = j?.code ? ` [${String(j.code)}]` : ''
        message.error((msg || `插入失败（HTTP ${res.status}）`) + codeSuffix)
      }
    } catch { message.error('插入失败') }
  }
  const [failOpen, setFailOpen] = useState(false)
  const [failLoading, setFailLoading] = useState(false)
  const [failRows, setFailRows] = useState<any[]>([])
  async function openFailures() {
    setFailOpen(true)
    setFailLoading(true)
    try {
      const res = await fetch(`${API_BASE}/jobs/email-orders-raw/failures?limit=200&since_days=14`, { headers: { ...authHeaders() } })
      if (!res.ok) {
        const ct = res.headers.get('content-type')||''
        const j = /application\/json/i.test(ct) ? await res.json().catch(()=>({})) : { message: await res.text().catch(()=>`HTTP ${res.status}`) }
        message.error(String((j as any)?.message || `拉取失败（HTTP ${res.status}）`))
        setFailRows([])
      } else {
        const j = await res.json().catch(()=>[])
        const arr = Array.isArray(j) ? j : []
        if (arr.length === 0) {
          const res2 = await fetch(`${API_BASE}/jobs/email-orders-raw/failures?limit=200&since_days=365`, { headers: { ...authHeaders() } })
          const j2 = await res2.json().catch(()=>[])
          setFailRows(Array.isArray(j2) ? j2 : [])
        } else {
          setFailRows(arr)
        }
      }
    } catch { message.error('拉取失败记录失败') }
    setFailLoading(false)
  }
  function closeDetail() {
    detailRequestGenerationRef.current += 1
    setDetailOpen(false)
    setDetailLoading(false)
  }

  async function openDetail(record: Order | string) {
    const requestGeneration = ++detailRequestGenerationRef.current
    if (typeof record !== 'string') setDetail(record)
    setDetailOpen(true)
    setDetailLoading(true)
    setDetailDedAmount(0); setDetailDedDesc(''); setDetailDedNote(''); setDetailEditing(null)
    setDetailLateCheckoutAmount(0)
    const id = typeof record === 'string' ? record : record.id
    try {
      const [o, ds, lateAmount] = await Promise.all([
        getJSON<Order>(`/orders/${id}`).catch(() => null as any),
        fetch(`${API_BASE}/orders/${id}/internal-deductions`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }).then(r => r.json()).catch(() => []),
        getLinkedIncomeAmount(id, 'late_checkout')
      ])
      if (detailRequestGenerationRef.current !== requestGeneration) return
      if (o) setDetail(o)
      setDetailLateCheckoutAmount(Number(lateAmount || 0))
      setDetailDeductions(Array.isArray(ds) ? ds : [])
      try { applyDeductionTotalsToLocalOrder(id, Array.isArray(ds) ? ds : []) } catch {}
    } finally {
      if (detailRequestGenerationRef.current === requestGeneration) setDetailLoading(false)
    }
  }

  function jumpToCalendarByConfirmationCode(raw: string) {
    const q = String(raw || '').trim().toLowerCase()
    if (!q) { message.warning('请输入确认码'); return }
    const arr = Array.isArray(data) ? data : []
    const exact = arr.find(o => String((o as any).confirmation_code || '').trim().toLowerCase() === q)
    const hit = exact || arr.find(o => String((o as any).confirmation_code || '').trim().toLowerCase().includes(q))
    if (!hit) { message.warning('未找到对应订单'); return }
    const pid = String((hit as any).property_id || '').trim()
    if (!pid) { message.warning('订单缺少房源信息'); return }
    setCalPid(pid)
    const d0 = dayjs(String((hit as any).checkin || '').slice(0, 10))
    setCalMonth(d0.isValid() ? d0 : dayjs())
    setView('calendar')
  }

  function jumpToCalendarForOrder(order: Order) {
    const pid = String(order?.property_id || '').trim()
    if (!pid) { message.warning('订单缺少房源信息，无法跳转日历'); return }
    const checkin = dayjs(String(order?.checkin || '').slice(0, 10))
    if (!checkin.isValid()) { message.warning('订单缺少有效入住日期，无法跳转日历'); return }
    setCalPid(pid)
    setCalMonth(checkin.startOf('month'))
    closeDetail()
    setView('calendar')
  }

  function showOrderUpdateFailure(status: number, body: any) {
    const fieldErrors = body?.field_errors && typeof body.field_errors === 'object' ? body.field_errors as Record<string, unknown> : {}
    const fields = Object.entries(fieldErrors)
      .filter(([name, reason]) => !!name && typeof reason === 'string' && !!reason.trim())
      .map(([name, reason]) => ({ name, errors: [String(reason)] }))
    if (fields.length) editForm.setFields(fields as any)

    const firstReason = fields[0]?.errors?.[0]
    const apiMessage = String(body?.message || '').trim()
    const code = String(body?.code || '').trim()
    if (firstReason) {
      message.error(`${apiMessage || '订单信息校验失败'}：${firstReason}`)
      return
    }
    if (apiMessage && apiMessage !== 'forbidden' && apiMessage !== 'unauthorized') {
      const operation = String(body?.operation_id || '').trim()
      message.error(operation ? `${apiMessage}（操作编号：${operation}）` : apiMessage)
      return
    }
    if (code === 'ORDER_UPDATE_FAILED') {
      message.error('订单保存失败，请稍后重试')
      return
    }
    if (status === 401 || apiMessage === 'unauthorized') {
      message.error('登录状态已失效，请重新登录后再保存')
      return
    }
    if (status === 403 || apiMessage === 'forbidden') {
      message.error('没有编辑订单的权限')
      return
    }
    message.error(`订单更新失败（HTTP ${status}）`)
  }
  async function saveDetailDeduction() {
    if (!detail) return
    const payload = { amount: detailDedAmount, item_desc: detailDedDesc, note: detailDedNote }
    const url = `${API_BASE}/orders/${detail.id}/internal-deductions${detailEditing ? `/${detailEditing.id}` : ''}`
    const method = detailEditing ? 'PATCH' : 'POST'
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) })
    if (res.ok) { message.success('已保存'); openDetail(detail.id) } else { const j = await res.json().catch(()=>({})); message.error(j?.message || '保存失败') }
  }
  async function deleteDetailDeduction(rec: any) {
    if (!detail) return
    const res = await fetch(`${API_BASE}/orders/${detail.id}/internal-deductions/${rec.id}`, { method: 'DELETE', headers: { ...authHeaders() } })
    if (res.ok) { message.success('已删除'); openDetail(detail.id) } else { const j = await res.json().catch(()=>({})); message.error(j?.message || '删除失败') }
  }
  useEffect(() => { load(); getJSON<any>('/properties?include_archived=true').then((j) => setProperties(Array.isArray(j) ? j : [])).catch(() => setProperties([])) }, [])

  async function openEdit(o: Order) {
    setCurrent(o)
    // 先展示弹窗并填充当前行数据，提升交互稳定性
    setEditOpen(true)
    setEditDeductions([])
    setEditDeductionEditing(null)
    const pid0 = o.property_id
    const p0 = (Array.isArray(properties) ? properties : []).find(x => x.id === pid0)
    editForm.setFieldsValue({
      ...o,
      stay_type: (o as any).stay_type || 'guest',
      confirmation_code: o.confirmation_code || '',
      property_id: pid0,
      property_code: p0 ? (p0.code || p0.address || pid0) : o.property_code,
      price: o.price != null ? o.price : 0,
      cleaning_fee: o.cleaning_fee != null ? o.cleaning_fee : 0,
      checkin: o.checkin ? dayjs(o.checkin) : undefined,
      checkout: o.checkout ? dayjs(o.checkout) : undefined,
      status: o.status || 'confirmed',
      payment_currency: (o as any).payment_currency || 'AUD',
      guest_phone: (o as any).guest_phone || '',
      ...getLateCheckoutFormFields(0)
    })
    // 再异步拉取完整数据并二次填充（失败时保持现有值）
    try {
      const [full, ds, lateAmount] = await Promise.all([
        getJSON<Order>(`/orders/${o.id}`),
        fetch(`${API_BASE}/orders/${o.id}/internal-deductions`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }).then(r => r.json()).catch(() => []),
        getLinkedIncomeAmount(o.id, 'late_checkout')
      ])
      const pid = full.property_id
      const p = (Array.isArray(properties) ? properties : []).find(x => x.id === pid)
      editForm.setFieldsValue({
        ...full,
        stay_type: (full as any).stay_type || 'guest',
        confirmation_code: (full as any).confirmation_code || '',
        property_id: pid,
        property_code: p ? (p.code || p.address || pid) : full.property_code,
        price: full.price != null ? full.price : 0,
        cleaning_fee: full.cleaning_fee != null ? full.cleaning_fee : 0,
        checkin: full.checkin ? dayjs(full.checkin) : undefined,
        checkout: full.checkout ? dayjs(full.checkout) : undefined,
        status: full.status || 'confirmed',
        payment_currency: (full as any).payment_currency || 'AUD',
        guest_phone: (full as any).guest_phone || '',
        ...getLateCheckoutFormFields(lateAmount)
      })
      const arr = Array.isArray(ds) ? ds : []
      setEditDeductions(arr)
      try { applyDeductionTotalsToLocalOrder(o.id, arr) } catch {}
      setDeductAmountEdit(0); setDeductDescEdit(''); setDeductNoteEdit('')
    } catch {
      message.warning('加载订单详情失败，使用列表数据进行编辑')
      try {
        const ds = await fetch(`${API_BASE}/orders/${o.id}/internal-deductions`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }).then(r => r.json()).catch(() => [])
        const arr = Array.isArray(ds) ? ds : []
        setEditDeductions(arr)
        try { applyDeductionTotalsToLocalOrder(o.id, arr) } catch {}
      } catch {}
    }
  }

  async function genCleaning(id: string) {
    const res = await fetch(`${API_BASE}/orders/${id}/generate-cleaning`, { method: 'POST' })
    if (res.ok) { message.success('已生成清洁任务') } else { message.error('生成失败') }
  }

  async function submitCreate() {
    if (creatingOrder) return
    setCreatingOrder(true)
    const v = await form.validateFields()
    const nights = v.checkin && v.checkout ? Math.max(0, dayjs(v.checkout).diff(dayjs(v.checkin), 'day')) : 0
    const isBooking = String(v.source || '').toLowerCase().includes('book')
    const totalPaymentRaw = isBooking ? Number(v.total_payment_raw ?? 0) : null
    const price = isBooking ? Number((Number(totalPaymentRaw || 0) * BOOKING_NET_RATE).toFixed(2)) : Number(v.price || 0)
    const cleaning = Number(v.cleaning_fee || 0)
    const lateFee = getLateCheckoutAmount(v)
    const cancelFee = Number(v.cancel_fee || 0)
    const net = computeLandlordRentNet(price, cleaning, v.status, cancelFee)
    const avg = nights > 0 ? Number((net / nights).toFixed(2)) : 0
    const selectedNew = (Array.isArray(properties) ? properties : []).find(p => p.id === v.property_id)
        const payload = {
      source: v.source,
      status: v.status || 'confirmed',
      property_id: v.property_id,
      property_code: v.property_code || selectedNew?.code || selectedNew?.address || v.property_id,
      confirmation_code: v.confirmation_code,
      guest_name: v.guest_name,
      guest_phone: v.guest_phone,
      checkin: v.checkin.format('YYYY-MM-DD') + 'T12:00:00',
      checkout: v.checkout.format('YYYY-MM-DD') + 'T11:59:59',
      price: Number(price).toFixed(2) ? Number(Number(price).toFixed(2)) : price,
      total_payment_raw: isBooking ? (Number(totalPaymentRaw).toFixed(2) ? Number(Number(totalPaymentRaw).toFixed(2)) : totalPaymentRaw) : undefined,
      cleaning_fee: Number(cleaning).toFixed(2) ? Number(Number(cleaning).toFixed(2)) : cleaning,
      net_income: Number(net).toFixed(2) ? Number(Number(net).toFixed(2)) : net,
      avg_nightly_price: Number(avg).toFixed(2) ? Number(Number(avg).toFixed(2)) : avg,
      nights,
      currency: 'AUD',
          count_in_income: v.count_in_income != null ? !!v.count_in_income : ((v.status || '') === 'canceled' ? false : true),
    }
    try {
      setDupLoading(true)
      try {
        const pre = await fetch(`${API_BASE}/orders/validate-duplicate`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) })
        const j = await pre.json().catch(()=>null)
        setDupResult(j || null)
        if (pre.ok && j?.is_duplicate) {
          setDupOpen(true)
          return
        }
      } catch {}
      finally {
        setDupLoading(false)
      }

      const res = await fetch(`${API_BASE}/orders/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) })
      if (res.status === 201) {
        const created = await res.json()
      await syncLinkedIncome({ orderId: created?.id, amount: lateFee, category: 'late_checkout', note: 'Late checkout income', propertyId: v.property_id, occurredAt: v.checkout.format('YYYY-MM-DD') })
      if ((v.status || '') === 'canceled') await syncLinkedIncome({ orderId: created?.id, amount: cancelFee, category: 'cancel_fee', note: 'Cancelation fee', propertyId: v.property_id, occurredAt: v.checkout.format('YYYY-MM-DD') })
      message.success('订单已创建'); setOpen(false); form.resetFields(); load()
      }
      else if (res.status === 200) {
        message.error('订单已存在')
      } else {
        let msg = '创建失败'
        try { const j = await res.json(); if (j?.message) msg = j.message } catch { try { msg = await res.text() } catch {} }
        message.error(msg)
      }
    } catch (e: any) {
      message.error(e?.message || '保存失败')
    } finally {
      setCreatingOrder(false)
    }
  }

  async function submitEdit() {
    const v = await editForm.validateFields()
    if (!isCanceledStatus(current?.status) && isCanceledStatus(v.status) && !editCancelPermission.canSelectCancelled) {
      message.error(editCancelPermission.disabledReason || '没有取消订单的权限')
      return
    }
    const nights = v.checkin && v.checkout ? Math.max(0, dayjs(v.checkout).diff(dayjs(v.checkin), 'day')) : 0
    const isBooking = String(v.source || '').toLowerCase().includes('book')
    const totalPaymentRaw = isBooking ? Number(v.total_payment_raw ?? 0) : null
    const price = isBooking ? Number((Number(totalPaymentRaw || 0) * BOOKING_NET_RATE).toFixed(2)) : Number(v.price || 0)
    const cleaning = Number(v.cleaning_fee || 0)
    const lateFee = getLateCheckoutAmount(v)
    const cancelFee = Number(v.cancel_fee || 0)
    const net = computeLandlordRentNet(price, cleaning, v.status, cancelFee)
    const avg = nights > 0 ? Number((net / nights).toFixed(2)) : 0
    const selectedEdit = (Array.isArray(properties) ? properties : []).find(p => p.id === v.property_id)
    const payload = { ...v, property_code: (v.property_code || selectedEdit?.code || selectedEdit?.address || v.property_id), checkin: dayjs(v.checkin).format('YYYY-MM-DD') + 'T12:00:00', checkout: dayjs(v.checkout).format('YYYY-MM-DD') + 'T11:59:59', nights, net_income: Number(net).toFixed(2) ? Number(Number(net).toFixed(2)) : net, avg_nightly_price: Number(avg).toFixed(2) ? Number(Number(avg).toFixed(2)) : avg, price: Number(price).toFixed(2) ? Number(Number(price).toFixed(2)) : price, total_payment_raw: isBooking ? (Number(totalPaymentRaw).toFixed(2) ? Number(Number(totalPaymentRaw).toFixed(2)) : totalPaymentRaw) : undefined, cleaning_fee: Number(cleaning).toFixed(2) ? Number(Number(cleaning).toFixed(2)) : cleaning, payment_currency: (v.payment_currency || 'AUD'), count_in_income: v.count_in_income != null ? !!v.count_in_income : ((v.status || '') === 'canceled' ? false : true) }
    let res: Response | null = null
    try {
      res = await fetch(`${API_BASE}/orders/${current?.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ ...payload, force: true }) })
    } catch (e: any) {
      message.error('网络连接失败，无法连接订单服务，请检查网络后重试')
      return
    }
    if (res!.ok) {
      const lateFee = getLateCheckoutAmount(v)
      const cancelFee = Number(v.cancel_fee || 0)
      await syncLinkedIncome({ orderId: current?.id, amount: lateFee, category: 'late_checkout', note: 'Late checkout income', propertyId: v.property_id, occurredAt: dayjs(v.checkout).format('YYYY-MM-DD') })
      if ((v.status || '') === 'canceled') await syncLinkedIncome({ orderId: current?.id, amount: cancelFee, category: 'cancel_fee', note: 'Cancelation fee', propertyId: v.property_id, occurredAt: dayjs(v.checkout).format('YYYY-MM-DD') })
      message.success('订单已更新'); setEditOpen(false); load()
    }
    else {
      let body: any = null
      try {
        const text = await res!.text()
        body = text ? JSON.parse(text) : null
      } catch {}
      showOrderUpdateFailure(res!.status, body)
    }
  }

  async function proceedCreateForce() {
    if (creatingOrder) return
    setCreatingOrder(true)
    const v = form.getFieldsValue()
    const nights = v.checkin && v.checkout ? Math.max(0, dayjs(v.checkout).diff(dayjs(v.checkin), 'day')) : 0
    const isBooking = String(v.source || '').toLowerCase().includes('book')
    const totalPaymentRaw = isBooking ? Number(v.total_payment_raw ?? 0) : null
    const price = isBooking ? Number((Number(totalPaymentRaw || 0) * BOOKING_NET_RATE).toFixed(2)) : Number(v.price || 0)
    const cleaning = Number(v.cleaning_fee || 0)
    const lateFee = getLateCheckoutAmount(v)
    const cancelFee = Number(v.cancel_fee || 0)
    const net = computeLandlordRentNet(price, cleaning, v.status, cancelFee)
    const avg = nights > 0 ? Number((net / nights).toFixed(2)) : 0
    const selectedNew = (Array.isArray(properties) ? properties : []).find(p => p.id === v.property_id)
    const payload = {
      source: v.source,
      stay_type: v.stay_type || 'guest',
      status: v.status || 'confirmed',
      property_id: v.property_id,
      property_code: v.property_code || selectedNew?.code || selectedNew?.address || v.property_id,
      confirmation_code: v.confirmation_code,
      guest_name: v.guest_name,
      guest_phone: v.guest_phone,
      note: v.note,
      checkin: v.checkin.format('YYYY-MM-DD') + 'T12:00:00',
      checkout: v.checkout.format('YYYY-MM-DD') + 'T11:59:59',
      price: Number(price).toFixed(2) ? Number(Number(price).toFixed(2)) : price,
      total_payment_raw: isBooking ? (Number(totalPaymentRaw).toFixed(2) ? Number(Number(totalPaymentRaw).toFixed(2)) : totalPaymentRaw) : undefined,
      cleaning_fee: Number(cleaning).toFixed(2) ? Number(Number(cleaning).toFixed(2)) : cleaning,
      net_income: Number(net).toFixed(2) ? Number(Number(net).toFixed(2)) : net,
      avg_nightly_price: Number(avg).toFixed(2) ? Number(Number(avg).toFixed(2)) : avg,
      nights,
      currency: 'AUD',
      force: true
    }
    try {
      const res = await fetch(`${API_BASE}/orders/sync?force=true`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) })
      if (res.status === 201 || res.status === 200) {
        const created = await res.json().catch(()=>null)
        message.success(res.status===201 ? '订单已创建' : '已覆盖更新重复订单')
        setDupOpen(false); setOpen(false); form.resetFields(); load()
        const lateFee2 = getLateCheckoutAmount(v)
        const cancelFee2 = Number(v.cancel_fee || 0)
        await syncLinkedIncome({ orderId: created?.id, amount: lateFee2, category: 'late_checkout', note: 'Late checkout income', propertyId: v.property_id, occurredAt: v.checkout.format('YYYY-MM-DD') })
        if ((v.status || '') === 'canceled') await syncLinkedIncome({ orderId: created?.id, amount: cancelFee2, category: 'cancel_fee', note: 'Cancelation fee', propertyId: v.property_id, occurredAt: v.checkout.format('YYYY-MM-DD') })
      } else {
        const j = await res.json().catch(()=>({}))
        message.error(j?.message || '覆盖创建失败')
      }
    } finally {
      setCreatingOrder(false)
    }
  }

  async function resolveImport(id: string, property_id?: string) {
    if (!property_id) { message.warning('请选择房号'); return }
    try {
      const res = await fetch(`${API_BASE}/orders/import/resolve/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ property_id }) })
      if (res.ok || res.status === 201) { message.success('已导入到订单'); setUnmatched(u => u.filter(x => x.id !== id)); load() } else { const j = await res.json().catch(()=>({} as any)); message.error(j?.message || '导入失败') }
    } catch { message.error('导入失败') }
  }

  function money(v?: number) { const n = Number(v || 0); if (!isFinite(n)) return ''; return Number(n.toFixed(2)).toFixed(2) }
  function sourceLabel(source?: any): string {
    const raw = String(source || '').trim()
    const s = raw.toLowerCase()
    if (!s) return ''
    if (s === 'offline') return 'Direct reservation'
    if (s === 'other') return 'Other source'
    if (s === 'booking' || s.includes('book')) return 'booking.com'
    if (s === 'airbnb' || s.includes('airbnb')) return 'airbnb'
    return raw
  }
  function matchesPlatformFilter(order: any): boolean {
    return platformFilter === 'all' || orderSourcePlatform(order?.source) === platformFilter
  }
  const columns = [
    { title: '房号', dataIndex: 'property_code', fixed: 'left' as const, width: 120, render: (_: any, r: Order) => {
      const label = getPropertyCodeLabel(r)
      const hasDed = Number(((r as any).internal_deduction ?? (r as any).internal_deduction_total ?? 0)) > 0
      return hasDed ? (<Space><span>{label}</span><Tag color="red">扣减</Tag></Space>) : label
    } },
    { title: '确认码', dataIndex: 'confirmation_code' },
    { title: '来源', dataIndex: 'source', render: (v: any) => sourceLabel(v) },
    { title: '付款币种', dataIndex: 'payment_currency', render: (v:any)=> (v || 'AUD') },
    { title: '客人', dataIndex: 'guest_name' },
    // 可按需求增加显示客人电话
    { title: '入住', dataIndex: 'checkin', render: (_: any, r: Order) => fmtDay((r as any).__src_checkin || r.checkin) },
    { title: '退房', dataIndex: 'checkout', render: (_: any, r: Order) => fmtDay((r as any).__src_checkout || r.checkout) },
    { title: '邮件时间', dataIndex: 'email_header_at', render: (v:any)=> v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '',
      sorter: (a: any, b: any) => { const av = a.email_header_at ? dayjs(a.email_header_at).valueOf() : 0; const bv = b.email_header_at ? dayjs(b.email_header_at).valueOf() : 0; return av - bv },
      sortDirections: ['ascend','descend'], sortOrder: sortKey==='email_header_at' ? sortOrder : undefined },
    { title: '天数', dataIndex: 'nights', render: (_: any, r: Order) => {
      if (!monthFilter) return Number(((r as any).__src_nights ?? r.nights ?? 0))
      return calcOrderMonthAmounts(r as any, monthFilter).nightsMonth
    } },
    { title: '当月租金(AUD)', dataIndex: 'price', render: (_:any, r:Order)=> monthFilter ? money(calcOrderMonthAmounts(r as any, monthFilter).visibleNetMonth) : money(getOrderTotalRent(r)) },
    { title: '订单总租金', dataIndex: '__src_price', render: (_:any, r:Order)=> {
      const total = hasAmountValue((r as any).total_payment_raw) ? Number((r as any).total_payment_raw) : getOrderTotalRent(r)
      const ded = Number((r as any).internal_deduction_total ?? (r as any).internal_deduction ?? 0)
      const visibleTotal = Math.max(0, Number((Number(total || 0) - ded).toFixed(2)))
      return money(visibleTotal)
    } },
    { title: '清洁费', dataIndex: 'cleaning_fee', render: (_:any, r:Order)=> monthFilter ? money(calcOrderMonthAmounts(r as any, monthFilter).cleanMonth) : money(r.cleaning_fee) },
    { title: '房东净租金', dataIndex: 'net_income', render: (_:any, r:Order)=> {
      if (monthFilter) return money(calcOrderMonthAmounts(r as any, monthFilter).visibleNetMonth)
      const st = String((r as any).status || '').toLowerCase()
      const isCanceled = st.includes('cancel')
      const include = (!isCanceled) || !!((r as any).count_in_income)
      const net = getLandlordNetIncomeForOrder(r)
      const ded = Number((r as any).internal_deduction_total ?? (r as any).internal_deduction ?? 0)
      return money(include ? Number((net - ded).toFixed(2)) : 0)
    } },
    { title: '晚均价', dataIndex: 'avg_nightly_price', render: (_:any, r:Order)=> {
      if (monthFilter) return money(calcOrderMonthAmounts(r as any, monthFilter).avgMonth)
      const nights = Number((r as any).__src_nights ?? r.nights ?? 0) || 0
      if (nights <= 0) return money(0)
      const st = String((r as any).status || '').toLowerCase()
      const isCanceled = st.includes('cancel')
      const include = (!isCanceled) || !!((r as any).count_in_income)
      const net = getLandlordNetIncomeForOrder(r)
      const ded = Number((r as any).internal_deduction_total ?? (r as any).internal_deduction ?? 0)
      const visible = include ? Math.max(0, Number((net - ded).toFixed(2))) : 0
      return money(visible / nights)
    } },
    { title: '状态', dataIndex: 'status', render: (v:any)=> {
      const s = String(v||'').toLowerCase()
      const isConfirmed = s === 'confirmed'
      const isCanceled = s === 'cancelled' || s === 'canceled'
      const color = isConfirmed ? 'green' : (isCanceled ? 'red' : 'default')
      return <Tag color={color}>{s || '-'}</Tag>
    } },
    { title: '清洁同步', dataIndex: 'cleaning_sync', render: (_: any, r: Order) => {
      const cs: any = (r as any).cleaning_sync
      if (!cs) return <Tag>-</Tag>
      const st = String(cs.status || '')
      if (st === 'skipped') return <Tag>-</Tag>
      const color = st === 'done' ? 'green' : (st === 'failed' ? 'red' : (st === 'running' ? 'blue' : 'gold'))
      const txt = st ? `${st}${cs.attempts != null ? `(${Number(cs.attempts)})` : ''}` : '-'
      return <Tag color={color}>{txt}</Tag>
    } },
    { title: '到账', dataIndex: 'payment_received', render: (v:any)=> v ? <Tag color="green">已到账</Tag> : <Tag>未到账</Tag> },
    { title: '操作', fixed: 'right' as const, width: 'var(--orders-action-column-width)', render: (_: any, r: Order) => (
      <TableRowActions actions={[
        {
          key: 'detail',
          label: '查看',
          onClick: () => openDetail(r),
        },
        {
          key: 'edit',
          label: '编辑',
          hidden: !hasPerm('order.write'),
          onClick: () => openEdit(r),
        },
        {
          key: 'retry-cleaning-sync',
          label: '重试同步',
          hidden: !hasPerm('order.manage') || String(((r as any).cleaning_sync || {}).status || '') !== 'failed',
          onClick: async () => {
            try {
              const res = await fetch(`${API_BASE}/orders/${r.id}/cleaning-sync/retry`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({}) })
              if (res.ok) { message.success('已重新排队同步'); load() }
              else { const j = await res.json().catch(()=>({})); message.error(j?.message || `操作失败（HTTP ${res.status}）`) }
            } catch { message.error('操作失败') }
          },
        },
        {
          key: 'confirm-payment',
          label: '确认到账',
          hidden: !hasPerm('order.confirm_payment') || !!((r as any).payment_received),
          onClick: async () => {
            const res = await fetch(`${API_BASE}/orders/${r.id}/confirm-payment`, { method: 'POST', headers: { ...authHeaders() } })
            if (res.ok) {
              message.success('已确认到账')
              setData(prev => prev.map(x => x.id === r.id ? ({ ...x, payment_received: true } as any) : x))
            } else { const j = await res.json().catch(()=>({})); message.error(j?.message || '操作失败') }
          },
        },
        {
          key: 'unconfirm-payment',
          label: '取消到账',
          danger: true,
          hidden: !hasPerm('order.confirm_payment') || !((r as any).payment_received),
          onClick: () => {
            Modal.confirm({
              title: '取消到账确认',
              content: '确定要取消“已到账”状态吗？（用于误点回退）',
              okText: '取消到账',
              okType: 'danger',
              cancelText: '返回',
              onOk: async () => {
                const res = await fetch(`${API_BASE}/orders/${r.id}/unconfirm-payment`, { method: 'POST', headers: { ...authHeaders() } })
                if (res.ok) {
                  message.success('已取消到账')
                  setData(prev => prev.map(x => x.id === r.id ? ({ ...x, payment_received: false } as any) : x))
                } else { const j = await res.json().catch(()=>({})); message.error(j?.message || '操作失败') }
              }
            })
          },
        },
        {
          key: 'delete',
          label: '删除',
          danger: true,
          hidden: !hasPerm('order.write'),
          onClick: () => {
            Modal.confirm({
              title: '确认删除订单',
              content: `确定删除订单（房号：${r.property_code || ''}，入住：${r.checkin || ''}）？`,
              okText: '删除',
              okType: 'danger',
              cancelText: '取消',
              onOk: async () => {
                const res = await fetch(`${API_BASE}/orders/${r.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })
                if (res.ok) { message.success('订单已删除'); load() }
                else { let msg = `删除失败（HTTP ${res.status}）`; try { const j = await res.json(); if (j?.message) msg = j.message } catch { try { const t = await res.text(); if (t) msg = t } catch {} } message.error(msg) }
              }
            })
          },
        },
      ]} />
    ) },
  ]

  const sourceColor: Record<string, string> = {
    airbnb: '#FF9F97',
    booking: '#98B6EC',
    offline: '#DC8C03',
    other: '#98B6EC'
  }
  const sourceStyle: Record<string, { bg: string; border: string; text: string }> = {
    airbnb: { bg: '#FFE4E6', border: '#FB7185', text: '#881337' },
    booking: { bg: '#DBEAFE', border: '#60A5FA', text: '#1E3A8A' },
    offline: { bg: '#F3F4F6', border: '#9CA3AF', text: '#111827' },
    other: { bg: '#F3F4F6', border: '#9CA3AF', text: '#111827' },
  }
  const statusStyle: Record<string, { bg: string; border: string; text: string }> = {
    confirmed: { bg: 'rgba(152,182,236,0.20)', border: '#5A8AD6', text: '#214A8B' },
    canceled: { bg: 'rgba(255,159,151,0.20)', border: '#F28F87', text: '#7A2E2A' },
    cancelled: { bg: 'rgba(255,159,151,0.20)', border: '#F28F87', text: '#7A2E2A' },
  }

  const baseMonth = calMonth || dayjs()
  const monthStart = baseMonth.startOf('month')
  const monthEnd = baseMonth.endOf('month')
  const gotoGuardRef = useRef(false)
  function platformKey(ep: any): 'airbnb'|'booking'|'other' {
    const raw = String((ep?.order?.source ?? ep?.platform ?? ep?.source ?? ep?.channel ?? ep?.provider ?? 'other')).toLowerCase()
    return raw.includes('airbnb') ? 'airbnb' : (raw.includes('book') ? 'booking' : 'other')
  }
  const calendarVisibleOrders = useMemo(() => filterOrdersForCalendar(data, {
    propertyId: calPid,
    platformFilter,
  }), [data, calPid, platformFilter])
  const calendarEvents = useMemo(() => {
    return calendarVisibleOrders.map(o => {
      const stKey = String((o as any).status || '').toLowerCase()
      const styleToken = statusStyle[stKey] || (sourceStyle[o.source || 'other'] || { bg: '#F3F4F6', border: '#9CA3AF', text: '#111827' })
      const ded = Number((o as any).internal_deduction_total ?? (o as any).internal_deduction ?? 0)
      const net = getLandlordNetIncomeForOrder(o)
      const visibleNet = Math.max(0, Number((net - ded).toFixed(2)))
      return {
        id: String(o.id),
        title: `${o.guest_name || ''}   $${money(visibleNet)}`,
        start: String(o.checkin || '').slice(0,10),
        end: String(o.checkout || '').slice(0,10),
        allDay: true,
        extendedProps: { styleToken, order: o },
      }
    })
  }, [calendarVisibleOrders])
  const laneMap = useMemo(() => {
    try {
      const segs = buildSegments(
        calendarEvents.map(e => ({ id: e.id, checkin: e.start as any, checkout: e.end as any })) as any,
        monthStart,
        monthEnd
      )
      return placeIntoLanes(segs)
    } catch { return {} as Record<string, number> }
  }, [calendarEvents, monthStart.valueOf(), monthEnd.valueOf()])
  useEffect(() => {
    try {
      if (view === 'calendar' && calApi) {
        if (gotoGuardRef.current) {
          gotoGuardRef.current = false
          return
        }
        calApi.gotoDate((calMonth || dayjs()).startOf('month').toDate())
      }
    } catch {}
  }, [calMonth, view, calApi])
  function dayStr(v: any): string { try { return toDayStr(v) } catch { return '' } }
  function applySort(list: any[]): any[] {
    return sortOrders(list as any, sortKey, sortOrder)
  }
  function splitOrderByMonths(o: Order): (Order & { __rid?: string })[] {
    const ciDay = dayStr(o.checkin)
    const coDay = dayStr(o.checkout)
    const ci = dayjs(ciDay).startOf('day')
    const co = dayjs(coDay).startOf('day')
    const totalNights = Math.max(0, co.diff(ci, 'day'))
    if (totalNights <= 0) return []
    const totalCleaning = Number(o.cleaning_fee || 0)
    const netTotal = getOrderStoredNet(o)
    const totalPrice = getOrderTotalRent(o)
    const dailyNet = totalNights ? (Number(netTotal.toFixed(2)) / totalNights) : 0
    const segments: (Order & { __rid?: string })[] = []
    let s = ci
    while (s.isBefore(co)) {
      const boundary = s.add(1, 'month').startOf('month')
      const e = co.isBefore(boundary) ? co : boundary
      const nights = Math.max(0, e.startOf('day').diff(s.startOf('day'), 'day'))
      const net = Number((dailyNet * nights).toFixed(2))
      const clean = e.isSame(co) ? totalCleaning : 0
      const price = Number((net + clean).toFixed(2))
      const avg = nights > 0 ? Number((net / nights).toFixed(2)) : 0
      const __rid = `${o.id}|${s.format('YYYYMM')}`
      segments.push({ ...o, __rid, __src_checkin: o.checkin, __src_checkout: o.checkout, __src_price: totalPrice, __src_cleaning_fee: totalCleaning, __src_net_income: Number(netTotal.toFixed(2)), __src_nights: totalNights, checkin: s.format('YYYY-MM-DD') + 'T12:00:00', checkout: e.format('YYYY-MM-DD') + 'T11:59:59', nights, price, cleaning_fee: clean, net_income: net, avg_nightly_price: avg } as any)
      s = e
    }
    return segments
  }
  const monthOrders = calendarVisibleOrders.filter(o => {
    const ciDay = dayStr(o.checkin)
    const coDay = dayStr(o.checkout)
    if (!ciDay || !coDay) return false
    const ms = monthStart.format('YYYY-MM-DD')
    const me = monthEnd.format('YYYY-MM-DD')
    return coDay > ms && ciDay < me
  })
  const orderLane = (function(){
    const segs = buildSegments(monthOrders as any, monthStart, monthEnd)
    return placeIntoLanes(segs)
  })()
  function dayCell(date: any) {
    if (!calPid) return null
    const dateStr = dayjs(date).format('YYYY-MM-DD')
    const orders = sortOrders(
      calendarVisibleOrders
      .filter(o => {
        const ciDay = dayStr(o.checkin)
        const coDay = dayStr(o.checkout)
        return ciDay && coDay && ciDay <= dateStr && coDay > dateStr
      }) as any,
      sortKey,
      sortOrder
    )
    if (!orders.length) return null
    const visibleLimit = 5
    const extraCount = Math.max(0, orders.length - visibleLimit)
    return (
      <div style={{ position:'relative', minHeight: 104, overflow:'visible' }}>
        {orders.slice(0, visibleLimit).map((o)=> {
          const accent = sourceColor[o.source || 'other'] || '#999'
          const stKey = String((o as any).status || '').toLowerCase()
          const styleToken = statusStyle[stKey] || (sourceStyle[o.source || 'other'] || { bg: 'rgba(153,153,153,0.18)', border: '#999', text: '#333' })
          const ciDay = dayStr(o.checkin)
          const coDay = dayStr(o.checkout)
          const isStart = ciDay === dateStr
          const nextStr = dayjs(dateStr).add(1,'day').format('YYYY-MM-DD')
          const isEnd = coDay === nextStr // last day shown is checkout-1
          const radiusLeft = isStart ? 12 : 0
          const radiusRight = isEnd ? 12 : 0
          const lane = orderLane[o.id!] || 0
          const tipTitle = (
            <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
              <div style={{ fontWeight:600 }}>{o.guest_name || ''}</div>
              <div>房号：{getPropertyCodeLabel(o as Order)}</div>
              <div>入住：{fmtDay((o as any).__src_checkin || o.checkin)}，退房：{fmtDay((o as any).__src_checkout || o.checkout)}</div>
              <div>总租金：${money(getOrderTotalRent(o))}，清洁费：${money((o as any).__src_cleaning_fee ?? o.cleaning_fee)}</div>
              <div>房东净租金：${money(getLandlordNetIncomeForOrder(o))}</div>
              <div>确认码：{(o as any).confirmation_code || ''}</div>
            </div>
          )
          return (
            <Tooltip title={tipTitle} mouseEnterDelay={0.1}>
            <div
              key={o.id}
              className="order-bar"
              style={{
                position:'absolute',
                left: -50,
                right: -50,
                top: 8 + lane * 36,
                height: 30,
                background: styleToken.bg,
                color: styleToken.text,
                borderRadius: `${radiusLeft}px ${radiusRight}px ${radiusRight}px ${radiusLeft}px`,
                padding:'0 10px',
                display:'flex',
                alignItems:'center',
                justifyContent:'space-between',
                fontSize:12,
                lineHeight:'18px',
                borderStyle: 'solid',
                borderColor: styleToken.border,
                borderWidth: 1.5,
                borderLeftWidth: isStart ? 1.5 : 0,
                borderRightWidth: isEnd ? 1.5 : 0,
                boxShadow:'0 1px 0 rgba(0,0,0,0.06)',
                transition:'box-shadow .2s ease, border-color .2s ease',
                cursor:'pointer'
              }}
              onClick={()=> openDetail(String((o as any).id))}
            >
              <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth: isStart ? '70%' : '48%', opacity: isStart ? 1 : 0.75 }}>
                {isStart ? `${(o.guest_name || '').toString()}` : ''}
              </span>
              <span style={{ fontWeight: 600, color: styleToken.text, opacity: isEnd ? 1 : 0.75 }}>
                {isEnd ? `$${money(getOrderTotalRent(o))}` : ''}
              </span>
            </div>
            </Tooltip>
          )
        })}
        {extraCount > 0 ? (
          <div style={{ position:'absolute', right: 6, bottom: 6, fontSize:12, color:'#8c8c8c' }}>+{extraCount} more</div>
        ) : null}
      </div>
    )
  }

  if (!mounted) {
    return (
      <Card title={<span className={styles.ordersTitle}>订单管理</span>} className={styles.ordersCard}>
        <div style={{ height: 420 }} />
      </Card>
    )
  }

  return (
    <Card
      title={<span className={styles.ordersTitle}>订单管理</span>}
      className={styles.ordersCard}
      extra={(
        <div className={styles.ordersActionBar}>
          {hasPerm('order.sync') ? <Button type="primary" onClick={() => setOpen(true)}>新建订单</Button> : null}
          {hasPerm('order.manage') ? <Button onClick={() => setImportOpen(true)}>批量导入</Button> : null}
          {hasPerm('order.manage') ? <Button onClick={manualSyncOrders} disabled={syncing || zeroAmountBackfillLoading}>手动同步订单</Button> : null}
          {hasPerm('order.manage') ? <Button onClick={backfillZeroAmountAirbnbOrders} loading={zeroAmountBackfillLoading}>回补0金额订单</Button> : null}
          {hasPerm('order.manage') ? <Button className={styles.ordersActionWide} onClick={openFailures}>失败订单邮件手动入库</Button> : null}
        </div>
      )}
    >
      <div className={styles.ordersToolbar}>
        <div className={styles.ordersToolbarPrimary}>
          <Radio.Group value={view} onChange={(e)=>setView(e.target.value)}>
            <Radio.Button value="list">列表</Radio.Button>
            <Radio.Button value="calendar">日历</Radio.Button>
          </Radio.Group>
          <Select value={`${sortKey}:${sortOrder}`} onChange={(v)=>{ const [k, o] = String(v).split(':') as any; setSortKey(k); setSortOrder(o) }}
            options={[
              { value: 'email_header_at:descend', label: '按邮件时间(新→旧)' },
              { value: 'email_header_at:ascend', label: '按邮件时间(旧→新)' },
              { value: 'checkin:ascend', label: '按入住(早→晚)' },
              { value: 'checkin:descend', label: '按入住(晚→早)' },
              { value: 'checkout:ascend', label: '按退房(早→晚)' },
              { value: 'checkout:descend', label: '按退房(晚→早)' }
            ]}
          />
        </div>
        {view==='list' ? (
          <div className={styles.ordersToolbarFilters}>
            <div className={styles.ordersSearchGroup}>
              <Input className={styles.ordersSearchInput} placeholder="按房号搜索" allowClear value={codeQuery} onChange={(e) => setCodeQuery(e.target.value)} />
              <Input className={styles.ordersSearchInput} placeholder="按确认码搜索" allowClear value={confQuery} onChange={(e) => setConfQuery(e.target.value)} onPressEnter={() => jumpToCalendarByConfirmationCode(confQuery)} />
            </div>
            <Select className={styles.ordersPlatformSelect} value={platformFilter} onChange={(v)=>setPlatformFilter(v as PlatformFilter)} options={PLATFORM_FILTER_OPTIONS} />
            <div className={styles.ordersJumpRow}>
              <Button onClick={() => jumpToCalendarByConfirmationCode(confQuery)}>跳转日历</Button>
              <DatePicker picker="month" value={monthFilter as any} onChange={setMonthFilter as any} allowClear placeholder="选择月份(可选)" />
            </div>
            <DatePicker.RangePicker className={styles.ordersRangePicker} onChange={(v) => setDateRange(v as any)} format="DD/MM/YYYY" />
            <Checkbox checked={hasDeductionOnly} onChange={(e) => setHasDeductionOnly(!!e.target.checked)}>有减扣</Checkbox>
          </div>
        ) : (
          <div className={styles.ordersCalendarFilters}>
            <DatePicker picker="month" value={calMonth} onChange={setCalMonth as any} />
            <Select className={styles.ordersPropertySelect} showSearch optionFilterProp="label" filterOption={(input, option)=> String((option as any)?.label||'').toLowerCase().includes(String(input||'').toLowerCase())} placeholder="选择房号" value={calPid} onChange={setCalPid} options={sortActivePropertiesByRegionThenCode(properties).map(p=>({value:p.id,label:p.code||p.id}))} />
            <Select className={styles.ordersPlatformSelect} value={platformFilter} onChange={(v)=>setPlatformFilter(v as PlatformFilter)} options={PLATFORM_FILTER_OPTIONS} />
            <Button onClick={async () => {
              if (!calPid) { message.warning('请选择房号'); return }
              if (!calRef.current) return
              const style = `
                <style>
                  html, body { font-family: 'Times New Roman', Times, serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                  @page { margin: 12mm; size: A4 landscape; }
                  body { width: 277mm; margin: 0 auto; }
                  .cal-header { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
                  .cal-title { font-size:18px; font-weight:700; }
                </style>
              `
              const iframe = document.createElement('iframe')
              iframe.style.position = 'fixed'
              iframe.style.left = '-9999px'
              iframe.style.top = '-9999px'
              iframe.style.width = '0'
              iframe.style.height = '0'
              document.body.appendChild(iframe)
              const doc = iframe.contentDocument || (iframe as any).document
              const prop = properties.find(p=>p.id===calPid)
              const header = `<div class="cal-header"><div class="cal-title">订单日历 ${calMonth.format('YYYY-MM')}</div><div>${prop?.code || ''} ${prop?.address || ''}</div></div>`
              const html = `<html><head><title>Order Calendar</title>${style}<base href="${location.origin}"></head><body>${header}${calRef.current.innerHTML}</body></html>`
              doc.open(); doc.write(html); doc.close()
              await new Promise(r => setTimeout(r, 50))
              try { (iframe.contentWindow as any).focus(); (iframe.contentWindow as any).print() } catch {}
              setTimeout(() => { try { document.body.removeChild(iframe) } catch {} }, 500)
            }}>导出日历</Button>
          </div>
        )}
      </div>
      {view==='list' ? (
        <Table
          className={styles.ordersTable}
          rowKey={(r) => String((r as any).__rid || r.id)}
          columns={columns as any}
          onRow={(record: any) => ({
            onClick: (e: any) => {
              const t = e?.target as any
              const hit = t?.closest?.('button,a,input,textarea,select,option,.ant-select,.ant-dropdown,.ant-checkbox-wrapper,.ant-popover,.ant-modal,.ant-drawer')
              if (hit) return
              openDetail(record)
            },
            style: { cursor: 'pointer' },
          })}
          dataSource={(function(){
            const ms = (monthFilter || dayjs()).startOf('month')
            const me = ms.add(1, 'month').startOf('month')
            const input = String(codeQuery || '').trim().toLowerCase()
            const confInput = String(confQuery || '').trim().toLowerCase()
            if (confInput) {
              const raw = (Array.isArray(data) ? data : []).map((o: any) => {
                const ciStr = String(o.checkin || '').slice(0,10)
                const coStr = String(o.checkout || '').slice(0,10)
                const ci = dayjs(ciStr, 'YYYY-MM-DD', true)
                const co = dayjs(coStr, 'YYYY-MM-DD', true)
                const nights = (ci.isValid() && co.isValid()) ? Math.max(0, co.diff(ci, 'day')) : Number(o.nights || 0)
                return normalizeOrderListAmounts(o, nights)
              })
              const filtered1 = raw.filter(o => {
                return matchesOrderTextFilters(o, input, confInput)
              })
              return applySort(filtered1)
            }
            if (monthFilter) {
              const baseSegs: (Order & { __rid?: string })[] = monthSegments(data as any, ms) as any
              const rowsPrimary = baseSegs.filter(o => {
                const rangeOk = !dateRange || (
                  (!dateRange[0] || dayjs(o.checkout).diff(dateRange[0], 'day') > 0) &&
                  (!dateRange[1] || dayjs(o.checkin).diff(dateRange[1], 'day') <= 0)
                )
                return matchesOrderTextFilters(o, input, confInput) && rangeOk
              })
              if (rowsPrimary.length) return applySort(rowsPrimary)
            }
            // 默认显示原始订单（全部），可选按月份/范围筛选
            const raw = (Array.isArray(data) ? data : []).map((o: any) => {
              const ciStr = String(o.checkin || '').slice(0,10)
              const coStr = String(o.checkout || '').slice(0,10)
              const ci = dayjs(ciStr, 'YYYY-MM-DD', true)
              const co = dayjs(coStr, 'YYYY-MM-DD', true)
              const nights = (ci.isValid() && co.isValid()) ? Math.max(0, co.diff(ci, 'day')) : Number(o.nights || 0)
              return normalizeOrderListAmounts(o, nights)
            })
            const filtered2 = raw.filter(o => {
              const ci = dayjs(String(o.checkin || '').slice(0,10))
              const co = dayjs(String(o.checkout || '').slice(0,10))
              const monthOverlap = !monthFilter ? true : (ci.isValid() && co.isValid() ? (ci.isBefore(me) && co.isAfter(ms)) : true)
              const rangeOk = !dateRange || (
                (!dateRange[0] || dayjs(o.checkout).diff(dateRange[0], 'day') > 0) &&
                (!dateRange[1] || dayjs(o.checkin).diff(dateRange[1], 'day') <= 0)
              )
              return matchesOrderTextFilters(o, input, confInput) && monthOverlap && rangeOk
            })
            return applySort(filtered2)
          })()}
          pagination={{ defaultPageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }}
          scroll={{ x: 'max-content' }}
        />
      ) : (
        <div className={styles.ordersCalendarViewport}>
          <div ref={calRef} className={`${styles.ordersCalendarCanvas} landlord-calendar`}>
            <FullCalendar
              plugins={[dayGridPlugin, interactionPlugin]}
              initialView="dayGridMonth"
              headerToolbar={{ start: '', center: '', end: '' }}
              height="auto"
              fixedWeekCount={true}
              firstDay={0}
              eventOrder="-duration,-start,-id"
              eventOrderStrict={true}
              editable={false}
              selectable={false}
              eventStartEditable={false}
              eventDurationEditable={false}
              initialDate={(calMonth || dayjs()).format('YYYY-MM-DD')}
              dayHeaderContent={(args) => {
                const labels = ['Su','Mo','Tu','We','Th','Fr','Sa']
                const idx = dayjs(args.date).day()
                return labels[idx]
              }}
              datesSet={(arg) => {
                const start = (arg as any)?.view?.currentStart || arg.startStr
                const d = dayjs(start)
                gotoGuardRef.current = true
                setCalMonth(d)
                try { setCalApi((arg as any)?.view?.calendar || null) } catch {}
              }}
              eventDidMount={(info) => {
                try {
                  info.el.removeAttribute('title')
                  info.el.setAttribute('aria-label', '')
                  info.el.setAttribute('tabindex', '-1')
                } catch {}
              }}
              events={calendarEvents}
              eventClassNames={(arg) => {
                const k = platformKey((arg.event.extendedProps as any) || {})
                const lane = laneMap[arg.event.id] ?? 0
                return ['mz-evt', `mz-evt--${k}`, `mz-lane-${lane}`]
              }}
              eventContent={(arg) => {
                const st = (arg.event.extendedProps as any)?.styleToken || { bg:'#eee', border:'#ddd', text:'#333' }
                const wrapper = document.createElement('div')
                wrapper.className = 'mz-booking flex items-center justify-between text-xs'
                wrapper.style.borderWidth = '2px'
                wrapper.style.borderStyle = 'solid'
                wrapper.style.width = '100%'
                wrapper.style.height = '28px'
                wrapper.style.padding = '0 8px'
                wrapper.style.boxSizing = 'border-box'
                wrapper.style.alignItems = 'center'
                const left = document.createElement('span')
                left.className = 'bar-left'
                left.style.overflow = 'hidden'
                left.style.textOverflow = 'ellipsis'
                left.style.whiteSpace = 'nowrap'
                left.style.fontWeight = '500'
                left.textContent = String((arg.event.extendedProps as any)?.order?.guest_name || '')
                const right = document.createElement('span')
                right.className = 'bar-right'
                right.style.fontWeight = '600'
                const order = ((arg.event.extendedProps as any)?.order as any) || {}
                const total = getOrderTotalRent(order)
                const cleaning = Number(order.__src_cleaning_fee ?? order.cleaning_fee ?? 0)
                const ded = Number(order.internal_deduction_total ?? order.internal_deduction ?? 0)
                const net = getLandlordNetIncomeForOrder(order)
                const visibleNet = Math.max(0, Number((net - ded).toFixed(2)))
                right.textContent = `$${money(visibleNet)}`
                try {
                  const ci = String(order.checkin || '').slice(0, 10)
                  const co = String(order.checkout || '').slice(0, 10)
                  const nights = (ci && co) ? Math.max(0, dayjs(co).diff(dayjs(ci), 'day')) : Number(order.nights || 0)
                  const visibleTotal = Math.max(0, Number((total - ded).toFixed(2)))
                  const status = String(order.status || '')
                  const lines = [
                    `客人：${String(order.guest_name || '')}`,
                    `房号：${String(order.property_code || '')}`,
                    `入住：${ci || '-'}`,
                    `退房：${co || '-'}`,
                    `晚数：${isFinite(nights) ? String(nights) : '-'}`,
                    `订单总租金：$${money(visibleTotal)}`,
                    `清洁费：$${money(cleaning)}`,
                    `内部扣减：$${money(ded)}`,
                    `房东净租金：$${money(visibleNet)}`,
                    `状态：${status || '-'}`,
                    `确认码：${String(order.confirmation_code || '')}`,
                    `来源：${sourceLabel(order.source)}`,
                  ].filter(x => x.trim() !== '' && !x.endsWith('：'))
                  wrapper.title = lines.join('\n')
                } catch {}
                wrapper.appendChild(left)
                wrapper.appendChild(right)
                return { domNodes: [wrapper] }
              }}
              eventClick={(info) => {
                const o = (info.event.extendedProps as any)?.order
                if (o?.id) openDetail(String(o.id))
              }}
              dayMaxEvents={true}
              eventOverlap={false}
            />
          </div>
        </div>
      )}
      <Modal
        open={open}
        onCancel={() => { if (!creatingOrder) setOpen(false) }}
        onOk={submitCreate}
        title="新建订单"
        confirmLoading={creatingOrder}
        okButtonProps={{ disabled: creatingOrder }}
        cancelButtonProps={{ disabled: creatingOrder }}
        maskClosable={!creatingOrder}
        keyboard={!creatingOrder}
      >
      <Form form={form} layout="vertical">
        <Form.Item name="confirmation_code" label="确认码" rules={[{ required: true, message: '确认码必填' }]}>
          <Input placeholder="平台订单确认码或唯一编号" />
        </Form.Item>
        <Form.Item name="source" label="来源" rules={[{ required: true }]}> 
          <Select options={[{ value: 'airbnb', label: 'airbnb' }, { value: 'booking', label: 'booking.com' }, { value: 'offline', label: 'Direct reservation' }, { value: 'other', label: 'Other source' }]} />
        </Form.Item>
        <Form.Item name="status" label="状态" initialValue="confirmed"> 
          <Select options={[{ value: 'confirmed', label: '已确认' }, { value: 'canceled', label: '已取消' }]} />
        </Form.Item>
        <Form.Item name="stay_type" label="入住类型" initialValue="guest" extra="房东自住不会计入入住率与日均指标">
          <Select options={[{ value: 'guest', label: '住客入住' }, { value: 'owner', label: '房东自住' }]} />
        </Form.Item>
        <Form.Item noStyle shouldUpdate>
          {() => {
            const st = form.getFieldValue('status')
            if (st === 'canceled') {
              return (
                <Form.Item name="count_in_income" label="算入房源营收" initialValue={false} valuePropName="checked">
                  <Checkbox />
                </Form.Item>
              )
            }
            return null
          }}
        </Form.Item>
        <Form.Item name="property_id" label="房号" rules={[{ required: true }]}> 
          <Select
            showSearch
            optionFilterProp="label"
            options={sortActivePropertiesByRegionThenCode(Array.isArray(properties) ? properties : []).map(p => ({ value: p.id, label: p.code || p.address || p.id }))}
            onChange={(val, opt) => {
              const label = (opt as any)?.label || ''
              form.setFieldsValue({ property_code: label })
            }}
          />
        </Form.Item>
        <Form.Item name="property_code" hidden><Input /></Form.Item>
        <Form.Item name="guest_name" label="客人姓名">
          <Input />
        </Form.Item>
        <Form.Item name="guest_phone" label="客人电话">
          <Input placeholder="用于生成旧/新密码（后四位）" />
        </Form.Item>
        <Form.Item name="note" label="备注">
          <Input.TextArea rows={3} />
        </Form.Item>
        <Form.Item name="checkin" label="入住" rules={[{ required: true }, { validator: async (_: any, v: any) => { const c = form.getFieldValue('checkout'); if (v && c && !v.isBefore(c, 'day')) throw new Error('入住日期必须早于退房日期') } }]}> 
          <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" disabledDate={(d) => { const c = form.getFieldValue('checkout'); return c ? d.isSame(c, 'day') || d.isAfter(c, 'day') : false }} />
        </Form.Item>
        <Form.Item name="checkout" label="退房" rules={[{ required: true }, { validator: async (_: any, v: any) => { const ci = form.getFieldValue('checkin'); if (v && ci && !ci.isBefore(v, 'day')) throw new Error('退房日期必须晚于入住日期') } }]}> 
          <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" disabledDate={(d) => { const ci = form.getFieldValue('checkin'); return ci ? d.isSame(ci, 'day') || d.isBefore(ci, 'day') : false }} />
        </Form.Item>
        <Form.Item noStyle shouldUpdate={(p, c) => p.source !== c.source || p.total_payment_raw !== c.total_payment_raw || p.price !== c.price}>
          {() => {
            const isBooking = String(form.getFieldValue('source') || '').toLowerCase().includes('book')
            if (isBooking) {
              const raw = Number(form.getFieldValue('total_payment_raw') || 0)
              const computed = Number((raw * BOOKING_NET_RATE).toFixed(2))
              return (
                <>
                  <Form.Item name="total_payment_raw" label="总租金(AUD)" rules={[{ required: true }]}>
                    <InputNumber min={0} step={1} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label={`价格(AUD，*${BOOKING_NET_RATE} 后)`}>
                    <InputNumber value={computed} disabled style={{ width: '100%' }} />
                  </Form.Item>
                </>
              )
            }
            return (
              <Form.Item name="price" label="总租金(AUD)" rules={[{ required: true }]}>
                <InputNumber min={0} step={1} style={{ width: '100%' }} />
              </Form.Item>
            )
          }}
        </Form.Item>
        <Form.Item name="cleaning_fee" label="清洁费" rules={[{ required: true }]}> 
          <InputNumber min={0} step={1} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item label="晚退收入">
          <Space>
            <Form.Item name="late_checkout" valuePropName="checked" noStyle>
              <Checkbox>晚退(+20)</Checkbox>
            </Form.Item>
            <Form.Item name="late_checkout_fee" noStyle>
              <InputNumber min={0} step={1} placeholder="自定义金额(可选)" />
            </Form.Item>
          </Space>
        </Form.Item>
        <Form.Item shouldUpdate>
          {() => {
            const st = form.getFieldValue('status')
            if (st === 'canceled') {
              return (
                <Form.Item name="cancel_fee" label="取消费(AUD)" rules={[{ required: true, message: '取消金额必填' }]}>
                  <InputNumber min={0} step={1} style={{ width: '100%' }} />
                </Form.Item>
              )
            }
            return null
          }}
        </Form.Item>
        <Form.Item shouldUpdate noStyle>
          {() => {
            const v = form.getFieldsValue()
            const nights = v.checkin && v.checkout ? Math.max(0, dayjs(v.checkout).diff(dayjs(v.checkin), 'day')) : 0
            const isBooking = String(v.source || '').toLowerCase().includes('book')
            const raw = isBooking ? Number(v.total_payment_raw || 0) : null
            const price = isBooking ? Number((Number(raw || 0) * BOOKING_NET_RATE).toFixed(2)) : Number(v.price || 0)
            const cleaning = Number(v.cleaning_fee || 0)
            const lateFee = getLateCheckoutAmount(v)
            const cancelFee = Number(v.cancel_fee || 0)
            const net = computeLandlordRentNet(price, cleaning, v.status, cancelFee)
            const avg = nights > 0 ? Number((net / nights).toFixed(2)) : 0
            return (
              <Card size="small" style={{ marginTop: 8 }}>
                <Space wrap>
                  <Tag color="blue">入住天数: {nights}</Tag>
                  {isBooking ? <Tag color="default">原始总租金: {Number(raw || 0).toFixed(2)}</Tag> : null}
                  {isBooking ? <Tag color="blue">价格(*{BOOKING_NET_RATE}): {Number(price || 0).toFixed(2)}</Tag> : null}
                  <Tag color="green">房东净租金: {Number(net).toFixed(2)}</Tag>
                  {v.late_checkout || v.late_checkout_fee ? <Tag color="purple">晚退收入: {lateFee}</Tag> : null}
                  {v.cancel_fee ? <Tag color="orange">取消费: {cancelFee}</Tag> : null}
                  <Tag color="purple">晚均价: {Number(avg).toFixed(2)}</Tag>
                </Space>
              </Card>
            )
          }}
        </Form.Item>
      </Form>
    </Modal>
    <Modal open={dupOpen} onCancel={()=> setDupOpen(false)} footer={null} title="疑似重复订单" width={900}>
      {dupLoading ? <div>校验中...</div> : null}
      {!dupLoading && dupResult && dupResult.is_duplicate ? (
        <>
          <Space style={{ marginBottom: 12 }} wrap>
            {(dupResult?.reasons || []).map((r:string)=> (<Tag key={r} color="red">{r.replace('confirmation_code_duplicate','确认码重复').replace('content_duplicate','内容重复').replace('recent_duplicate','15分钟内重复')}</Tag>))}
          </Space>
          <Table rowKey={(r:any)=> String(r.id||r.confirmation_code||'')} dataSource={Array.isArray(dupResult?.similar_orders)? dupResult.similar_orders : []} pagination={{ defaultPageSize: 5 }} size="small" scroll={{ x: 'max-content' }}
            columns={[
              { title: '房号', dataIndex: 'property_code' },
              { title: '确认码', dataIndex: 'confirmation_code' },
              { title: '客人', dataIndex: 'guest_name' },
              { title: '入住', dataIndex: 'checkin' },
              { title: '退房', dataIndex: 'checkout' },
              { title: '状态', dataIndex: 'status' },
              { title: '操作', render: (_:any, r:any)=> (<Space><Button size="small" onClick={()=> openDetail(r.id)}>查看</Button>{hasPerm('order.cancel.override') ? <Button size="small" danger onClick={async ()=> { const res = await fetch(`${API_BASE}/orders/${r.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ status: 'cancelled' }) }); if (res.ok) { message.success('已取消重复订单'); setDupOpen(false); load() } else { const j = await res.json().catch(()=>({})); message.error(j?.message || '取消失败') } }}>取消</Button> : null}</Space>) }
            ] as any}
          />
          <Space style={{ marginTop: 12 }}>
            {hasPerm('order.create.override') ? <Button type="primary" loading={creatingOrder} disabled={creatingOrder} onClick={proceedCreateForce}>继续创建（覆盖）</Button> : <Tag color="orange">无覆盖创建权限</Tag>}
            <Button disabled={creatingOrder} onClick={()=> setDupOpen(false)}>返回</Button>
          </Space>
        </>
      ) : null}
    </Modal>
    <Modal open={failOpen} onCancel={()=> setFailOpen(false)} footer={null} title="失败订单邮件（可手动入库）" width={1000}>
      <Space style={{ marginBottom: 16 }}>
        <Button size="small" onClick={openFailures} disabled={failLoading}>刷新</Button>
        <Button size="small" type="primary" onClick={async ()=>{
          try {
            const items = []
            for (const row of failRows) {
              if (!row.__pid) continue
              const identity = rawMailIdentity(row)
              if (!identity) { message.warning('邮件来源信息不完整，请刷新失败列表核对'); return }
              items.push({ ...identity, property_id: row.__pid })
            }
            if (!items.length) { message.warning('请选择房号'); return }
            const res = await fetch(`${API_BASE}/jobs/email-orders-raw/resolve-bulk`, { method: 'POST', headers: { 'Content-Type':'application/json', ...authHeaders() }, body: JSON.stringify({ items }) })
            const j = await res.json().catch(()=>null)
            if (res.ok) {
              const results = Array.isArray(j?.results) ? j.results : []
              const inserted = results.filter((r: any) => r?.ok === true).length
              const duplicate = results.filter((r: any) => r?.ok === false && r.error === 'duplicate').length
              const failed = results.length - inserted - duplicate
              if (results.length !== items.length || inserted !== j?.inserted || duplicate !== j?.duplicate ||
                  failed !== j?.failed + j?.missing) {
                message.warning('批量结果不完整，请核对失败列表')
              } else {
                const summary = `已插入 ${inserted}，重复 ${duplicate}，失败 ${failed}`
                if (failed || duplicate) message.warning(summary)
                else message.success(summary)
              }
              openFailures(); load()
            } else { message.error(j?.message || '批量插入失败') }
          } catch { message.error('批量插入失败') }
        }}>全部插入</Button>
      </Space>
      <Table size="small" loading={failLoading} rowKey={rawMailKey} dataSource={failRows} pagination={{ defaultPageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'UID', dataIndex: 'uid' },
          { title: '主题', dataIndex: 'subject', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
          { title: '确认码', dataIndex: 'confirmation_code' },
          { title: '客人', dataIndex: 'guest_name' },
          { title: 'Listing', dataIndex: 'listing_name', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
          { title: '入住', dataIndex: 'checkin', render: (v:any)=> fmtDay(v) },
          { title: '退房', dataIndex: 'checkout', render: (v:any)=> fmtDay(v) },
          { title: '天数', dataIndex: 'nights' },
          { title: '总租金', dataIndex: 'price' },
          { title: '清洁费', dataIndex: 'cleaning_fee' },
          { title: '状态', dataIndex: 'status', render: (v:any)=> <Tag color="red">{String(v||'')}</Tag> },
          { title: '失败原因', dataIndex: 'reason', render: (v:any, r:any)=> <span style={{ wordBreak:'break-word' }}>{String(v||'')}</span> },
          { title: '房号', render: (_:any, r:any)=> (
            <Select showSearch optionFilterProp="label" placeholder="选择房号" style={{ width: 220 }}
              options={sortActivePropertiesByRegionThenCode(properties).map(p=>({value:p.id,label:p.code||p.address||p.id}))}
              value={r.__pid ?? null}
              onChange={(pid)=> setFailRows(rows => rows.map(row => row === r ? { ...row, __pid: pid } : row))} />
          ) },
          { title: '操作', render: (_:any, r:any)=> (
            <Space>
              <Button size="small" type="primary" onClick={()=> manualInsertFromEmail(r)}>手动插入</Button>
            </Space>
          ) },
        ] as any}
      />
    </Modal>
    <Modal open={previewOpen} onCancel={() => setPreviewOpen(false)} footer={null} title="Airbnb 邮件预览" width={1000}>
      {previewStats ? (
        <Space style={{ marginBottom: 12 }}>
          <Tag color="blue">扫描 {Number(previewStats.scanned||0)}</Tag>
          <Tag color="green">命中 {Number(previewStats.matched||0)}</Tag>
          <Tag color="gold">跳过 {Number(previewStats.skipped||0)}</Tag>
          <Tag>新增 {Number(previewStats.inserted||0)}</Tag>
          <Tag>重复 {Number(previewStats.duplicates||0)}</Tag>
          <Tag color="red">失败 {Number(previewStats.failed||0)}</Tag>
        </Space>
      ) : null}
      <Space style={{ marginBottom: 12 }}>
        <Button size="small" type="primary" onClick={previewAllMatchedUids} disabled={previewLoading}>刷新</Button>
        <Button size="small" danger onClick={ingestAllAutoUids} disabled={previewLoading}>正式导入全部</Button>
      </Space>
      <Space style={{ marginBottom: 12 }}>
        <Button size="small" type="primary" onClick={previewAllMatchedUids} disabled={previewLoading}>刷新</Button>
        <Button size="small" danger onClick={ingestAllAutoUids} disabled={previewLoading}>正式导入全部</Button>
      </Space>
      <Table rowKey={(r:any)=> String(r.confirmation_code||'') + String(r.checkin||'')} dataSource={rows} pagination={{ defaultPageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }} size="small" scroll={{ x: 'max-content' }} loading={previewLoading}
        columns={[
          { title: '确认码', dataIndex: 'confirmation_code' },
          { title: '客人', dataIndex: 'guest_name' },
          { title: 'Listing 名称', dataIndex: 'listing_name' },
          { title: '入住', dataIndex: 'checkin' },
          { title: '退房', dataIndex: 'checkout' },
          { title: '天数', dataIndex: 'nights' },
          { title: 'You earn', dataIndex: 'youEarn' },
          { title: '清洁费', dataIndex: 'cleaning_fee' },
          { title: '净收入', dataIndex: 'net_income' },
          { title: '晚均价', dataIndex: 'avg_nightly_price' },
          { title: '房号匹配', dataIndex: 'property_match', render: (v:any)=> (v===true ? <Tag color="green">已匹配</Tag> : <Tag color="red">未匹配</Tag>) },
        ] as any}
      />
      <Card size="small" style={{ marginTop: 12 }}>
        <Tabs items={[
          {
            key: 'current',
            label: `本次导入失败（${previewFailures.filter((x:any)=> String(x?.status||'') !== 'resolved').length}）`,
            children: (
              <Table rowKey={(r:any)=> rawMailIdentity(r) ? rawMailKey(r) : JSON.stringify([r.uid, r.subject, r.date])} dataSource={previewFailures.filter((x:any)=> String(x?.status||'') !== 'resolved')} pagination={{ defaultPageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }} size="small" scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'UID', dataIndex: 'uid' },
                  { title: '主题', dataIndex: 'subject', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
                  { title: '发件人', dataIndex: 'from' },
                  { title: '日期', dataIndex: 'date' },
                  { title: '阶段', dataIndex: 'stage' },
                  { title: '原因代码', dataIndex: 'reason', render: (v:any)=> <Tag color="red">{v}</Tag> },
                  { title: '原因描述', dataIndex: 'reason_message' },
                  { title: '解析预览', dataIndex: 'parse_preview', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
                  { title: '房号', render: (_:any, r:any)=> (
                    <Select showSearch optionFilterProp="label" placeholder="选择房号" style={{ width: 220 }}
                      options={sortActivePropertiesByRegionThenCode(properties).map(p=>({value:p.id,label:p.code||p.address||p.id}))}
                      onChange={(pid)=>{ (r as any).__pid = pid }} />
                  ) },
                  { title: '操作', render: (_:any, r:any)=> (
                    <Space>
                      <Button size="small" onClick={()=> selfCheckUid(Number(r?.uid))}>自检</Button>
                      <Button size="small" type="primary" onClick={()=> manualInsertFromEmail(r)}>手动插入</Button>
                    </Space>
                  ) },
                ] as any}
              />
            )
          },
          {
            key: 'history',
            label: `历史失败（${previewFailuresHistory.length}）`,
            children: (
              <Table rowKey={(r:any)=> String(r.uid||'') + String(r.subject||'') + String(r.created_at||'')} dataSource={previewFailuresHistory} pagination={{ defaultPageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }} size="small" scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'UID', dataIndex: 'uid' },
                  { title: '主题', dataIndex: 'subject', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
                  { title: '发件人', dataIndex: 'sender' },
                  { title: '日期', dataIndex: 'email_date' },
                  { title: '阶段', dataIndex: 'stage' },
                  { title: '原因代码', dataIndex: 'reason_code', render: (v:any)=> <Tag color="red">{v}</Tag> },
                  { title: '原因描述', dataIndex: 'reason_message' },
                  { title: '状态', dataIndex: 'status', render: (v:any)=> v==='resolved'? <Tag color="green">resolved</Tag> : <Tag>unresolved</Tag> },
                  { title: '解析预览', dataIndex: 'parse_preview', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
                ] as any}
              />
            )
          }
        ]} />
      </Card>
      <Card size="small" style={{ marginTop: 12 }} title={`跳过详情（${previewSkips.length}）`}>
        <Table rowKey={(r:any)=> String(r.uid||'') + String(r.subject||'')} dataSource={previewSkips} pagination={{ defaultPageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }} size="small" scroll={{ x: 'max-content' }}
          columns={[
            { title: 'UID', dataIndex: 'uid' },
            { title: '主题', dataIndex: 'subject', render: (v:any)=> <span style={{ wordBreak:'break-word' }}>{v||''}</span> },
            { title: '发件人', dataIndex: 'from' },
            { title: '日期', dataIndex: 'date' },
            { title: '原因', dataIndex: 'reason', render: (v:any)=> <Tag>{String(v||'')}</Tag> },
          ] as any}
        />
      </Card>
    </Modal>
    <Modal open={selfCheckOpen} onCancel={()=> setSelfCheckOpen(false)} footer={null} title="指定 UID 自检" width={900}>
      <Descriptions bordered size="small" column={1}>
        <Descriptions.Item label="Job ID">{selfCheckData?.job_id || ''}</Descriptions.Item>
        <Descriptions.Item label="统计">扫描 {Number(selfCheckData?.scanned||0)}，命中 {Number(selfCheckData?.matched||0)}，插入 {Number(selfCheckData?.inserted||0)}，失败 {Number(selfCheckData?.failed||0)}</Descriptions.Item>
      </Descriptions>
      <Card style={{ marginTop: 12 }} size="small" title="阶段日志">
        <pre style={{ whiteSpace:'pre-wrap' }}>{JSON.stringify(selfCheckData?.stage_logs || [], null, 2)}</pre>
      </Card>
      <Card style={{ marginTop: 12 }} size="small" title="解析结果">
        <pre style={{ whiteSpace:'pre-wrap' }}>{JSON.stringify(selfCheckData?.parsed_results || [], null, 2)}</pre>
      </Card>
      <Card style={{ marginTop: 12 }} size="small" title="失败详情">
        <pre style={{ whiteSpace:'pre-wrap' }}>{JSON.stringify(selfCheckData?.failed_details || [], null, 2)}</pre>
      </Card>
    </Modal>
    <Drawer open={editOpen} onClose={() => setEditOpen(false)} title="编辑订单" width={900} footer={
      <div style={{ textAlign: 'right' }}>
        <Space>
          <Button onClick={() => setEditOpen(false)}>取消</Button>
          <Button type="primary" onClick={submitEdit}>保存</Button>
        </Space>
      </div>
    }>
        <Form form={editForm} layout="vertical">
          <Divider orientation="left">订单基本信息</Divider>
          <Row gutter={[16, 16]}>
            <Col span={8}>
              <Form.Item name="confirmation_code" label="确认码" rules={[{ required: true, message: '确认码必填' }]}>
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="source" label="来源" rules={[{ required: true }]}> 
                <Select options={[{ value: 'airbnb', label: 'airbnb' }, { value: 'booking', label: 'booking.com' }, { value: 'offline', label: 'Direct reservation' }, { value: 'other', label: 'Other source' }]} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="status"
                label="状态"
                initialValue="confirmed"
                extra={editCancelPermission.disabledReason || editCancelPermission.guidance || undefined}
              >
                <Select options={[
                  { value: 'confirmed', label: '已确认' },
                  { value: 'canceled', label: '已取消', disabled: !editCancelPermission.canSelectCancelled },
                ]} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="stay_type" label="入住类型" initialValue="guest" extra="房东自住不会计入入住率与日均指标">
                <Select options={[{ value: 'guest', label: '住客入住' }, { value: 'owner', label: '房东自住' }]} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="property_id" label="房号" rules={[{ required: true }]}> 
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={sortActivePropertiesByRegionThenCode(Array.isArray(properties) ? properties : []).map(p => ({ value: p.id, label: p.code || p.address || p.id }))}
                  onChange={(val, opt) => {
                    const label = (opt as any)?.label || ''
                    editForm.setFieldsValue({ property_code: label })
                  }}
                />
              </Form.Item>
              <Form.Item name="property_code" hidden><Input /></Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="guest_name" label="客人姓名"><Input /></Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="guest_phone" label="客人电话"><Input placeholder="用于生成旧/新密码（后四位）" /></Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="payment_currency" label="付款币种" initialValue="AUD">
                <Select options={[{ value: 'AUD', label: 'AUD' }, { value: 'RMB', label: 'RMB' }, { value: 'USD', label: 'USD' }, { value: 'EUR', label: 'EUR' }, { value: 'OTHER', label: 'Other' }]} />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">入住与财务</Divider>
          <Row gutter={[16, 16]}>
            <Col span={8}>
              <Form.Item name="checkin" label="入住" rules={[{ required: true }, { validator: async (_: any, v: any) => { const c = editForm.getFieldValue('checkout'); if (v && c && !v.isBefore(c, 'day')) throw new Error('入住日期必须早于退房日期') } }]}>
                <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" disabledDate={(d) => { const c = editForm.getFieldValue('checkout'); return c ? d.isSame(c, 'day') || d.isAfter(c, 'day') : false }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="checkout" label="退房" rules={[{ required: true }, { validator: async (_: any, v: any) => { const ci = editForm.getFieldValue('checkin'); if (v && ci && !ci.isBefore(v, 'day')) throw new Error('退房日期必须晚于入住日期') } }]}>
                <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" disabledDate={(d) => { const ci = editForm.getFieldValue('checkin'); return ci ? d.isSame(ci, 'day') || d.isBefore(ci, 'day') : false }} />
              </Form.Item>
            </Col>
            <Form.Item noStyle shouldUpdate={(prev, current) => prev.source !== current.source || prev.total_payment_raw !== current.total_payment_raw}>
              {() => {
                const isBooking = String(editForm.getFieldValue('source') || '').toLowerCase().includes('book')
                if (isBooking) {
                  const raw = Number(editForm.getFieldValue('total_payment_raw') || 0)
                  const computed = Number((raw * BOOKING_NET_RATE).toFixed(2))
                  return (
                    <>
                      <Col span={8}>
                        <Form.Item name="total_payment_raw" label="总租金(AUD)" rules={[{ required: true }]}>
                          <InputNumber min={0} step={1} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item label={`结算租金(AUD，*${BOOKING_NET_RATE} 后)`}>
                          <InputNumber value={computed} disabled style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </>
                  )
                }
                return <Col span={8}><Form.Item name="price" label="总租金(AUD)"><InputNumber min={0} step={1} style={{ width: '100%' }} /></Form.Item></Col>
              }}
            </Form.Item>
            <Col span={8}>
              <Form.Item name="cleaning_fee" label="清洁费"><InputNumber min={0} step={1} style={{ width: '100%' }} /></Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="晚退收入">
                <Space>
                  <Form.Item name="late_checkout" valuePropName="checked" noStyle>
                    <Checkbox>晚退(+20)</Checkbox>
                  </Form.Item>
                  <Form.Item name="late_checkout_fee" noStyle>
                    <InputNumber min={0} step={1} placeholder="自定义金额(可选)" />
                  </Form.Item>
                </Space>
              </Form.Item>
            </Col>
            <Form.Item noStyle shouldUpdate>
              {() => {
                const st = editForm.getFieldValue('status')
                if (st === 'canceled') {
                  return (
                    <>
                      <Col span={8}>
                        <Form.Item name="cancel_fee" label="取消费(AUD)" rules={[{ required: true, message: '取消金额必填' }]}>
                          <InputNumber min={0} step={1} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="count_in_income" label="算入房源营收" initialValue={false} valuePropName="checked">
                          <Checkbox />
                        </Form.Item>
                      </Col>
                    </>
                  )
                }
                return null
              }}
            </Form.Item>
          </Row>

          <Divider orientation="left">备注与统计</Divider>
          <Row gutter={[16, 16]}>
            <Col span={24}>
              <Form.Item name="note" label="备注">
                <Input.TextArea rows={3} />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item shouldUpdate noStyle>
                {() => {
                  const v = editForm.getFieldsValue()
                  const nights = v.checkin && v.checkout ? Math.max(0, dayjs(v.checkout).diff(dayjs(v.checkin), 'day')) : 0
                  const isBooking = String(v.source || '').toLowerCase().includes('book')
                  const raw = isBooking ? Number(v.total_payment_raw || 0) : null
                  const price = isBooking ? Number((Number(raw || 0) * BOOKING_NET_RATE).toFixed(2)) : Number(v.price || 0)
                  const cleaning = Number(v.cleaning_fee || 0)
                  const lateFee = getLateCheckoutAmount(v)
                  const cancelFee = Number(v.cancel_fee || 0)
                  const net = computeLandlordRentNet(price, cleaning, v.status, cancelFee)
                  const dedSum = sumActiveDeductions(editDeductions)
                  const visible = Math.max(0, Number((net - dedSum).toFixed(2)))
                  const avg = nights > 0 ? Number((visible / nights).toFixed(2)) : 0
                  return (
                    <Card size="small" style={{ background: '#f5f5f5' }}>
                      <Space wrap>
                        <Tag color="blue">入住天数: {nights}</Tag>
                        {isBooking ? <Tag color="default">原始总租金: {Number(raw || 0).toFixed(2)}</Tag> : null}
                        {isBooking ? <Tag color="blue">结算租金(*{BOOKING_NET_RATE}): {Number(price || 0).toFixed(2)}</Tag> : null}
                        <Tag color="green">房东净租金: {Number(net).toFixed(2)}</Tag>
                        {v.late_checkout || v.late_checkout_fee ? <Tag color="purple">晚退收入: {lateFee}</Tag> : null}
                        {v.cancel_fee ? <Tag color="orange">取消费: {cancelFee}</Tag> : null}
                        <Tag color="purple">晚均价: {Number(avg).toFixed(2)}</Tag>
                        <Tag color="red">可见净额: {Number(visible).toFixed(2)}</Tag>
                      </Space>
                    </Card>
                  )
                }}
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">内部扣减</Divider>
          <Table size="small" pagination={false} dataSource={editDeductions} rowKey="id" columns={[
            { title: '金额', dataIndex: 'amount', align: 'right' },
            { title: '币种', dataIndex: 'currency' },
            { title: '事项描述', dataIndex: 'item_desc' },
            { title: '备注', dataIndex: 'note' },
            { title: '状态', dataIndex: 'is_active', render: (v: any) => v ? 'active' : 'void' },
            { title: '操作', render: (_: any, r: any) => hasPerm('order.deduction.manage') ? (
              <Space size="small">
                <Button size="small" onClick={() => { setEditDeductionEditing(r); setDeductAmountEdit(Number(r.amount || 0)); setDeductDescEdit(r.item_desc || ''); setDeductNoteEdit(r.note || '') }}>编辑</Button>
                <Popconfirm
                  title="确认删除这条内部扣减？"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={async () => {
                    if (!current) return
                    try {
                      const resp = await fetch(`${API_BASE}/orders/${current.id}/internal-deductions/${r.id}`, { method: 'DELETE', headers: { ...authHeaders() } })
                      if (resp.ok) {
                        message.success('已删除')
                        if (editDeductionEditing?.id === r.id) {
                          setEditDeductionEditing(null)
                          setDeductAmountEdit(0); setDeductDescEdit(''); setDeductNoteEdit('')
                        }
                        const ds = await fetch(`${API_BASE}/orders/${current.id}/internal-deductions`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }).then(rr => rr.json()).catch(() => [])
                        const arr = Array.isArray(ds) ? ds : []
                        setEditDeductions(arr)
                        applyDeductionTotalsToLocalOrder(current.id, arr)
                      } else {
                        const j = await resp.json().catch(() => ({}))
                        message.error((j as any)?.message || '删除失败')
                      }
                    } catch {
                      message.error('删除失败')
                    }
                  }}
                >
                  <Button danger size="small">删除</Button>
                </Popconfirm>
              </Space>
            ) : null }
          ]} />
          <div style={{ marginTop: 12, padding: 12, border: '1px dashed #d9d9d9', borderRadius: 8 }}>
            <Space direction="vertical" style={{ width: '100%' }}>
              <Row gutter={8}>
                <Col span={6}><InputNumber style={{ width: '100%' }} placeholder="金额" value={deductAmountEdit} onChange={(v)=> setDeductAmountEdit(Number(v||0))} min={0} disabled={!hasPerm('order.deduction.manage')} /></Col>
                <Col span={9}><Input value={deductDescEdit} onChange={(e)=> setDeductDescEdit(e.target.value)} placeholder="减扣事项描述" disabled={!hasPerm('order.deduction.manage')} /></Col>
                <Col span={9}><Input value={deductNoteEdit} onChange={(e)=> setDeductNoteEdit(e.target.value)} placeholder="备注" disabled={!hasPerm('order.deduction.manage')} /></Col>
              </Row>
              <Space>
                <Button type="primary" disabled={!hasPerm('order.deduction.manage')} onClick={async () => {
                if (!current) return
                const payload = { amount: deductAmountEdit, item_desc: deductDescEdit, note: deductNoteEdit }
                const url = `${API_BASE}/orders/${current.id}/internal-deductions${editDeductionEditing ? `/${editDeductionEditing.id}` : ''}`
                const method = editDeductionEditing ? 'PATCH' : 'POST'
                const resp = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) })
                if (resp.ok) {
                  message.success('扣减已保存')
                  setDeductAmountEdit(0); setDeductDescEdit(''); setDeductNoteEdit('')
                  setEditDeductionEditing(null)
                  try {
                    const ds = await fetch(`${API_BASE}/orders/${current.id}/internal-deductions`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }).then(r => r.json()).catch(() => [])
                    const arr = Array.isArray(ds) ? ds : []
                    setEditDeductions(arr)
                    applyDeductionTotalsToLocalOrder(current.id, arr)
                  } catch {}
                } else { const j = await resp.json().catch(()=>({})); message.error(j?.message || '保存失败') }
              }}>{editDeductionEditing ? '保存修改' : '新增扣减'}</Button>
                {editDeductionEditing ? <Button onClick={() => { setEditDeductionEditing(null); setDeductAmountEdit(0); setDeductDescEdit(''); setDeductNoteEdit('') }}>取消编辑</Button> : null}
              </Space>
            </Space>
          </div>
        </Form>
    </Drawer>
    <Drawer
      open={detailOpen}
      onClose={closeDetail}
      title="订单详情"
      width={520}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {detail ? <Button onClick={() => jumpToCalendarForOrder(detail)}>查看日历</Button> : null}
          <Button onClick={closeDetail}>关闭</Button>
          {detail && hasPerm('order.write') ? (
            <Button type="primary" onClick={() => { closeDetail(); openEdit(detail) }}>编辑记录</Button>
          ) : null}
        </div>
      }
    >
      {detailLoading ? <div style={{ padding: 8 }}><span>加载中...</span></div> : null}
      {detail && (
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="来源">{sourceLabel(detail.source)}</Descriptions.Item>
          <Descriptions.Item label="房号">{(detail as any).property_code || ''}</Descriptions.Item>
          <Descriptions.Item label="确认码">{(detail as any).confirmation_code || ''}</Descriptions.Item>
          <Descriptions.Item label="入住">{detail.checkin ? dayjs(detail.checkin).format('DD/MM/YYYY') : ''}</Descriptions.Item>
          <Descriptions.Item label="退房">{detail.checkout ? dayjs(detail.checkout).format('DD/MM/YYYY') : ''}</Descriptions.Item>
          <Descriptions.Item label="备注">{(detail as any).note || ''}</Descriptions.Item>
          <Descriptions.Item label="状态">{detail.status}</Descriptions.Item>
          <Descriptions.Item label="付款币种">{(detail as any).payment_currency || 'AUD'}</Descriptions.Item>
          <Descriptions.Item label="到账状态">{(detail as any).payment_received ? '已到账' : '未到账'}</Descriptions.Item>
          <Descriptions.Item label="晚退收入">{detailLateCheckoutAmount > 0 ? <Tag color="purple">{money(detailLateCheckoutAmount)}（公司收入）</Tag> : '无'}</Descriptions.Item>
          <Descriptions.Item label="房东净租金">{money(getLandlordNetIncomeForOrder(detail))}</Descriptions.Item>
          <Descriptions.Item label="内部扣减汇总">{(detail as any).internal_deduction_total ?? 0}</Descriptions.Item>
          <Descriptions.Item label="房东可见净额">{money(Math.max(0, getLandlordNetIncomeForOrder(detail) - Number((detail as any).internal_deduction_total || 0)))}</Descriptions.Item>
        </Descriptions>
      )}
      <Card style={{ marginTop: 12 }} title="内部扣减">
        <Table size="small" pagination={false} dataSource={detailDeductions} rowKey="id" columns={[
          { title: '金额', dataIndex: 'amount', align: 'right' },
          { title: '币种', dataIndex: 'currency' },
          { title: '事项描述', dataIndex: 'item_desc' },
          { title: '备注', dataIndex: 'note' },
          { title: '状态', dataIndex: 'is_active', render: (v: any) => v ? 'active' : 'void' },
          { title: '操作', render: (_: any, r: any) => hasPerm('order.deduction.manage') ? (
            <Popconfirm title="确认删除这条内部扣减？" okText="删除" cancelText="取消" onConfirm={() => deleteDetailDeduction(r)}>
              <Button danger size="small">删除</Button>
            </Popconfirm>
          ) : null }
        ]} />
      </Card>
      {detail ? (
        <div style={{ marginTop: 12 }}>
          <AuditTrail refs={[{ entity: 'Order', entity_id: String(detail.id) }]} />
        </div>
      ) : null}
    </Drawer>
    <Modal open={importOpen} onCancel={() => { setImportOpen(false); setImportPercent(0); setImportProcessed(0); setImportTotal(null) }} footer={null} title="批量导入订单" width={960} styles={{ body: { maxHeight: 520, overflow: 'auto' } }}>
      <Upload.Dragger {...uploadProps} disabled={importing}>
        <p>点击或拖拽上传 CSV 或 Excel 文件</p>
        <p>平台导出 CSV 按表头解析（不依赖列顺序）：</p>
        <p>Airbnb: Listing, Start date, End date, Amount, Cleaning fee, Guest, Confirmation Code</p>
        <p>Booking: Property Name, Arrival, Departure, Total Payment, Booker Name, Reservation Number, Status</p>
      </Upload.Dragger>
      <Card size="small" style={{ marginTop: 12 }}>
        <Space wrap>
          <span>上传进度</span>
          <div style={{ minWidth: 240 }}>
            <div style={{ display:'flex', alignItems:'center', gap: 8 }}>
              <div style={{ flex: 1, height: 8, background:'#eee', borderRadius: 6 }}>
                <div style={{ transform: `scaleX(${Math.max(0, Math.min(1, importPercent/100))})`, transformOrigin:'left center', height: 8, background:'#1677ff', borderRadius: 6, transition:'transform 0.2s ease', willChange:'transform' }} />
              </div>
              <span>{Math.round(importPercent)}%</span>
            </div>
          </div>
          {importTotal != null ? <span>已处理 {importProcessed} / {importTotal}</span> : null}
          {uploadBytesTotal ? <span>已上传 {Math.round(uploadBytes/1024)}KB / {Math.round(uploadBytesTotal/1024)}KB</span> : null}
          <Tag color={importStage==='error'?'red': importStage==='done'?'green':'blue'}>{importStage==='uploading'?'上传中': importStage==='processing'?'服务器解析中': importStage==='done'?'完成': importStage==='error'?'失败':'闲置'}</Tag>
          {stuckReason ? <span style={{ color:'#fa8c16' }}>{stuckReason}</span> : null}
        </Space>
      </Card>
      <Space style={{ marginTop: 12 }}>
        <span>Excel 平台：</span>
        <Radio.Group value={importPlatform} onChange={(e)=> setImportPlatform(e.target.value)}>
          <Radio.Button value="airbnb">Airbnb</Radio.Button>
          <Radio.Button value="booking">Booking.com</Radio.Button>
          <Radio.Button value="other">其他平台</Radio.Button>
        </Radio.Group>
      </Space>
      {importSummary ? (
        <Card size="small" style={{ marginTop: 12 }}>
          <Space wrap>
            <Tag color="green">新增: {importSummary.inserted}</Tag>
            <Tag color="red">跳过: {importSummary.skipped}</Tag>
            {Object.entries(importSummary.reason_counts || {}).map(([k,v]) => (<Tag key={k}>{k}: {v as any}</Tag>))}
          </Space>
          {importResults.length ? (
            <Table rowKey="id" dataSource={importResults} pagination={false} style={{ marginTop: 12 }} size="small" scroll={{ x: 'max-content', y: 240 }}
              columns={[
                { title: '结果', dataIndex: 'ok', render: (v:any)=> v ? <Tag color="green">成功</Tag> : <Tag color="red">失败</Tag> },
                { title: '错误', dataIndex: 'error', render: (v:any)=> v ? <span style={{ wordBreak:'break-all' }}>{String(v)}</span> : '' },
                { title: '来源', dataIndex: 'source', render: (v:any)=> sourceLabel(v) },
                { title: '确认码', dataIndex: 'confirmation_code', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{v||''}</span> },
                { title: 'Listing 名称', dataIndex: 'listing_name', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{v||''}</span> },
                { title: '房号', dataIndex: 'property_code' },
                { title: '详情', dataIndex: 'detail', render: (v:any)=> v ? <span style={{ wordBreak:'break-all' }}>{String(v)}</span> : '' },
              ] as any}
            />
          ) : null}
          {importErrors.length ? (
            <Table rowKey={(r:any)=> String(r?.stagingId||r?.confirmation_code||r?.rowIndex||Math.random())}
              dataSource={importErrors}
              pagination={false}
              style={{ marginTop: 12 }}
              size="small"
              scroll={{ x: 'max-content', y: 240 }}
              columns={[
                { title: '行号', dataIndex: 'rowIndex' },
                { title: '确认码', dataIndex: 'confirmation_code', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{v||''}</span> },
                { title: 'Listing 名称', dataIndex: 'listing_name', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{v||''}</span> },
                { title: '失败原因', dataIndex: 'reason', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{String(v||'')}</span> },
              ] as any}
            />
          ) : null}
          {unmatched.length ? (
            <Table rowKey="id" dataSource={unmatched} pagination={false} style={{ marginTop: 12 }} size="small" scroll={{ x: 'max-content', y: 300 }}
              columns={[
                { title: '来源', dataIndex: 'channel' },
                { title: '确认码', dataIndex: 'confirmation_code', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{v||''}</span> },
                { title: 'Listing 名称', dataIndex: 'listing_name', render: (v:any)=> <span style={{ wordBreak:'break-all' }}>{v||''}</span> },
                { title: '失败原因', dataIndex: 'reason', render: (v:any)=> <Tag color="red">{String(v||'').replace('unmatched_property','找不到房号').replace('missing_confirmation_code','确认码为空').replace('write_failed','写入失败')}</Tag> },
                { title: '选择房号并导入', render: (_:any, r:any) => (
                  <Space>
                    <Select showSearch optionFilterProp="label" filterOption={(input, option)=> String((option as any)?.label||'').toLowerCase().includes(String(input||'').toLowerCase())} placeholder="选择房号" style={{ width: 220 }} options={sortActivePropertiesByRegionThenCode(properties).map(p=>({value:p.id,label:p.code||p.address||p.id}))}
                      onChange={(pid)=>{ (r as any).__pid = pid }} />
                    <Button type="primary" onClick={()=> resolveImport(r.id, (r as any).__pid)}>导入</Button>
                  </Space>
                ) }
              ] as any}
            />
          ) : <p style={{ marginTop: 12 }}>无未匹配记录</p>}
        </Card>
      ) : null}
    </Modal>
    </Card>
  )
}
  async function taskStatus(orderId: string) {
    const res = await fetch(`${API_BASE}/cleaning/order/${orderId}`)
    const tasks: CleaningTask[] = await res.json()
    if (!tasks.length) return <Tag>无任务</Tag>
    const anyScheduled = tasks.some(t => t.status === 'scheduled')
    const allDone = tasks.every(t => t.status === 'done')
    if (allDone) return <Tag color="green">已完成</Tag>
    if (anyScheduled) return <Tag color="blue">已排班</Tag>
    return <Tag color="orange">待安排</Tag>
  }
          <Form.Item name="payment_currency" label="付款币种" initialValue="AUD">
            <Select options={[{ value: 'AUD', label: 'AUD' }, { value: 'RMB', label: 'RMB' }, { value: 'USD', label: 'USD' }, { value: 'EUR', label: 'EUR' }, { value: 'OTHER', label: 'Other' }]} />
          </Form.Item>
  
