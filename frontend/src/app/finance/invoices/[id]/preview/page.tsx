"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, App, Button, Card, Col, Grid, Row, Space } from 'antd'
import { ArrowLeftOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { useRouter } from 'next/navigation'
import { API_BASE, authHeaders, getJSON } from '../../../../../lib/api'
import { hasPerm } from '../../../../../lib/auth'
import { maintenanceInvoiceQuery } from '../../../../../lib/maintenanceInvoiceNavigation'
import { buildInvoiceTemplateHtml, normalizeAssetUrl } from '../../../../../lib/invoiceTemplateHtml'

export default function InvoicePreviewPage({ params }: { params: { id: string } }) {
  const router = useRouter()
  const { message } = App.useApp()
  const screens = Grid.useBreakpoint()
  const isMobile = !screens.md

  const id = String(params?.id || '')
  const [invoice, setInvoice] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [maintenanceQuery, setMaintenanceQuery] = useState('')
  const fromMaintenance = !!maintenanceQuery
  useEffect(() => { setMaintenanceQuery(maintenanceInvoiceQuery(location.search)) }, [])
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  function isR2Url(u: string) {
    try {
      const url = new URL(u)
      const host = String(url.hostname || '').toLowerCase()
      return host.endsWith('.r2.dev') || host.includes('r2.cloudflarestorage.com')
    } catch {
      return false
    }
  }

  async function tryFetchDataUrl(url: string) {
    const u = String(url || '').trim()
    if (!u) return null
    if (u.startsWith('data:')) return u
    try {
      const resp = await fetch(u, { credentials: 'include' })
      if (!resp.ok) return null
      const blob = await resp.blob()
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('read_logo_failed'))
        reader.readAsDataURL(blob)
      })
      if (!String(dataUrl || '').startsWith('data:')) return null
      return dataUrl
    } catch {
      return null
    }
  }

  async function waitForIframeAssets(doc: Document) {
    try {
      const fonts: any = (doc as any).fonts
      if (fonts?.ready) {
        await Promise.race([fonts.ready, new Promise((r) => setTimeout(r, 1500))])
      }
    } catch {}
    try {
      const imgs = Array.from(doc.images || [])
      const loaders = imgs.map((img) => {
        if (img.complete) return Promise.resolve()
        return new Promise<void>((resolve) => {
          const done = () => {
            img.removeEventListener('load', done)
            img.removeEventListener('error', done)
            resolve()
          }
          img.addEventListener('load', done)
          img.addEventListener('error', done)
        })
      })
      await Promise.race([Promise.all(loaders), new Promise((r) => setTimeout(r, 4000))])
    } catch {}
  }

  useEffect(() => {
    if (!id) return
    setLoading(true)
    getJSON<any>(`/invoices/${id}`)
      .then(async (j) => {
        const next = { ...(j || {}), company: { ...(j?.company || {}) } }
        const logo = String(next.company?.logo_url || '').trim()
        if (logo) {
          const abs = normalizeAssetUrl(logo)
          const proxied = isR2Url(abs) ? `${normalizeAssetUrl('/public/r2-image')}?url=${encodeURIComponent(abs)}` : abs
          const inlined = await tryFetchDataUrl(proxied)
          next.company.logo_url = inlined || proxied
        }
        setInvoice(next)
      })
      .catch((e: any) => message.error(String(e?.message || '加载失败')))
      .finally(() => setLoading(false))
  }, [id])

  const srcDoc = useMemo(() => {
    if (!invoice) return ''
    const data = { invoice: invoice, company: invoice.company || {} }
    return buildInvoiceTemplateHtml({ template: 'classic', data })
  }, [invoice])

  async function doPrint() {
    try {
      const doc = iframeRef.current?.contentDocument
      if (!doc) { message.error('打印失败'); return }
      const printCss = `
        @media print {
          @page { size: A4; margin: 20mm; }
          .inv-header { grid-template-columns: 1fr 1fr !important; gap: 16px !important; }
          .inv-title { text-align: right !important; }
          .inv-band { grid-template-columns: 1fr 1fr !important; }
          .inv-footer-grid { grid-template-columns: 1fr 0.9fr !important; }
        }
      `
      const win = iframeRef.current?.contentWindow
      if (!win) return
      win.focus()
      await withTempStyle(doc, 'inv-print-style', printCss, async () => {
        await waitForIframeAssets(doc)
        win.print()
      })
    } catch {
      message.error('打印失败')
    }
  }

  async function withTempStyle<T>(doc: Document, id: string, cssText: string, fn: () => Promise<T>): Promise<T> {
    const prev = doc.getElementById(id)
    if (prev) prev.remove()
    const st = doc.createElement('style')
    st.id = id
    st.textContent = cssText
    doc.head.appendChild(st)
    try {
      return await fn()
    } finally {
      try { st.remove() } catch {}
    }
  }

  async function exportPdf(invoiceNumber = invoice?.invoice_no) {
    const key = 'invoice-export-pdf'
    message.loading({ content: '正在生成 PDF…', key, duration: 0 })
    try {
      const resp = await fetch(`${API_BASE}/invoices/invoice-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ invoice_id: id }),
      })
      if (!resp.ok) {
        let msg = `HTTP ${resp.status}`
        try { const j = await resp.json() as any; msg = String(j?.message || msg) } catch {}
        throw new Error(msg)
      }
      const blob = await resp.blob()
      const name = `invoice_${invoiceNumber || id}_${dayjs().format('YYYYMMDD_HHmm')}.pdf`.replace(/[^\w\-\.]+/g, '_')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      message.success({ content: 'PDF 已导出', key })
    } catch (e: any) {
      message.error({ content: String(e?.message || '导出失败'), key })
    }
  }

  const needsDescriptionReview = fromMaintenance && invoice?.payment_method === 'maintenance_owner_archive' &&
    invoice?.line_items?.some((line: any) => /^Maintenance service(?: \(.*\))?$/i.test(String(line?.description || '').trim()))
  return (
    <div style={{ background: '#F5F7FA', padding: 16, minHeight: 'calc(100vh - 64px)' }}>
      <Card
        loading={loading}
        title="发票预览"
        extra={(
          <Space wrap style={{ justifyContent: isMobile ? 'flex-start' : 'flex-end' }}>
            <Button icon={<ArrowLeftOutlined />} onClick={() => { try { router.push(fromMaintenance ? `/maintenance/records${maintenanceQuery}` : '/finance/invoices') } catch {} }}>{fromMaintenance ? '返回维修记录' : '返回开票记录'}</Button>
            <Button onClick={doPrint} disabled={!srcDoc}>打印</Button>
            <Button type={fromMaintenance ? 'primary' : 'default'} onClick={() => exportPdf()} disabled={!srcDoc}>{fromMaintenance ? '下载 PDF' : '导出 PDF'}</Button>
            {fromMaintenance
              ? (invoice && (hasPerm('invoice.draft.create') || hasPerm('invoice.issue')) && <Button onClick={() => router.push(`/finance/invoices/${encodeURIComponent(id)}${maintenanceQuery}`)}>编辑发票</Button>)
              : <Button type="primary" onClick={() => router.back()}>返回编辑</Button>}
          </Space>
        )}
      >
        {needsDescriptionReview && <Alert type="warning" showIcon message="这张发票仍使用通用项目描述。若维修单已有英文开票描述，可在「编辑发票」中更新后再下载。" style={{ marginBottom: 12 }} />}
        <Row gutter={16}>
          <Col span={24}>
            <div style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
              <iframe
                ref={iframeRef}
                title="invoice-preview"
                style={{
                  width: isMobile ? '100%' : 980,
                  height: isMobile ? 760 : 900,
                  border: '1px solid rgba(0,0,0,0.08)',
                  borderRadius: 10,
                  background: '#fff',
                }}
                srcDoc={srcDoc}
              />
            </div>
          </Col>
        </Row>
      </Card>
    </div>
  )
}
