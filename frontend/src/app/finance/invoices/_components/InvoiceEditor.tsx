"use client"

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { App, Button, Card, Checkbox, Col, Collapse, DatePicker, Divider, Form, Grid, Input, InputNumber, Modal, Popconfirm, Row, Select, Space, Steps, Table, Tag, Tooltip, Upload } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { UploadFile } from 'antd/es/upload/interface'
import dayjs from 'dayjs'
import { useRouter } from 'next/navigation'
import { PlusOutlined, EditOutlined, DeleteOutlined, ArrowLeftOutlined, SettingOutlined, InfoCircleOutlined, PictureOutlined } from '@ant-design/icons'
import { API_BASE, authHeaders, deleteJSON, getJSON, patchJSON, postJSON } from '../../../../lib/api'
import { hasPerm } from '../../../../lib/auth'
import { maintenanceInvoiceQuery } from '../../../../lib/maintenanceInvoiceNavigation'
import { buildInvoicePayload } from '../../../../lib/invoicePayload'
import { invoicePaymentMethodOptions } from '../../../../lib/invoicePaymentMethods'
import { canBackendAutosaveDraft, computeLine, computeTotals, extractDiscount, normalizeLineItemsForSave, stableHash, type GstType } from '../../../../lib/invoiceEditorModel'
import { sortActivePropertiesByRegionThenCode } from '../../../../lib/properties'
import styles from './InvoiceEditor.module.css'

type Company = {
  id: string
  code?: string
  legal_name: string
  trading_name?: string
  abn: string
  logo_url?: string
  status?: string
  is_default?: boolean
  bank_account_name?: string
  bank_bsb?: string
  bank_account_no?: string
  payment_note?: string
  address_line1?: string
  address_line2?: string
  address_city?: string
  address_state?: string
  address_postcode?: string
  address_country?: string
  phone?: string
  email?: string
}

type InvoiceDetail = {
  id: string
  company_id: string
  invoice_type?: string
  invoice_no?: string
  status?: string
  issue_date?: string
  due_date?: string
  valid_until?: string
  currency?: string
  customer_id?: string
  bill_to_name?: string
  bill_to_email?: string
  bill_to_phone?: string
  bill_to_abn?: string
  bill_to_address?: string
  primary_source_type?: string
  payment_method?: string
  payment_method_note?: string
  paid_at?: string
  notes?: string
  terms?: string
  subtotal?: number
  tax_total?: number
  total?: number
  amount_paid?: number
  amount_due?: number
  created_at?: string
  updated_at?: string
  company?: Company
  line_items?: any[]
  files?: InvoiceFileRecord[]
}

type InvoiceFileRecord = {
  id: string
  kind?: string
  url?: string
  file_name?: string
  mime_type?: string
  created_at?: string
}

const INVOICE_REPAIR_BEFORE_KIND = 'repair_before_photo'
const INVOICE_REPAIR_AFTER_KIND = 'repair_after_photo'

