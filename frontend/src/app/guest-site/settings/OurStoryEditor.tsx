'use client'

import { Alert, App, Button, Collapse, Drawer, Input, Popconfirm, Space, Spin, Tag, Typography, Upload } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE, authHeaders, getJSON, postJSON, putJSON } from '../../../lib/api'
import { hasPerm, preloadRolePerms } from '../../../lib/auth'

const api = '/cms/guest-site/content/our-story'
const guestOrigin = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_BOOKING_SITE_URL || process.env.NEXT_PUBLIC_BOOKING_FRONTEND_URL || 'http://localhost:3004').origin } catch { return '' }
})()
type Content = Record<string, string>
type State = { revision: number; draft: Content | null; published: Content | null }
type Initial = State & { defaults: Content }
const sections = Object.entries({ hero: '首屏', beginning: '创立故事', growth: '发展历程', care: '房源维护', lessons: '经验与理念', contact: '页尾联系区' })
const labels: Record<string, string> = {
  title: '标题', eyebrow: '小标题', note: '首屏旁注', button: '按钮文字', image: '图片', alt: '图片无障碍描述', caption: '图片说明（可留空）', quote: '引语',
}
function label(field: string) {
  const milestone = /^milestone(\d+)(Year|Value|Note)$/.exec(field)
  if (milestone) return `里程碑 ${milestone[1]} · ${({ Year: '年份', Value: '数据', Note: '说明' })[milestone[2] as 'Year' | 'Value' | 'Note']}`
  return labels[field] || `正文第 ${field.replace('paragraph', '')} 段`
}
function imageUrl(value: string) {
  if (value.startsWith('/our-story/') && guestOrigin) return guestOrigin + value
  if (value.startsWith('/uploads/')) return API_BASE.startsWith('/') ? API_BASE + value : new URL(value, API_BASE).href
  try {
    const parsed = new URL(value)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href
  } catch {}
  return undefined
}

export default function OurStoryEditor() {
  const { message } = App.useApp()
  const [record, setRecord] = useState<State>()
  const [defaults, setDefaults] = useState<Content>({})
  const [content, setContent] = useState<Content>({})
  const [canWrite, setCanWrite] = useState(false)
  const [busy, setBusy] = useState('')
  const running = useRef(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ nonce: string; content: Content }>()
  const [previewReady, setPreviewReady] = useState(false)
  const [previewTimedOut, setPreviewTimedOut] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const dirty = Boolean(record && Object.keys(defaults).some(key => content[key] !== (record.draft || record.published || defaults)[key]))

  const load = useCallback(async () => {
    setError('')
    try {
      const data = await getJSON<Initial>(api)
      setDefaults(data.defaults)
      setContent(data.draft || data.published || data.defaults)
      setRecord(data)
    } catch {
      setError('读取 Our Story 失败，请确认已登录后台或稍后重试。')
    }
  }, [])

  useEffect(() => {
    void load()
    let alive = true
    void preloadRolePerms().then(() => { if (alive) setCanWrite(hasPerm('guest_site_settings.write')) }).catch(() => {})
    return () => { alive = false }
  }, [load])

  useEffect(() => {
    if (!dirty) return
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty])

  const sendPreview = useCallback(() => {
    if (!preview || !guestOrigin) return
    frame.current?.contentWindow?.postMessage({ type: 'mz-admin-story-preview', ...preview }, guestOrigin)
  }, [preview])
  useEffect(() => {
    if (!preview || !guestOrigin) return
    const receive = (event: MessageEvent) => {
      if (event.origin !== guestOrigin || event.source !== frame.current?.contentWindow || event.data?.nonce !== preview.nonce) return
      if (event.data?.type === 'mz-story-preview-ready') sendPreview()
      if (event.data?.type === 'mz-story-preview-rendered') setPreviewReady(true)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [preview, sendPreview])

  useEffect(() => {
    if (!preview || previewReady) return
    const timer = window.setTimeout(() => setPreviewTimedOut(true), 15000)
    return () => window.clearTimeout(timer)
  }, [preview, previewReady])

  function textValid() {
    const missing = Object.keys(defaults).find(key => !key.endsWith('.caption') && !content[key]?.trim())
    if (missing) {
      const [section, field] = missing.split('.')
      message.warning(`请填写「${sections.find(([key]) => key === section)?.[1]} · ${label(field)}」。`)
      return false
    }
    return true
  }

  async function save(publish: boolean) {
    if (!record || !canWrite || running.current || (publish && (!record.draft || dirty)) || !textValid()) return
    running.current = true
    setBusy(publish ? 'publish' : 'save')
    try {
      const next = publish
        ? await postJSON<State>(api + '/publish', { revision: record.revision })
        : await putJSON<State>(api + '/draft', { revision: record.revision, content })
      setRecord(next)
      setContent(next.draft || next.published || defaults)
      message.success(publish ? 'Our Story 已发布' : '草稿已保存，访客页面未改变')
    } catch (err) {
      if (err instanceof Error && err.message.includes('guest_site_story_version_conflict')) {
        message.error('另一位编辑者已更新。请先复制你的修改，再刷新页面以免覆盖。')
      } else message.error(publish ? '发布失败，当前公开内容未确认改变。' : '草稿保存失败，请重试。')
    } finally {
      running.current = false
      setBusy('')
    }
  }

  async function upload(key: string, file: File) {
    if (!canWrite || running.current) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      message.warning('请上传 10 MB 以内的 JPG、PNG 或 WebP 图片。')
      return
    }
    running.current = true
    setBusy(key)
    try {
      const payload = new FormData()
      payload.append('file', file)
      const response = await fetch(API_BASE + api + '/images', { method: 'POST', headers: authHeaders(), body: payload })
      const data = await response.json()
      if (!response.ok || typeof data.url !== 'string' || !imageUrl(data.url)) throw new Error()
      const captionKey = key.replace(/\.image$/, '.caption')
      const altKey = key.replace(/\.image$/, '.alt')
      setContent(current => ({
        ...current, [key]: data.url,
        [captionKey]: current[captionKey] === defaults[captionKey] ? '' : current[captionKey],
        [altKey]: current[altKey] === defaults[altKey] ? '' : current[altKey],
      }))
      message.success('图片已上传，请填写图片描述并保存草稿')
    } catch { message.error('上传失败，请检查图片格式或稍后再试。') }
    finally { running.current = false; setBusy('') }
  }

  if (error) return <Alert type="error" showIcon message={error} action={<Button onClick={load}>重试</Button>} />
  if (!record) return <Spin />
  return <>
    <Typography.Paragraph type="secondary">
      编辑官网 Our Story 的英文标题、正文和图片。保存草稿不会改变访客看到的内容。
    </Typography.Paragraph>
    {canWrite && <Typography.Paragraph type="secondary">请只上传可公开使用的图片。已上传的图片有可访问链接，未发布时不会出现在访客页面。</Typography.Paragraph>}
    <Space wrap style={{ marginBottom: 16 }}>
      <Tag color={dirty || record.draft ? 'gold' : 'green'}>{dirty ? '未保存的修改' : record.draft ? '有未发布草稿' : record.published ? '已发布' : '显示原版 Our Story'}</Tag>
      <Button disabled={!guestOrigin || !!busy} onClick={() => { if (textValid()) { setPreviewReady(false); setPreviewTimedOut(false); setPreview({ nonce: crypto.randomUUID(), content }) } }}>预览页面</Button>
      {canWrite && <>
        <Button disabled={!dirty || !!busy} loading={busy === 'save'} onClick={() => save(false)}>保存草稿</Button>
        <Popconfirm title="发布已保存的草稿？" description="访客将看到此版本。其他页面不会改变。" okText="确认发布" cancelText="取消" onConfirm={() => save(true)}>
          <Button type="primary" disabled={!record.draft || dirty || !!busy} loading={busy === 'publish'}>发布 Our Story</Button>
        </Popconfirm>
      </>}
    </Space>
    <Collapse defaultActiveKey={['hero']} items={sections.map(([key, name]) => ({
      key, label: name, children: <div style={{ display: 'grid', gap: 14 }}>
        {Object.keys(defaults).filter(field => field.startsWith(key + '.')).map(full => {
          const field = full.split('.')[1]
          const value = content[full] || ''
          const isTextArea = /^(title|note|paragraph|quote|caption)/.test(field)
          const set = (value: string) => setContent(current => ({ ...current, [full]: value }))
          if (field === 'image') return <div key={full}>
            {imageUrl(value) && <img src={imageUrl(value)} alt={content[key + '.alt']} referrerPolicy="no-referrer" style={{ display: 'block', width: 240, maxWidth: '100%', aspectRatio: '3 / 2', objectFit: 'cover', borderRadius: 6, marginBottom: 8 }} />}
            {canWrite && <Space wrap>
              <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false} disabled={!!busy} beforeUpload={file => { void upload(full, file); return false }}>
                <Button loading={busy === full}>换图</Button>
              </Upload>
              {value !== defaults[full] && <Button disabled={!!busy} onClick={() => setContent(current => ({
                ...current, [full]: defaults[full], [key + '.alt']: defaults[key + '.alt'], [key + '.caption']: defaults[key + '.caption'],
              }))}>恢复原图和说明</Button>}
            </Space>}
          </div>
          const maxLength = field.startsWith('paragraph') ? 3500 : field === 'caption' ? 500 : 220
          return <label key={full}>
            <span style={{ display: 'block', marginBottom: 4 }}>{label(field)}</span>
            {isTextArea
              ? <Input.TextArea value={value} onChange={event => set(event.target.value)} maxLength={maxLength} rows={field.startsWith('paragraph') ? 4 : 2} readOnly={!canWrite || !!busy} />
              : <Input value={value} onChange={event => set(event.target.value)} maxLength={maxLength} readOnly={!canWrite || !!busy} />}
          </label>
        })}
      </div>,
    }))} />
    <Drawer open={!!preview} onClose={() => setPreview(undefined)} title="Our Story 页面预览" width="min(1200px, 100vw)" destroyOnClose>
      <Alert type={previewTimedOut && !previewReady ? 'warning' : 'info'} showIcon message={previewReady ? '仅预览，不会保存或发布。' : previewTimedOut ? '预览未能连接，请关掉预览后重试。草稿未发布。' : '等待访客网站加载预览…'} style={{ marginBottom: 12 }} />
      {preview && <iframe ref={frame} src={guestOrigin + '/our-story-preview#' + preview.nonce} title="Our Story 页面预览" sandbox="allow-scripts allow-same-origin" style={{ width: '100%', height: 'calc(100dvh - 150px)', border: '1px solid #e5e7eb', borderRadius: 8 }} />}
    </Drawer>
  </>
}