function normalizeInvoiceFileUrl(url: any) {
  const u = String(url || '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  if (u.startsWith('/')) return `${API_BASE}${u}`
  return u
}

function isImageInvoiceFile(file: InvoiceFileRecord | null | undefined) {
  const mt = String(file?.mime_type || '').toLowerCase()
  const u = String(file?.url || '').toLowerCase()
  return mt.startsWith('image/') || /\.(png|jpg|jpeg|webp|gif)($|\?)/i.test(u)
}

function toUploadFileList(files: InvoiceFileRecord[] | undefined, kind: string): UploadFile[] {
  const list = Array.isArray(files) ? files : []
  return list
    .filter((file) => String(file?.kind || '').trim() === kind)
    .filter((file) => isImageInvoiceFile(file))
    .sort((a, b) => String(a?.created_at || '').localeCompare(String(b?.created_at || '')))
    .map((file, idx) => ({
      uid: String(file.id || `${kind}-${idx}`),
      name: String(file.file_name || `${kind}-${idx + 1}`),
      status: 'done',
      url: normalizeInvoiceFileUrl(file.url),
    } as UploadFile))
}

function fmtMoney(n: any) {
  const x = Number(n || 0)
  const v = Number.isFinite(x) ? x : 0
  return `$${v.toFixed(2)}`
}

function statusTag(s: string) {
  const v = String(s || 'draft')
  if (v === 'draft') return <Tag>draft</Tag>
  if (v === 'issued') return <Tag color="blue">issued</Tag>
  if (v === 'sent') return <Tag color="gold">sent</Tag>
  if (v === 'paid') return <Tag color="green">paid</Tag>
  if (v === 'void') return <Tag color="red">void</Tag>
  if (v === 'refunded') return <Tag color="purple">refunded</Tag>
  return <Tag>{v}</Tag>
}

function normalizeDraftDates(values: any) {
  const v = { ...(values || {}) }
  const a = v.issue_date
  const b = v.due_date
  const c = v.valid_until
  if (typeof a === 'string' && a) v.issue_date = dayjs(a)
  if (typeof b === 'string' && b) v.due_date = dayjs(b)
  if (typeof c === 'string' && c) v.valid_until = dayjs(c)
  return v
}

function splitItemDesc(raw: any) {
  const s0 = String(raw || '').replace(/\r\n/g, '\n').trim()
  if (!s0) return { title: '', content: '' }
  const parts = s0.split('\n')
  const title = String(parts.shift() || '').trim()
  const content = parts.join('\n').trim()
  return { title, content }
}

function joinItemDesc(title: any, content: any) {
  const t = String(title || '').trim()
  const c = String(content || '').trim()
  if (!t && !c) return ''
  if (!c) return t
  if (!t) return c
  return `${t}\n${c}`
}

function formatInvoiceConflictMessage(err: any) {
  const msg = String(err?.message || '')
  const conflictNo = String(err?.conflict_invoice_no || '').trim()
  if (msg === 'duplicate_invoice_no') {
    return conflictNo ? `发票号重复，编号 ${conflictNo} 已存在，请更换后再提交` : '发票号重复，请更换发票号后再提交'
  }
  if (msg === 'duplicate_invoice_content' || msg === 'duplicate_invoice') {
    return conflictNo ? `发票内容重复，系统中已存在发票 ${conflictNo}` : '发票内容重复，系统中已存在相同发票'
  }
  return ''
}

function currentMaintenanceInvoiceQuery() {
  return typeof window === 'undefined' ? '' : maintenanceInvoiceQuery(window.location.search)
}

function invoicePreviewPath(id: string) {
  const query = currentMaintenanceInvoiceQuery()
  return `/finance/invoices/${encodeURIComponent(id)}/preview${query}`
}

export function InvoiceEditor(props: { mode: 'new' | 'edit'; invoiceId?: string; maintenanceWorkId?: string }) {
  const { mode, maintenanceWorkId } = props
  const maintenanceReview = Boolean(maintenanceWorkId)
  const [maintenanceReviewKey, setMaintenanceReviewKey] = useState('')
  const [maintenanceServiceDate, setMaintenanceServiceDate] = useState('')
  const [maintenanceLoadError, setMaintenanceLoadError] = useState('')
  const maintenanceConfirmBusy = useRef(false)
  const maintenanceBackPath = () => '/maintenance/records' + currentMaintenanceInvoiceQuery()

  const router = useRouter()
  const { message } = App.useApp()
  const screens = Grid.useBreakpoint()
  const isMobile = !screens.md

  const [companies, setCompanies] = useState<Company[]>([])
  const [loading, setLoading] = useState(() => mode === 'edit' || maintenanceReview)
  const [saving, setSaving] = useState(false)
  const [autosaving, setAutosaving] = useState(false)
  const [invoiceId, setInvoiceId] = useState<string | null>(props.invoiceId || null)
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null)
  const status = String(invoice?.status || 'draft')
  const maintenanceArchive = status === 'paid' && invoice?.primary_source_type === 'work_order' && invoice?.payment_method === 'maintenance_owner_archive'
  const lineItemsLocked = false
  const lineAmountsLocked = maintenanceReview || lineItemsLocked
  const [discountAmount, setDiscountAmount] = useState<number>(0)
  const [savedCustomers, setSavedCustomers] = useState<Array<{ id: string; name?: string; email?: string; phone?: string; abn?: string; address?: string }>>([])
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | undefined>(undefined)
  const [propertyOptions, setPropertyOptions] = useState<Array<{ property_id: string; property_code: string; property_address: string; property_region?: string | null; landlord_name: string }>>([])
  const [propertyOptionsLoading, setPropertyOptionsLoading] = useState(false)
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | undefined>(undefined)
  const [saveAsCommonCustomer, setSaveAsCommonCustomer] = useState(false)
  const [auditRows, setAuditRows] = useState<any[]>([])
  const [sendLogs, setSendLogs] = useState<any[]>([])
  const [paymentEvents, setPaymentEvents] = useState<any[]>([])
  const [beforePhotoFiles, setBeforePhotoFiles] = useState<UploadFile[]>([])
  const [afterPhotoFiles, setAfterPhotoFiles] = useState<UploadFile[]>([])
  const [formVersion, setFormVersion] = useState(0)
  const propertySearchTimerRef = useRef<any>(null)

  const [form] = Form.useForm()
  const lastSavedHashRef = useRef<string>('')
  const lineItems = Form.useWatch('line_items', form) as any[] | undefined
  const invoiceType = String(Form.useWatch('invoice_type', form) || 'invoice')
  const lineItemsSupportGst = invoiceType !== 'receipt'
  const watchedIssueDate = Form.useWatch('issue_date', form)
  const watchedValidUntil = Form.useWatch('valid_until', form)
  const canSwitchInvoiceType = hasPerm('invoice.type.switch')
  const [itemModalOpen, setItemModalOpen] = useState(false)
  const [itemModalIndex, setItemModalIndex] = useState<number | null>(null)
  const [itemModalForm] = Form.useForm()

  function syncRepairPhotoFiles(files?: InvoiceFileRecord[]) {
    setBeforePhotoFiles(toUploadFileList(files, INVOICE_REPAIR_BEFORE_KIND))
    setAfterPhotoFiles(toUploadFileList(files, INVOICE_REPAIR_AFTER_KIND))
  }

  function setLineItems(next: any[]) {
    form.setFieldsValue({ line_items: next })
    setFormVersion(v => v + 1)
  }

  const companyOptions = useMemo(() => companies.map(c => ({ value: c.id, label: `${c.code || 'INV'} · ${c.legal_name} (${c.abn})` })), [companies])
  const companyById = useMemo(() => {
    const m: Record<string, Company> = {}
    companies.forEach(c => { m[String(c.id)] = c })
    return m
  }, [companies])

  async function loadCompanies() {
    try {
      const rows = await getJSON<Company[]>('/invoices/companies')
      setCompanies(rows || [])
    } catch {
    }
  }

  async function loadSavedCustomers() {
    try {
      const rows = await getJSON<any[]>('/invoices/customers')
      const list = Array.isArray(rows) ? rows : []
      setSavedCustomers(list.filter((x: any) => String(x?.status || 'active') === 'active').map((x: any) => ({
        id: String(x?.id || ''),
        name: String(x?.name || '') || undefined,
        email: String(x?.email || '') || undefined,
        phone: String(x?.phone || '') || undefined,
        abn: String(x?.abn || '') || undefined,
        address: String(x?.address || '') || undefined,
      })).filter((x: any) => x.id))
    } catch {
      setSavedCustomers([])
    }
  }

  async function loadPropertyOptions(q?: string) {
    async function buildFromSystem(qs: string) {
      const props = await getJSON<any[]>('/properties')
      const landlords = await getJSON<any[]>('/landlords')
      const landlordById: Record<string, string> = {}
      const fallbackLandlordIdByProperty: Record<string, string> = {}
      for (const l of (Array.isArray(landlords) ? landlords : [])) {
        const landlordId = String(l?.id || '').trim()
        const landlordName = String(l?.name || '').trim()
        if (landlordId && landlordName) landlordById[landlordId] = landlordName
        const ids = Array.isArray(l?.property_ids) ? l.property_ids : []
        for (const pid0 of ids) {
          const pid = String(pid0 || '').trim()
          if (pid && landlordId && !fallbackLandlordIdByProperty[pid]) fallbackLandlordIdByProperty[pid] = landlordId
        }
      }
      const qLower = qs.toLowerCase()
      const out = (Array.isArray(props) ? props : [])
        .filter((p: any) => p?.archived === true ? false : true)
      const sorted = sortActivePropertiesByRegionThenCode(out as any)
      return sorted
        .map((p: any) => {
          const propertyId = String(p?.id || '').trim()
          const propertyCode = String(p?.code || propertyId).trim()
          const propertyAddress = String(p?.address || '').trim()
          const propertyRegion = String(p?.region || '').trim()
          const landlordId = String(p?.landlord_id || '').trim() || fallbackLandlordIdByProperty[propertyId] || ''
          const landlordName = landlordId ? (landlordById[landlordId] || '') : ''
          return { property_id: propertyId, property_code: propertyCode, property_address: propertyAddress, property_region: propertyRegion || null, landlord_name: landlordName }
        })
        .filter((x: any) => x.property_id && x.property_code)
        .filter((x: any) => {
          if (!qLower) return true
          const label = `${x.property_code} ${x.property_address || ''} ${x.landlord_name || ''}`.toLowerCase()
          return label.includes(qLower)
        })
        .slice(0, 500)
    }

    setPropertyOptionsLoading(true)
    const qs = String(q || '').trim()
    try {
      const path = qs ? `/invoices/landlord-options?q=${encodeURIComponent(qs)}` : '/invoices/landlord-options'
      const rows = await getJSON<any[]>(path)
      const list = Array.isArray(rows) ? rows : []
      setPropertyOptions(list.map((x: any) => ({
        property_id: String(x?.property_id || '').trim(),
        property_code: String(x?.property_code || '').trim(),
        property_address: String(x?.property_address || '').trim(),
        property_region: String(x?.property_region || '').trim() || null,
        landlord_name: String(x?.landlord_name || '').trim(),
      })).filter((x: any) => x.property_id && x.property_code))
    } catch {
      try {
        const list = await buildFromSystem(qs)
        setPropertyOptions(list)
      } catch {
        setPropertyOptions([])
        message.error('房号数据加载失败，请检查权限/接口')
      }
    } finally {
      setPropertyOptionsLoading(false)
    }
  }

  async function loadInvoice(id: string) {
    setLoading(true)
    try {
      const j = await getJSON<any>(`/invoices/${id}`)
      setInvoice(j)
      syncRepairPhotoFiles(j?.files)
      const extracted = extractDiscount(j.line_items || [])
      setDiscountAmount(Number(extracted.discount_amount || 0))
      form.setFieldsValue({
        company_id: j.company_id,
        invoice_type: j.invoice_type || 'invoice',
        currency: j.currency || 'AUD',
        invoice_no: j.invoice_no || '',
        issue_date: j.issue_date ? dayjs(j.issue_date) : null,
        due_date: j.due_date ? dayjs(j.due_date) : null,
        valid_until: j.valid_until ? dayjs(j.valid_until) : null,
        customer_id: j.customer_id || '',
        bill_to_name: j.bill_to_name || '',
        bill_to_email: j.bill_to_email || '',
        bill_to_phone: j.bill_to_phone || '',
        bill_to_abn: j.bill_to_abn || '',
        bill_to_address: j.bill_to_address || '',
        payment_method: j.payment_method || '',
        payment_method_note: j.payment_method_note || '',
        notes: j.notes || '',
        terms: j.terms || '',
        line_items: (extracted.user_items || []).map((x: any) => ({
          description: x.description,
          quantity: Number(x.quantity || 0),
          unit_price: Number(x.unit_price || 0),
          gst_type: (x.gst_type || 'GST_10') as GstType,
        })),
      })
      setSelectedCustomerId(j.customer_id ? String(j.customer_id) : undefined)
      setSaveAsCommonCustomer(false)
      const base = form.getFieldsValue(true)
      lastSavedHashRef.current = stableHash({ ...base, discountAmount: Number(extracted.discount_amount || 0) })
      try {
        const raw = window.localStorage.getItem(`invoice:draft:${id}`)
        if (raw) {
          const parsed = JSON.parse(raw)
          const draftAt = Number(parsed?.updatedAt || 0)
          const serverAt = j?.updated_at ? new Date(String(j.updated_at)).getTime() : 0
          if (draftAt && draftAt > serverAt + 30000 && parsed?.values) {
            try { window.localStorage.removeItem(`invoice:draft:${id}`) } catch {}
          }
        }
      } catch {
      }
    } catch (e: any) {
      message.error(String(e?.message || '加载失败'))
    } finally {
      setLoading(false)
    }
  }

  async function loadAudits(id: string) {
    try {
      const j = await getJSON<any>(`/audits?entity=Invoice&entity_id=${encodeURIComponent(id)}`)
      const rows = Array.isArray(j) ? j : (Array.isArray(j?.items) ? j.items : [])
      setAuditRows(rows)
    } catch {
      setAuditRows([])
    }
  }

  async function loadSendLogs(id: string) {
    try {
      const rows = await getJSON<any[]>(`/invoices/${id}/send-logs`)
      setSendLogs(Array.isArray(rows) ? rows : [])
    } catch {
      setSendLogs([])
    }
  }

  async function loadPaymentHistory(id: string) {
    try {
      const rows = await getJSON<any[]>(`/invoices/${id}/payment-history`)
      setPaymentEvents(Array.isArray(rows) ? rows : [])
    } catch {
      setPaymentEvents([])
    }
  }

  function buildPayload(values: any, status: string) {
    return buildInvoicePayload(values, status, discountAmount)
  }

  async function ensureInvoiceIdForPhotoUpload() {
    if (invoiceId) return invoiceId
    const values = form.getFieldsValue(true)
    if (!canBackendAutosaveDraft({ company_id: values.company_id, line_items: values.line_items })) {
      message.warning('请先填写开票主体与至少 1 条项目描述，再保存草稿后上传照片')
      return null
    }
    return await saveDraft({ silent: true })
  }

  async function uploadRepairPhoto(params: {
    kind: typeof INVOICE_REPAIR_BEFORE_KIND | typeof INVOICE_REPAIR_AFTER_KIND
    file: File
    uid: string
    setFiles: Dispatch<SetStateAction<UploadFile[]>>
    onProgress?: (evt: { percent: number }) => void
  }) {
    const id = await ensureInvoiceIdForPhotoUpload()
    if (!id) throw new Error('请先保存草稿后再上传照片')
    const fd = new FormData()
    fd.append('file', params.file)
    fd.append('kind', params.kind)
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${API_BASE}/invoices/${id}/files/upload`)
      const headers = authHeaders() as Record<string, string>
      Object.keys(headers || {}).forEach((key) => xhr.setRequestHeader(key, headers[key]))
      xhr.upload.onprogress = (evt) => {
        if (!evt.lengthComputable) return
        const percent = Number((((evt.loaded || 0) / (evt.total || 1)) * 100).toFixed(0))
        params.onProgress?.({ percent })
        params.setFiles((current) => current.map((file) => file.uid === params.uid ? { ...file, status: 'uploading', percent } as UploadFile : file))
      }
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return
        try {
          const body = JSON.parse(xhr.responseText || '{}')
          if (xhr.status >= 200 && xhr.status < 300 && body?.id) {
            params.setFiles((current) => current.map((file) => file.uid === params.uid ? {
              ...file,
              status: 'done',
              percent: 100,
              uid: String(body.id || params.uid),
              url: normalizeInvoiceFileUrl(body.url),
            } as UploadFile : file))
            resolve()
            return
          }
          reject(new Error(String(body?.message || 'upload_failed')))
        } catch (e) {
          reject(e)
        }
      }
      xhr.onerror = () => reject(new Error('upload_failed'))
      xhr.send(fd)
    })
    await loadInvoice(id)
  }

  async function removeRepairPhoto(file: UploadFile, setFiles: Dispatch<SetStateAction<UploadFile[]>>) {
    const fileId = String(file?.uid || '').trim()
    if (!fileId) return false
    const id = invoiceId
    if (!id) {
      setFiles((current) => current.filter((item) => item.uid !== file.uid))
      return false
    }
    try {
      await deleteJSON<any>(`/invoices/${id}/files/${fileId}`)
      setFiles((current) => current.filter((item) => item.uid !== file.uid))
      await loadInvoice(id)
      message.success('照片已删除')
    } catch (e: any) {
      message.error(String(e?.message || '删除照片失败'))
    }
    return false
  }

  function previewRepairPhoto(file: UploadFile) {
    const url = normalizeInvoiceFileUrl(file?.url)
    if (!url) return
    try { window.open(url, '_blank', 'noopener,noreferrer') } catch {}
  }

  async function saveCustomerIfNeeded(params?: { silent?: boolean; fromAutosave?: boolean }) {
    try {
      if (maintenanceReview || !saveAsCommonCustomer) return null
      if (params?.fromAutosave) return null
      const name = String(form.getFieldValue('bill_to_name') || '').trim()
      const email = String(form.getFieldValue('bill_to_email') || '').trim()
      const phone = String(form.getFieldValue('bill_to_phone') || '').trim()
      const abn = String(form.getFieldValue('bill_to_abn') || '').trim()
      const address = String(form.getFieldValue('bill_to_address') || '').trim()
      if (!name) { message.warning('请先填写客户姓名再保存为常用客户'); return null }
      const created = await postJSON<any>('/invoices/customers', { name, email: email || undefined, phone: phone || undefined, abn: abn || undefined, address: address || undefined })
      const id = String(created?.id || '')
      if (!id) return null
      form.setFieldsValue({ customer_id: id })
      setSelectedCustomerId(id)
      setSaveAsCommonCustomer(false)
      await loadSavedCustomers()
      if (!params?.silent) message.success('已保存为常用客户')
      return id
    } catch (e: any) {
      if (!params?.silent) message.error(String(e?.message || '保存常用客户失败'))
      return null
    }
  }

  function maintenancePreviewForEditor() {
    return invoiceId && currentMaintenanceInvoiceQuery() ? invoicePreviewPath(invoiceId) : null
  }

  async function saveDraft(params?: { silent?: boolean; fromAutosave?: boolean; returnToPreview?: string }): Promise<string | null> {
    if (maintenanceReview) return null
    await saveCustomerIfNeeded(params)
    const values = form.getFieldsValue(true)
    const status = String(invoice?.status || 'draft')
    const payload = buildPayload(values, status)
    const hash = stableHash({ ...values, discountAmount })
    const shouldMarkPaidAfterSave = invoiceType === 'receipt' && !params?.fromAutosave
    try {
      try {
        const k = invoiceId ? `invoice:draft:${invoiceId}` : 'invoice:draft:new'
        window.localStorage.setItem(k, JSON.stringify({ values, discountAmount, updatedAt: Date.now() }))
      } catch {
      }

      if (!canBackendAutosaveDraft({ company_id: (payload as any).company_id, line_items: values.line_items })) {
        if (!params?.silent && !params?.fromAutosave) message.warning('请先填写开票主体与至少 1 条项目描述再保存')
        return invoiceId
      }

      if (params?.fromAutosave && hash === lastSavedHashRef.current) return invoiceId

      if (!invoiceId) {
        const created = await postJSON<any>('/invoices', payload)
        setInvoiceId(created.id)
        lastSavedHashRef.current = hash
        if (!params?.silent) message.success('草稿已保存')
        router.replace(`/finance/invoices/${created.id}`)
        if (shouldMarkPaidAfterSave) {
          const method = String(form.getFieldValue('payment_method') || '').trim()
          if (method) {
            try {
              const row = await postJSON<any>(`/invoices/${created.id}/mark-paid`, { payment_method: method })
              setInvoice(row)
              await loadInvoice(created.id)
              await loadAudits(created.id)
              await loadPaymentHistory(created.id)
            } catch (e: any) {
              if (!params?.silent) message.error(String(e?.message || '标记已收款失败'))
            }
          }
        }
        return created.id
      }
      const updated = await patchJSON<any>(`/invoices/${invoiceId}`, payload)
      lastSavedHashRef.current = hash
      if (!params?.silent) message.success(status === 'draft' ? '草稿已保存' : '已保存')
      if (params?.returnToPreview) {
        router.replace(params.returnToPreview)
        return invoiceId
      }
      if (invoiceId) {
        await loadInvoice(invoiceId)
        await loadAudits(invoiceId)
        await loadPaymentHistory(invoiceId)
      }
      setInvoice(prev => prev ? { ...prev, ...updated } : prev)
      if (shouldMarkPaidAfterSave && invoiceId) {
        const st = String(invoice?.status || 'draft')
        if (st !== 'paid') {
          const method = String(form.getFieldValue('payment_method') || '').trim()
          if (method) {
            try {
              const row = await postJSON<any>(`/invoices/${invoiceId}/mark-paid`, { payment_method: method })
              setInvoice(row)
              await loadInvoice(invoiceId)
              await loadAudits(invoiceId)
              await loadPaymentHistory(invoiceId)
            } catch (e: any) {
              if (!params?.silent) message.error(String(e?.message || '标记已收款失败'))
            }
          }
        }
      }
      return invoiceId
    } catch (e: any) {
      const msg = formatInvoiceConflictMessage(e)
      if (!params?.silent) {
        if (msg) message.error(msg)
        else message.error(String(e?.message || '保存失败'))
      }
      return invoiceId
    }
  }

  async function submitMaintenanceArchive() {
    if (!maintenanceWorkId || !maintenanceReviewKey || maintenanceConfirmBusy.current || !hasPerm('invoice.issue')) return
    maintenanceConfirmBusy.current = true
    setSaving(true)
    try {
      const v = await form.validateFields()
      const first = (form.getFieldValue('line_items') || [])[0]
      const result = await postJSON<{ invoice_id: string }>(`/invoices/work-order/${encodeURIComponent(maintenanceWorkId)}/archive-invoice`, {
        review_key: maintenanceReviewKey, company_id: v.company_id, bill_to_name: v.bill_to_name,
        bill_to_email: v.bill_to_email || '', bill_to_phone: v.bill_to_phone || '',
        bill_to_abn: v.bill_to_abn || '', bill_to_address: v.bill_to_address || '',
        notes: v.notes || '', terms: v.terms || '', description: String(first?.description || ''),
      })
      if (!result?.invoice_id) throw new Error('没有收到发票号码，请返回维修记录重新打开')
      message.success('已开票并存为已付')
      router.replace(invoicePreviewPath(result.invoice_id))
    } catch (e: any) {
      if (!e?.errorFields) message.error(String(e?.message || '确认开票失败'))
      maintenanceConfirmBusy.current = false
      setSaving(false)
    }
  }

  async function submitPrimary() {
    const status = String(invoice?.status || (mode === 'new' ? 'draft' : ''))
    if (!hasPerm('invoice.issue') && status === 'draft') { message.error('无权限提交'); return }
    setSaving(true)
    try {
      await form.validateFields()
      const id = (await saveDraft({ silent: true })) || invoiceId
      if (!id) return
      const latest = await getJSON<any>(`/invoices/${id}`)
      setInvoice(latest)
      if (String(latest.status || '') === 'draft') {
        await postJSON<any>(`/invoices/${id}/issue`, {})
      }
      await loadInvoice(id)
      await loadAudits(id)
      message.success('已提交')
      try { router.push(invoicePreviewPath(id)) } catch {}
    } catch (e: any) {
      const msg = formatInvoiceConflictMessage(e)
      if (msg) message.error(msg)
      else message.error(String(e?.message || '提交失败'))
    } finally {
      setSaving(false)
    }
  }

  const derived = useMemo(() => {
    const v = form.getFieldsValue(true)
    const items = normalizeLineItemsForSave({ user_items: (v.line_items || []) as any, discount_amount: discountAmount })
    const lines = items.map((x) => ({ ...computeLine({ quantity: x.quantity, unit_price: x.unit_price, gst_type: x.gst_type }) }))
    return { items, totals: computeTotals(lines as any, Number(invoice?.amount_paid || 0)) }
  }, [form, formVersion, discountAmount, invoice?.amount_paid, invoice?.line_items, invoice?.updated_at])

  const gstModeLabel = useMemo(() => {
    const items = (derived.items || []) as any[]
    let hasInc = false
    let hasExc = false
    for (const it of items) {
      const t = String(it?.gst_type || '')
      if (t === 'GST_INCLUDED_10') hasInc = true
      else if (t === 'GST_10') hasExc = true
    }
    if (hasInc && !hasExc) return 'Included GST'
    if (hasExc && !hasInc) return 'Excluded GST'
    if (!hasInc && !hasExc) return 'No GST'
    return 'Mixed'
  }, [derived.items])

  const payStatusLabel = useMemo(() => {
    const st = String(invoice?.status || 'draft')
    if (st === 'paid') return 'PAID'
    if (st === 'void') return 'VOID'
    if (st === 'refunded') return 'REFUNDED'
    if (Number(derived.totals?.amount_due || 0) <= 0 && Number(derived.totals?.total || 0) > 0) return 'PAID'
    return 'UNPAID'
  }, [invoice?.status, derived.totals?.amount_due, derived.totals?.total])

  const watchedPaymentMethod = Form.useWatch('payment_method', form)
  const watchedPaymentMethodNote = Form.useWatch('payment_method_note', form)
  const markPaidBusyRef = useRef(false)

  useEffect(() => {
    if (maintenanceReview || invoiceType === 'receipt') return
    let id = invoiceId
    const method = String(watchedPaymentMethod || '').trim()
    if (!method) return
    if (!form.isFieldTouched('payment_method')) return
    if (markPaidBusyRef.current) return
    const st = String(invoice?.status || '')
    if (st === 'paid') return
    markPaidBusyRef.current = true
    ;(async () => {
      try {
        if (!id) {
          const created = await saveDraft({ silent: true })
          if (!created) { message.warning('请先保存草稿后再选择付款方式'); return }
          id = created
          setInvoiceId(created)
        }
        const row = await postJSON<any>(`/invoices/${id}/mark-paid`, { payment_method: method, payment_method_note: String(watchedPaymentMethodNote || '').trim() || undefined })
        setInvoice(row)
        await loadAudits(id)
        await loadPaymentHistory(id)
        message.success('已标记为已收款')
      } catch (e: any) {
        message.error(String(e?.message || '标记已收款失败'))
      } finally {
        markPaidBusyRef.current = false
      }
    })()
  }, [invoiceType, invoiceId, watchedPaymentMethod])

  useEffect(() => {
    loadCompanies().then(() => {})
    loadSavedCustomers().then(() => {})
  }, [])

  useEffect(() => {
    if (!maintenanceWorkId) return
    let active = true
    setMaintenanceReviewKey('')
    setMaintenanceLoadError('')
    setLoading(true)
    getJSON<{ invoice_id?: string; review_key?: string; draft?: Record<string, any> }>(
      `/invoices/work-order/${encodeURIComponent(maintenanceWorkId)}/archive-prefill`,
    ).then((data) => {
      if (!active) return
      if (data.invoice_id) { router.replace(invoicePreviewPath(data.invoice_id)); return }
      if (!data.draft || !data.review_key) throw new Error('没有可核对的维修发票资料')
      const { service_date, ...draft } = data.draft
      form.resetFields()
      form.setFieldsValue(draft)
      setMaintenanceServiceDate(String(service_date || ''))
      setMaintenanceReviewKey(data.review_key)
      setFormVersion(v => v + 1)
    }).catch((e: any) => {
      if (active) setMaintenanceLoadError(String(e?.message || '无法打开维修发票草稿'))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [maintenanceWorkId, form, router])

  useEffect(() => {
    if (!companies.length || maintenanceReview) return
    if (mode === 'new') {
      const def = companies.find(c => c.is_default) || companies[0]
      form.setFieldsValue({
        company_id: def?.id,
        invoice_type: 'invoice',
        currency: 'AUD',
        issue_date: dayjs(),
        due_date: dayjs().add(14, 'day'),
        valid_until: dayjs().add(30, 'day'),
        line_items: [],
      })
      lastSavedHashRef.current = stableHash({ ...form.getFieldsValue(true), discountAmount: 0 })
      try {
        const raw = window.localStorage.getItem('invoice:draft:new')
        if (raw) {
          const parsed = JSON.parse(raw)
          const draftAt = Number(parsed?.updatedAt || 0)
          if (draftAt && parsed?.values) {
            try { window.localStorage.removeItem('invoice:draft:new') } catch {}
          }
        }
      } catch {
      }
      return
    }
  }, [companies.length, mode, props.invoiceId, maintenanceReview])

  useEffect(() => {
    if (canSwitchInvoiceType) return
    if (invoiceType !== 'invoice') {
      form.setFieldsValue({ invoice_type: 'invoice' })
      setFormVersion(v => v + 1)
    }
  }, [canSwitchInvoiceType, invoiceType])

  useEffect(() => {
    if (invoiceType !== 'receipt') return
    const list = (form.getFieldValue('line_items') || []) as any[]
    if (!Array.isArray(list) || !list.length) return
    const needs = list.some((x) => String(x?.gst_type || '') !== 'GST_FREE')
    if (!needs) return
    setLineItems(list.map((x: any) => ({ ...x, gst_type: 'GST_FREE' })))
  }, [invoiceType])

  useEffect(() => {
    if (invoiceType !== 'quote') return
    if (!watchedValidUntil && watchedIssueDate) {
      form.setFieldsValue({ valid_until: dayjs(watchedIssueDate).add(30, 'day') })
      setFormVersion(v => v + 1)
    }
    if (form.getFieldValue('due_date')) {
      form.setFieldsValue({ due_date: null })
      setFormVersion(v => v + 1)
    }
  }, [invoiceType, watchedIssueDate, watchedValidUntil])

  function openItemEditor(params: { mode: 'add' } | { mode: 'edit'; index: number }) {
    if (lineItemsLocked || (maintenanceReview && params.mode === 'add')) {
      message.error('已开票发票不可修改项目明细')
      return
    }
    if (params.mode === 'add') {
      setItemModalIndex(null)
      itemModalForm.setFieldsValue({ title: '', content: '', quantity: 1, unit_price: 0, gst_type: (invoiceType === 'invoice' ? 'GST_10' : 'GST_FREE') })
      setItemModalOpen(true)
      return
    }
    const idx = params.index
    setItemModalIndex(idx)
    const v = form.getFieldValue(['line_items', idx]) || {}
    const d = splitItemDesc(v.description)
    itemModalForm.setFieldsValue({
      title: d.title,
      content: d.content,
      quantity: Number(v.quantity || 1),
      unit_price: Number(v.unit_price || 0),
      gst_type: (v.gst_type || 'GST_10') as GstType,
    })
    setItemModalOpen(true)
  }

  async function applyItemEditor() {
    const v = await itemModalForm.validateFields()
    const desc = joinItemDesc(v.title, v.content)
    if (!desc) throw new Error('请输入项目标题或内容')
    const nextItem = { description: desc, quantity: Number(v.quantity || 0), unit_price: Number(v.unit_price || 0), gst_type: (v.gst_type || 'GST_10') as GstType }
    if (itemModalIndex == null) {
      const list = (form.getFieldValue('line_items') || []) as any[]
      setLineItems([...list, nextItem])
      message.success('已添加项目')
    } else {
      const list = (form.getFieldValue('line_items') || []) as any[]
      const next = list.map((x: any, i: number) => i === itemModalIndex ? nextItem : x)
      setLineItems(next)
      message.success('已更新项目')
    }
    setItemModalOpen(false)
  }

  useEffect(() => {
    if (mode !== 'edit') return
    const id = String(props.invoiceId || '')
    if (!id) return
    setInvoiceId(id)
    loadInvoice(id).then(() => {})
    loadAudits(id).then(() => {})
    loadSendLogs(id).then(() => {})
    loadPaymentHistory(id).then(() => {})
  }, [mode, props.invoiceId])

  useEffect(() => {
    if (maintenanceReview) return
    const id = invoiceId
    const tick = async () => {
      if (!form.isFieldsTouched(true)) return
      if (autosaving) return
      setAutosaving(true)
      try { await saveDraft({ silent: true, fromAutosave: true }) } finally { setAutosaving(false) }
    }
    const iv = setInterval(() => { tick().then(() => {}) }, 30000)
    return () => clearInterval(iv)
  }, [invoiceId, autosaving, discountAmount, maintenanceReview])

  const steps = useMemo(() => {
    if (mode === 'new') return [{ title: '填写' }, { title: '核对' }, { title: '提交' }]
    return [{ title: '查看' }, { title: '修改' }, { title: '保存' }]
  }, [mode])

  const currentStep = useMemo(() => {
    if (mode === 'new') {
      if (!invoiceId) return 0
      const s = String(invoice?.status || 'draft')
      if (s === 'draft') return 1
      return 2
    }
    if (!form.isFieldsTouched(true)) return 0
    return 1
  }, [mode, invoiceId, invoice?.status, form, formVersion])

  const itemColumns: ColumnsType<any> = [
    { title: '项目描述', dataIndex: 'description', width: isMobile ? undefined : 420, render: (_: any, _r: any, idx: number) => {
      const raw = form.getFieldValue(['line_items', idx, 'description'])
      const d = splitItemDesc(raw)
      const title = d.title || '（未填写标题）'
      const content = d.content
      return (
        <div style={{ display:'flex', gap: 8, alignItems:'flex-start' }}>
          <Form.Item name={['line_items', idx, 'description']} rules={[{ required: true, message: '请输入项目描述' }]} hidden>
            <Input />
          </Form.Item>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, whiteSpace:'pre-wrap', wordBreak:'break-word', overflowWrap:'anywhere' }}>{title}</div>
            {content ? <div className={styles.muted} style={{ marginTop: 2, whiteSpace:'pre-wrap', wordBreak:'break-word', overflowWrap:'anywhere' }}>{content}</div> : null}
          </div>
        </div>
      )
    } },
    { title: '数量', dataIndex: 'quantity', width: 120, render: (_: any, _r: any, idx: number) => (
      <Form.Item name={['line_items', idx, 'quantity']} rules={[{ required: true, message: '数量必填' }]} style={{ marginBottom: 0 }}>
        <InputNumber min={0} step={1} style={{ width: '100%' }} disabled={lineAmountsLocked} />
      </Form.Item>
    ) },
    { title: '单价 (AUD)', dataIndex: 'unit_price', width: 160, render: (_: any, _r: any, idx: number) => (
      <Form.Item name={['line_items', idx, 'unit_price']} rules={[{ required: true, message: '单价必填' }]} style={{ marginBottom: 0 }}>
        <InputNumber min={0} step={1} style={{ width: '100%' }} prefix="$" disabled={lineAmountsLocked} />
      </Form.Item>
    ) },
    { title: '税率', dataIndex: 'gst_type', width: 140, render: (_: any, _r: any, idx: number) => (
      lineItemsSupportGst ? (
        <Form.Item name={['line_items', idx, 'gst_type']} rules={[{ required: true }]} style={{ marginBottom: 0 }}>
          <Select options={[
            { value: 'GST_INCLUDED_10', label: 'Included GST' },
            { value: 'GST_10', label: 'Excluded GST' },
            { value: 'GST_FREE', label: 'No GST' },
          ]} disabled={lineAmountsLocked} />
        </Form.Item>
      ) : (
        <>
          <Form.Item name={['line_items', idx, 'gst_type']} hidden initialValue="GST_FREE">
            <Input />
          </Form.Item>
          <span className={styles.muted}>No GST</span>
        </>
      )
    ) },
    { title: '小计 (AUD)', dataIndex: 'subtotal', width: 150, align: 'right', render: (_: any, _r: any, idx: number) => {
      const v = form.getFieldValue(['line_items', idx]) || {}
      const c = computeLine({ quantity: Number(v.quantity || 0), unit_price: Number(v.unit_price || 0), gst_type: (v.gst_type || 'GST_10') as GstType })
      return <b>{fmtMoney(c.line_total)}</b>
    } },
    { title: '操作', key: 'act', width: 96, render: (_: any, _r: any, idx: number) => (
      <Space size={6}>
        <Tooltip title="编辑">
          <Button
            type="text"
            aria-label="编辑"
            icon={<EditOutlined />}
            disabled={lineItemsLocked}
            onClick={() => openItemEditor({ mode: 'edit', index: idx })}
          />
        </Tooltip>
        <Popconfirm
          title="确认删除该项目？"
          okText="删除"
          cancelText="取消"
          disabled={lineItemsLocked}
          onConfirm={() => {
            const list = (form.getFieldValue('line_items') || []) as any[]
            setLineItems(list.filter((_: any, i: number) => i !== idx))
          }}
        >
          <Tooltip title="删除">
            <Button type="text" danger aria-label="删除" icon={<DeleteOutlined />} disabled={lineAmountsLocked} />
          </Tooltip>
        </Popconfirm>
      </Space>
    ) },
  ]

  const header = (
    <div className={styles.headerRow}>
      <div style={{ display:'flex', alignItems:'center', gap: 10 }}>
        <Button type="text" icon={<ArrowLeftOutlined />} aria-label="返回" onClick={() => router.push(maintenanceReview ? maintenanceBackPath() : (maintenancePreviewForEditor() || '/finance/invoices'))} />
        <span className={styles.headerTitle}>{maintenanceReview ? '核对维修发票' : mode === 'new' ? '新建发票' : '编辑发票'}</span>
        {invoice ? statusTag(String(invoice.status || 'draft')) : null}
        {autosaving ? <span className={styles.muted}>自动保存中…</span> : null}
      </div>
      <div style={{ minWidth: isMobile ? '100%' : 520, flex: isMobile ? '0 0 100%' : '0 0 auto' }}>
        <Steps items={steps as any} current={currentStep} size={isMobile ? 'small' : 'default'} />
      </div>
    </div>
  )

  return (
    <div className={styles.page}>
      <Card loading={loading} title={header}>
        {maintenanceLoadError ? <div role="alert" style={{ marginBottom: 12 }}>{maintenanceLoadError}</div> : null}
        <Form form={form} layout="vertical" onValuesChange={() => setFormVersion(v => v + 1)}>
          <Row gutter={16} className={styles.contentGrid}>
            <Col xs={24} lg={16}>
              <Card className={styles.sectionCard} title={<div className={styles.sectionTitle}><span>发票信息</span><span className={styles.muted}>必填</span></div>} style={{ marginBottom: 12 }}>
                <Row gutter={16}>
                  <Col xs={24} md={10}>
                    <Form.Item name="company_id" label="开票主体" rules={[{ required: true, message: '请选择开票主体' }]}>
                      <Select placeholder="选择开票主体" options={companyOptions} showSearch optionFilterProp="label" disabled={maintenanceArchive} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={6}>
                    <Form.Item name="invoice_type" label="发票类型" initialValue="invoice" rules={[{ required: true, message: '请选择发票类型' }]}>
                      <Select
                        options={[
                          { value: 'quote', label: '报价单（Quote）' },
                          { value: 'invoice', label: '发票（Invoice）' },
                          { value: 'receipt', label: '收据（Receipt）' },
                        ]}
                        disabled={maintenanceReview || maintenanceArchive || !canSwitchInvoiceType}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item name="currency" label="币种" initialValue="AUD" rules={[{ required: true }]}>
                      <Select options={[{ value: 'AUD', label: 'AUD' }]} disabled={maintenanceReview || maintenanceArchive} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item name="invoice_no" label={invoiceType === 'quote' ? '报价单号' : (invoiceType === 'receipt' ? '收据号' : '发票号')}>
                      <Input disabled placeholder="出号后自动生成" />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={16}>
                  {maintenanceReview ? <>
                    <Col xs={24} md={12}><Form.Item label="开票日期"><Input readOnly value="确认开票时自动填写" /></Form.Item></Col>
                    <Col xs={24} md={12}><Form.Item label="维修完成日"><Input readOnly value={maintenanceServiceDate || '—'} /></Form.Item></Col>
                  </> : <>
                  <Col xs={24} md={12}>
                    <Form.Item name="issue_date" label={invoiceType === 'quote' ? '报价日期' : (invoiceType === 'receipt' ? '收款日期' : '开票日期')} rules={[{ required: true, message: '请选择日期' }]}>
                      <DatePicker style={{ width: '100%' }} disabled={maintenanceArchive} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    {maintenanceArchive ? null : invoiceType === 'invoice' ? (
                      <Form.Item name="due_date" label="到期日期" rules={[{ required: true, message: '请选择到期日期' }]}>
                        <DatePicker style={{ width: '100%' }} />
                      </Form.Item>
                    ) : invoiceType === 'quote' ? (
                      <Form.Item name="valid_until" label="有效期至" rules={[{ required: true, message: '请选择有效期' }]}>
                        <DatePicker style={{ width: '100%' }} />
                      </Form.Item>
                    ) : (
                      <Form.Item name="payment_method" label="收款方式" rules={[{ required: true, message: '请选择收款方式' }]}>
                        <Select
                          placeholder="选择收款方式"
                          options={invoicePaymentMethodOptions}
                        />
                      </Form.Item>
                    )}
                  </Col>
                  </>}
                </Row>
                {invoiceType === 'quote' ? (
                  <div className={styles.muted} style={{ marginTop: -6, marginBottom: 6 }}>此报价有效期为30天</div>
                ) : null}
              </Card>

              <Card
                className={styles.sectionCard}
                title={<div className={styles.sectionTitle}><span>客户信息</span><span className={styles.muted}>选填</span></div>}
                extra={<Button type="link" icon={<SettingOutlined />} onClick={() => { try { router.push('/finance/invoices?tab=customers') } catch {} }}>管理常用客户</Button>}
                style={{ marginBottom: 12 }}
              >
                <Form.Item name="customer_id" hidden>
                  <Input />
                </Form.Item>
                <Row gutter={16} style={{ marginBottom: 6 }}>
                  <Col xs={24} md={12}>
                    <Select
                      style={{ width: '100%' }}
                      placeholder="选择常用客户"
                      value={selectedCustomerId}
                      options={savedCustomers.map((c) => ({
                        value: c.id,
                        label: `${c.name || '-'}${c.email ? ` · ${c.email}` : ''}`,
                      }))}
                      onChange={(v) => {
                        if (!v) {
                          setSelectedCustomerId(undefined)
                          form.setFieldsValue({ customer_id: '' })
                          setFormVersion(x => x + 1)
                          return
                        }
                        setSelectedPropertyId(undefined)
                        setSelectedCustomerId(v)
                        const c = savedCustomers.find(x => x.id === v)
                        if (!c) return
                        form.setFieldsValue({
                          customer_id: c.id,
                          bill_to_name: c.name || '',
                          bill_to_email: c.email || '',
                          bill_to_phone: c.phone || '',
                          bill_to_abn: c.abn || '',
                          bill_to_address: c.address || '',
                        })
                        setFormVersion(x => x + 1)
                      }}
                      allowClear
                    />
                  </Col>
                  <Col xs={24} md={12}>
                    <Select
                      style={{ width: '100%' }}
                      placeholder="选择房号"
                      value={selectedPropertyId}
                      options={propertyOptions.map((x) => ({
                        value: x.property_id,
                        label: `${x.property_code}${x.landlord_name ? ` · ${x.landlord_name}` : ''}${x.property_address ? ` · ${x.property_address}` : ''}`,
                      }))}
                      loading={propertyOptionsLoading}
                      onChange={(v) => {
                        if (!v) { setSelectedPropertyId(undefined); return }
                        setSelectedPropertyId(v)
                        setSelectedCustomerId(undefined)
                        form.setFieldsValue({ customer_id: '' })
                        const opt = propertyOptions.find(x => x.property_id === v)
                        if (!opt) return
                        form.setFieldsValue({
                          bill_to_name: opt.landlord_name || '',
                          bill_to_email: '',
                          bill_to_phone: '',
                          bill_to_abn: '',
                          bill_to_address: opt.property_address || '',
                        })
                        setFormVersion(x => x + 1)
                      }}
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      filterOption={false}
                      onDropdownVisibleChange={(open) => { if (open && !propertyOptions.length) loadPropertyOptions().then(() => {}) }}
                      onSearch={(text) => {
                        try { if (propertySearchTimerRef.current) clearTimeout(propertySearchTimerRef.current) } catch {}
                        propertySearchTimerRef.current = setTimeout(() => { loadPropertyOptions(text).then(() => {}) }, 250)
                      }}
                    />
                  </Col>
                </Row>
                <Divider style={{ margin: '12px 0' }} />
                <Row gutter={16}>
                  <Col xs={24} md={8}>
                    <Form.Item name="bill_to_name" label="姓名">
                      <Input placeholder="客户姓名" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="bill_to_email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
                      <Input placeholder="name@example.com" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="bill_to_phone" label="电话">
                      <Input placeholder="联系电话" />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={16}>
                  {invoiceType === 'invoice' ? (
                    <Col xs={24} md={8}>
                      <Form.Item name="bill_to_abn" label="税号">
                        <Input placeholder="税号/ABN" />
                      </Form.Item>
                    </Col>
                  ) : null}
                  {invoiceType !== 'receipt' ? (
                    <Col xs={24} md={invoiceType === 'invoice' ? 16 : 24}>
                      <Form.Item name="bill_to_address" label="地址">
                        <Input placeholder="详细地址" />
                      </Form.Item>
                    </Col>
                  ) : null}
                </Row>
                <div style={{ marginTop: 4 }}>
                  <Checkbox checked={saveAsCommonCustomer} onChange={(e) => setSaveAsCommonCustomer(e.target.checked)}>
                    <Space size={6}>
                      <span>保存为常用客户</span>
                      <InfoCircleOutlined className={styles.muted} />
                    </Space>
                  </Checkbox>
                </div>
              </Card>

              <Card
                className={styles.sectionCard}
                title={<div className={styles.sectionTitle}><span>项目明细</span><span className={styles.muted}>必填</span></div>}
                extra={(
                  <Tooltip title="添加项目">
                    <Button
                      type="primary"
                      shape="circle"
                      aria-label="添加项目"
                      icon={<PlusOutlined />}
                      disabled={lineAmountsLocked}
                      onClick={(e) => {
                        try { e.preventDefault(); e.stopPropagation() } catch {}
                        openItemEditor({ mode: 'add' })
                      }}
                    />
                  </Tooltip>
                )}
                style={{ marginBottom: 12 }}
              >
                  {!isMobile ? (
                    <Table
                      rowKey={(_, idx) => String(idx)}
                      dataSource={((form.getFieldValue('line_items') || []) as any[])}
                      columns={itemColumns}
                      pagination={false}
                    />
                  ) : (
                    <div style={{ display:'grid', gap: 10 }}>
                      {(((form.getFieldValue('line_items') || []) as any[]) as any[]).map((_x: any, idx: number) => (
                        <Card key={idx} size="small">
                          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap: 10, marginBottom: 6 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <Form.Item name={['line_items', idx, 'description']} rules={[{ required: true, message: '请输入项目描述' }]} hidden>
                                <Input />
                              </Form.Item>
                              {(() => {
                                const raw = form.getFieldValue(['line_items', idx, 'description'])
                                const d = splitItemDesc(raw)
                                const title = d.title || '（未填写标题）'
                                const content = d.content
                                return (
                                  <>
                                    <div style={{ fontWeight: 700, whiteSpace:'pre-wrap', wordBreak:'break-word', overflowWrap:'anywhere' }}>{title}</div>
                                    {content ? <div className={styles.muted} style={{ marginTop: 2, whiteSpace:'pre-wrap', wordBreak:'break-word', overflowWrap:'anywhere' }}>{content}</div> : null}
                                  </>
                                )
                              })()}
                            </div>
                            <Space size={6}>
                              <Tooltip title="编辑">
                                <Button type="text" aria-label="编辑" icon={<EditOutlined />} disabled={lineItemsLocked} onClick={() => openItemEditor({ mode: 'edit', index: idx })} />
                              </Tooltip>
                              <Popconfirm title="确认删除该项目？" okText="删除" cancelText="取消" disabled={lineAmountsLocked} onConfirm={() => {
                                const list = (form.getFieldValue('line_items') || []) as any[]
                                setLineItems(list.filter((_: any, i: number) => i !== idx))
                              }}>
                                <Tooltip title="删除">
                                  <Button type="text" danger aria-label="删除" icon={<DeleteOutlined />} disabled={lineAmountsLocked} />
                                </Tooltip>
                              </Popconfirm>
                            </Space>
                          </div>
                          <Row gutter={12}>
                            <Col span={8}>
                              <Form.Item name={['line_items', idx, 'quantity']} label="数量" rules={[{ required: true, message: '必填' }]}>
                                <InputNumber min={0} step={1} style={{ width: '100%' }} disabled={lineAmountsLocked} />
                              </Form.Item>
                            </Col>
                            <Col span={10}>
                              <Form.Item name={['line_items', idx, 'unit_price']} label="单价" rules={[{ required: true, message: '必填' }]}>
                                <InputNumber min={0} step={1} style={{ width: '100%' }} prefix="$" disabled={lineAmountsLocked} />
                              </Form.Item>
                            </Col>
                            <Col span={6}>
                              {lineItemsSupportGst ? (
                                <Form.Item name={['line_items', idx, 'gst_type']} label="税率" rules={[{ required: true }]}>
                                  <Select options={[
                                    { value: 'GST_INCLUDED_10', label: 'Included GST' },
                                    { value: 'GST_10', label: 'Excluded GST' },
                                    { value: 'GST_FREE', label: 'No GST' },
                                  ]} disabled={lineAmountsLocked} />
                                </Form.Item>
                              ) : (
                                <>
                                  <Form.Item name={['line_items', idx, 'gst_type']} hidden initialValue="GST_FREE">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item label="税率" style={{ marginBottom: 0 }}>
                                    <Input value="No GST" disabled />
                                  </Form.Item>
                                </>
                              )}
                            </Col>
                          </Row>
                          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                            <span className={styles.muted}>小计</span>
                            <b>{(() => {
                              const v = form.getFieldValue(['line_items', idx]) || {}
                              const c = computeLine({ quantity: Number(v.quantity || 0), unit_price: Number(v.unit_price || 0), gst_type: (v.gst_type || 'GST_10') as GstType })
                              return fmtMoney(c.line_total)
                            })()}</b>
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
              </Card>

              <Modal
                open={itemModalOpen}
                title={itemModalIndex == null ? '新增项目' : '编辑项目'}
                okText={itemModalIndex == null ? '添加' : '保存'}
                cancelText="取消"
                onCancel={() => setItemModalOpen(false)}
                onOk={async () => {
                  try {
                    await applyItemEditor()
                  } catch (e: any) {
                    message.error(String(e?.message || '操作失败'))
                  }
                }}
              >
                <Form form={itemModalForm} layout="vertical">
                  <Form.Item name="title" label="项目标题" rules={[{ required: true, message: '请输入项目标题' }]}>
                    <Input placeholder="请输入项目标题" />
                  </Form.Item>
                  <Form.Item name="content" label="项目内容描述（文本）">
                    <Input.TextArea rows={4} placeholder="请输入项目内容描述（可选）" />
                  </Form.Item>
                  <Row gutter={12}>
                    <Col span={8}>
                      <Form.Item name="quantity" label="数量" rules={[{ required: true, message: '必填' }]}>
                        <InputNumber disabled={lineAmountsLocked} min={0} step={1} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={10}>
                      <Form.Item name="unit_price" label="单价 (AUD)" rules={[{ required: true, message: '必填' }]}>
                        <InputNumber disabled={lineAmountsLocked} min={0} step={1} style={{ width: '100%' }} prefix="$" />
                      </Form.Item>
                    </Col>
                    <Col span={6}>
                      {lineItemsSupportGst ? (
                        <Form.Item name="gst_type" label="税率" rules={[{ required: true }]}>
                          <Select options={[
                            { value: 'GST_INCLUDED_10', label: 'Included GST' },
                            { value: 'GST_10', label: 'Excluded GST' },
                            { value: 'GST_FREE', label: 'No GST' },
                          ]} />
                        </Form.Item>
                      ) : (
                        <Form.Item name="gst_type" label="税率" initialValue="GST_FREE">
                          <Select disabled options={[{ value: 'GST_FREE', label: 'No GST' }]} />
                        </Form.Item>
                      )}
                    </Col>
                  </Row>
                </Form>
              </Modal>

              <Card className={styles.sectionCard} title={<div className={styles.sectionTitle}><span>备注与条款</span><span className={styles.muted}>选填</span></div>} style={{ marginBottom: 12 }}>
                <Row gutter={16}>
                  <Col xs={24} md={12}>
                    <Form.Item name="notes" label="备注">
                      <Input.TextArea rows={3} placeholder="备注（可选）" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name="terms" label="条款">
                      <Input.TextArea rows={3} placeholder="条款（可选）" />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>

              {!maintenanceReview ? <Card className={styles.sectionCard} title={<div className={styles.sectionTitle}><span>维修照片</span><span className={styles.muted}>选填</span></div>} style={{ marginBottom: 12 }}>
                <div className={styles.muted} style={{ marginBottom: 12 }}>支持上传维修前照片和维修后照片，也可以只上传维修后照片。</div>
                <Row gutter={16}>
                  <Col xs={24} md={12}>
                    <Form.Item label="维修前照片">
                      <Upload
                        accept="image/*"
                        listType="picture-card"
                        multiple
                        fileList={beforePhotoFiles}
                        onPreview={previewRepairPhoto}
                        onRemove={(file) => removeRepairPhoto(file, setBeforePhotoFiles)}
                        customRequest={async ({ file, onProgress, onSuccess, onError }: any) => {
                          const uid = Math.random().toString(36).slice(2)
                          setBeforePhotoFiles((current) => [...current, { uid, name: (file as any)?.name || 'before-photo', status: 'uploading', percent: 0 } as UploadFile])
                          try {
                            await uploadRepairPhoto({
                              kind: INVOICE_REPAIR_BEFORE_KIND,
                              file: file as File,
                              uid,
                              setFiles: setBeforePhotoFiles,
                              onProgress,
                            })
                            onSuccess?.({ ok: true }, file)
                          } catch (e: any) {
                            setBeforePhotoFiles((current) => current.map((item) => item.uid === uid ? { ...item, status: 'error' } as UploadFile : item))
                            onError?.(e)
                            message.error(String(e?.message || '上传维修前照片失败'))
                          }
                        }}
                      >
                        <div>
                          <PictureOutlined />
                          <div style={{ marginTop: 8 }}>上传</div>
                        </div>
                      </Upload>
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item label="维修后照片">
                      <Upload
                        accept="image/*"
                        listType="picture-card"
                        multiple
                        fileList={afterPhotoFiles}
                        onPreview={previewRepairPhoto}
                        onRemove={(file) => removeRepairPhoto(file, setAfterPhotoFiles)}
                        customRequest={async ({ file, onProgress, onSuccess, onError }: any) => {
                          const uid = Math.random().toString(36).slice(2)
                          setAfterPhotoFiles((current) => [...current, { uid, name: (file as any)?.name || 'after-photo', status: 'uploading', percent: 0 } as UploadFile])
                          try {
                            await uploadRepairPhoto({
                              kind: INVOICE_REPAIR_AFTER_KIND,
                              file: file as File,
                              uid,
                              setFiles: setAfterPhotoFiles,
                              onProgress,
                            })
                            onSuccess?.({ ok: true }, file)
                          } catch (e: any) {
                            setAfterPhotoFiles((current) => current.map((item) => item.uid === uid ? { ...item, status: 'error' } as UploadFile : item))
                            onError?.(e)
                            message.error(String(e?.message || '上传维修后照片失败'))
                          }
                        }}
                      >
                        <div>
                          <PictureOutlined />
                          <div style={{ marginTop: 8 }}>上传</div>
                        </div>
                      </Upload>
                    </Form.Item>
                  </Col>
                </Row>
              </Card> : null}

              {mode === 'edit' && invoiceId ? (
                <Collapse
                  items={[
                    {
                      key: 'audits',
                      label: '变更记录',
                      children: (
                        <div style={{ display:'grid', gap: 12 }}>
                          <div>
                            {auditRows.length ? (
                              <Table
                                size="small"
                                rowKey="id"
                                dataSource={auditRows}
                                pagination={{ pageSize: 10 }}
                                columns={[
                                  { title: '时间', dataIndex: 'created_at', width: 180, render: (v: any) => String(v || '').replace('T', ' ').slice(0, 19) },
                                  { title: '操作人', dataIndex: 'actor_id', width: 160, render: (v: any) => v || '-' },
                                  { title: '动作', dataIndex: 'action', width: 160 },
                                ]}
                              />
                            ) : (
                              <div className={styles.muted}>暂无变更记录</div>
                            )}
                          </div>
                          <div>
                            <Divider style={{ margin: '10px 0' }} />
                            <b>发送记录</b>
                            <div style={{ marginTop: 6 }}>
                              {sendLogs.length ? (
                                <Table
                                  size="small"
                                  rowKey="id"
                                  dataSource={sendLogs}
                                  pagination={{ pageSize: 5 }}
                                  columns={[
                                    { title: '时间', dataIndex: 'created_at', width: 180, render: (v: any) => String(v || '').replace('T', ' ').slice(0, 19) },
                                    { title: 'To', dataIndex: 'to_email', render: (v: any) => v || '-' },
                                    { title: '状态', dataIndex: 'status', width: 100, render: (v: any) => v || 'sent' },
                                  ]}
                                />
                              ) : (
                                <div className={styles.muted}>暂无发送记录</div>
                              )}
                            </div>
                          </div>
                          <div>
                            <Divider style={{ margin: '10px 0' }} />
                            <b>付款记录</b>
                            <div style={{ marginTop: 6 }}>
                              {paymentEvents.length ? (
                                <Table
                                  size="small"
                                  rowKey="id"
                                  dataSource={paymentEvents}
                                  pagination={{ pageSize: 5 }}
                                  columns={[
                                    { title: '时间', dataIndex: 'created_at', width: 180, render: (v: any) => String(v || '').replace('T', ' ').slice(0, 19) },
                                    { title: '状态', dataIndex: 'status', width: 110, render: (v: any) => v || '-' },
                                    { title: '方式', dataIndex: 'payment_method', width: 160, render: (v: any) => v || '-' },
                                    { title: '备注', dataIndex: 'payment_method_note', render: (v: any) => v || '-' },
                                  ]}
                                />
                              ) : (
                                <div className={styles.muted}>暂无付款记录</div>
                              )}
                            </div>
                          </div>
                        </div>
                      ),
                    },
                  ]}
                />
              ) : null}
            </Col>

            <Col xs={24} lg={8}>
              <Card className={styles.summaryCard} title="金额计算" styles={{ body: { padding: 16 } }}>
                <div className={styles.summaryRow}><span>小计</span><b>{fmtMoney(derived.totals.subtotal)}</b></div>
                {lineItemsSupportGst ? (
                  <>
                    <div className={styles.summaryRow}><span>GST 模式</span><span>{gstModeLabel}</span></div>
                    <div className={styles.summaryRow}><span>税费 (GST)</span><b>{fmtMoney(derived.totals.tax_total)}</b></div>
                  </>
                ) : null}
                <div className={styles.summaryRow} style={{ alignItems:'center' }}>
                  <span>$ 折扣</span>
                  <InputNumber min={0} step={1} disabled={maintenanceReview} value={discountAmount} onChange={(v) => setDiscountAmount(Number(v || 0))} style={{ width: 140 }} />
                </div>
                <div className={styles.summaryTotal}><span>总计</span><span style={{ color: '#0052D9' }}>{fmtMoney(derived.totals.total)} {String(form.getFieldValue('currency') || 'AUD')}</span></div>
                <div className={styles.summaryRow}><span>状态</span><Tag color={payStatusLabel === 'PAID' ? 'blue' : (payStatusLabel === 'UNPAID' ? 'default' : 'red')}>{maintenanceReview ? '待确认开票' : payStatusLabel}</Tag></div>
                <Divider style={{ margin: '10px 0' }} />
                {maintenanceReview ? <div className={styles.muted}>确认后直接存为已付，不会重新收款。金额和 GST 来自已确认的工单；如有误请先核对工单。</div> : maintenanceArchive ? <div className={styles.muted}>已付维修发票，可更正描述和收票资料，无需再收款。</div> : invoiceType !== 'receipt' ? (
                  <>
                    <Form.Item name="payment_method" label="付款方式" style={{ marginBottom: 8 }}>
                      <Select
                        placeholder="选择付款方式（可选）"
                        options={invoicePaymentMethodOptions}
                      />
                    </Form.Item>
                    <Form.Item name="payment_method_note" label="付款方式备注" style={{ marginBottom: 0 }}>
                      <Input placeholder="例如：参考号/说明（可选）" />
                    </Form.Item>
                  </>
                ) : null}
                <div className={styles.muted} style={{ marginTop: 10 }}>
                  开票主体：{(() => {
                    const c = companyById[String(form.getFieldValue('company_id') || '')]
                    return c ? `${c.legal_name} (${c.abn})` : '-'
                  })()}
                </div>
              </Card>
            </Col>
          </Row>

          <div className={styles.stickyFooter}>
            <div className={styles.footerInner}>
              <Button
                onClick={() => {
                  if (maintenanceReview) { router.push(maintenanceBackPath()); return }
                  try {
                    const maintenancePreview = maintenancePreviewForEditor()
                    if (maintenancePreview) router.push(maintenancePreview)
                    else if (typeof window !== 'undefined' && window.history.length > 1) router.back()
                    else router.push('/finance/invoices')
                  } catch {
                    try { router.push('/finance/invoices') } catch {}
                  }
                }}
              >
                取消
              </Button>
              {status === 'draft' && !maintenanceReview ? (
                <Button onClick={() => saveDraft({})} loading={saving}>保存草稿</Button>
              ) : null}
              {!maintenanceReview ? <Button onClick={() => {
                if (!invoiceId) { message.warning('请先保存草稿'); return }
                try { router.push(invoicePreviewPath(invoiceId)) } catch {}
              }} disabled={!invoiceId}>预览/打印</Button> : null}
              <Button
                type="primary"
                onClick={() => {
                  if (maintenanceReview) { void submitMaintenanceArchive(); return }
                  if (status === 'draft') {
                    submitPrimary().catch(() => {})
                    return
                  }
                  const maintenancePreview = maintenancePreviewForEditor()
                  if (!maintenancePreview) {
                    saveDraft({}).catch(() => {})
                    return
                  }
                  setSaving(true)
                  saveDraft({ returnToPreview: maintenancePreview })
                    .catch(() => {})
                    .finally(() => setSaving(false))
                }}
                loading={saving}
                disabled={maintenanceReview ? loading || !maintenanceReviewKey || !hasPerm('invoice.issue') : !hasPerm('invoice.draft.create') && !hasPerm('invoice.issue')}
              >
                {maintenanceReview ? '确认开票并存为已付' : status === 'draft' ? '提交并预览' : '保存修改'}
              </Button>
            </div>
          </div>
        </Form>
      </Card>
    </div>
  )
}
