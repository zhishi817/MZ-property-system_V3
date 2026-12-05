'use client'

import { Alert, App, Button, Drawer, Input, List, Popconfirm, Space, Spin, Tag, Typography } from 'antd'
import { useEffect, useId, useRef, useState } from 'react'
import { getJSON, postJSON, putJSON } from '../../../lib/api'
import { getRole, hasPerm, preloadRolePerms } from '../../../lib/auth'

const base = '/cms/guest-site/editorial'
const guestOrigin = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_BOOKING_SITE_URL || process.env.NEXT_PUBLIC_BOOKING_FRONTEND_URL || 'http://localhost:3004').origin }
  catch { return '' }
})()
type PageKind = 'terms' | 'privacy' | 'blog'
type Copy = { title: string; summary: string; body: string }
type State = { revision: number; draft: Copy | null; published: (Copy & { publishedAt: string; updatedAt: string }) | null }
type Article = { slug: string; title: string; hasDraft: boolean; isPublished: boolean }
type ArticlePage = { items: Article[]; hasMore: boolean }
const titleByKind: Record<PageKind,string> = { terms: 'Terms & Conditions', privacy: 'Privacy Policy', blog: 'Blog' }
const blank: State = { revision: 0, draft: null, published: null }
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function contentFor(record: State, kind: PageKind): Copy {
  const current = record.draft || record.published
  return { title: current?.title ?? (kind === 'blog' ? '' : titleByKind[kind]), summary: current?.summary ?? '', body: current?.body ?? '' }
}

function EditorialPreview({ value, kind, onClose }: { value: Copy; kind: PageKind; onClose: () => void }) {
  const [nonce] = useState(() => crypto.randomUUID())
  const [ready, setReady] = useState(false)
  const [timeout, setTimeoutDisplay] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (event.origin !== guestOrigin || event.source !== frame.current?.contentWindow || event.data?.nonce !== nonce) return
      if (event.data?.type === 'mz-editorial-ready') {
        frame.current?.contentWindow?.postMessage({ type: 'mz-admin-editorial-preview', nonce, value, kind }, guestOrigin)
      }
      if (event.data?.type === 'mz-editorial-rendered') setReady(true)
    }
    window.addEventListener('message', listener)
    const timer = window.setTimeout(() => setTimeoutDisplay(true), 15000)
    return () => { window.removeEventListener('message', listener); window.clearTimeout(timer) }
  }, [nonce, value, kind])
  return <Drawer open onClose={onClose} title={titleByKind[kind] + ' 预览'} width="min(1120px, 100vw)">
    <Alert type={timeout && !ready ? 'warning' : 'info'} message={ready ? '仅预览，不会保存或发布。' : timeout ? '暂时无法连接预览。你的内容没有发布。' : '正在打开访客版式…'} style={{ marginBottom: 12 }} />
    <iframe ref={frame} src={guestOrigin + '/content-preview#' + nonce} title={titleByKind[kind] + ' 访客预览'} sandbox="allow-scripts allow-same-origin"
      style={{ display: 'block', width: '100%', height: 'calc(100dvh - 155px)', border: '1px solid #e5e7eb', borderRadius: 8 }} />
  </Drawer>
}

function RecordEditor({ kind, selectedSlug, onClose, onSaved, canWrite }: {
  kind: PageKind; selectedSlug?: string; onClose?: () => void; onSaved?: (slug: string) => void; canWrite: boolean
}) {
  const { message } = App.useApp()
  const bodyId = useId()
  const newPost = kind === 'blog' && selectedSlug === ''
  const [slug, setSlug] = useState(selectedSlug || '')
  const [record, setRecord] = useState<State | null>(newPost ? blank : null)
  const [value, setValue] = useState<Copy>(() => contentFor(blank, kind))
  const [issue, setIssue] = useState('')
  const [loading, setLoading] = useState('')
  const [preview, setPreview] = useState(false)
  const pending = useRef(false)
  const path = (key: string) => base + (kind === 'blog' ? '/blog/' + encodeURIComponent(key) : '/legal/' + kind)
  const initial = record ? contentFor(record, kind) : null
  const dirty = Boolean(initial && (initial.title !== value.title || initial.body !== value.body || initial.summary !== value.summary))

  useEffect(() => {
    if (newPost) return
    let active = true
    const target = base + (kind === 'blog' ? '/blog/' + encodeURIComponent(selectedSlug || '') : '/legal/' + kind)
    getJSON<State>(target).then(data => {
      if (active) { setRecord(data); setValue(contentFor(data,kind)) }
    }).catch(() => { if (active) setIssue('读取失败，请刷新页面后重试。') })
    return () => { active = false }
  }, [newPost,kind,selectedSlug])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function validate(save: boolean) {
    if (!value.title.trim() || !value.body.trim()) { message.warning('请填写标题和正文。'); return false }
    if (save && kind === 'blog' && !slugPattern.test(slug.trim())) { message.warning('文章网址只能用小写英文字母、数字和连字符。'); return false }
    return true
  }
  async function action(actionName: 'draft' | 'publish' | 'unpublish') {
    if (!canWrite || !record || pending.current) return
    if (actionName === 'draft' && !validate(true)) return
    if (actionName === 'publish' && (!record.draft || dirty)) return
    const key = slug.trim()
    pending.current = true
    setLoading(actionName)
    try {
      const next = actionName === 'draft'
        ? await putJSON<State>(path(key) + '/draft', { revision: record.revision, content: value })
        : await postJSON<State>(path(key) + '/' + actionName, { revision: record.revision })
      setRecord(next)
      setValue(contentFor(next,kind))
      message.success(actionName === 'draft' ? '草稿已保存' : actionName === 'publish' ? '已发布' : '已下架，草稿已保留')
      if (kind === 'blog') onSaved?.(key)
    } catch (e) {
      message.error(e instanceof Error && e.message.includes('editorial_version_conflict')
        ? '内容或网址已被其他编辑占用。请复制你的修改，再刷新或换一个网址。'
        : '没有确认保存成功，请重试。')
    } finally { pending.current = false; setLoading('') }
  }

  if (issue) return <Alert type="error" message={issue} />
  if (!record) return <Spin />
  const editable = canWrite && !loading
  return <>
    <Space wrap style={{ marginBottom: 16 }}>
      {!!onClose && (dirty ? <Popconfirm title="放弃未保存的修改？" onConfirm={onClose}><Button disabled={!!loading}>返回文章列表</Button></Popconfirm>
        : <Button disabled={!!loading} onClick={onClose}>返回文章列表</Button>)}
      <Tag color={dirty || record.draft ? 'gold' : record.published ? 'green' : 'default'}>
        {dirty ? '修改未保存' : record.draft ? '有未发布草稿' : record.published ? '已发布' : '尚未发布'}
      </Tag>
    </Space>
    <div style={{ display: 'grid', gap: 14, maxWidth: 920 }}>
      {kind === 'blog' && <label><strong>文章网址</strong><Space.Compact block style={{ marginTop: 5 }}>
        <Input value="/blog/" disabled style={{ width: 75 }} />
        <Input value={slug} onChange={event => setSlug(event.target.value.toLowerCase())} maxLength={80} readOnly={!newPost || !editable || record.revision > 0} placeholder="melbourne-weekend-guide" />
      </Space.Compact>
        <Typography.Text type="secondary">第一次保存后，网址保持不变。</Typography.Text>
      </label>}
      <label><strong>英文标题</strong><Input value={value.title} onChange={event => setValue({ ...value, title: event.target.value })} readOnly={!editable} maxLength={180} style={{ marginTop: 5 }} /></label>
      <label><strong>英文摘要（可选）</strong><Input.TextArea value={value.summary} onChange={event => setValue({ ...value, summary: event.target.value })} readOnly={!editable} maxLength={320} rows={2} style={{ marginTop: 5 }} /></label>
      <div><label htmlFor={bodyId}><strong>英文正文</strong></label><Input.TextArea id={bodyId} value={value.body} onChange={event => setValue({ ...value, body: event.target.value })} readOnly={!editable} maxLength={40000} showCount rows={kind === 'blog' ? 12 : 16} style={{ marginTop: 5 }} /></div>
      <Typography.Text type="secondary">用空行分段；按纯文本显示，不需要填写 HTML。</Typography.Text>
    </div>
    <Space wrap style={{ marginTop: 20 }}>
      <Button disabled={!guestOrigin || !!loading} onClick={() => { if (validate(false)) setPreview(true) }}>预览页面</Button>
      {canWrite && <>
        <Button disabled={!dirty || !editable} loading={loading === 'draft'} onClick={() => action('draft')}>保存草稿</Button>
        <Popconfirm title="发布已保存的草稿？" description="访客将看到新版本，其他页面不会受影响。" okText="确认发布" cancelText="取消" onConfirm={() => action('publish')}>
          <Button type="primary" disabled={!record.draft || dirty || !editable} loading={loading === 'publish'}>发布</Button>
        </Popconfirm>
        {kind === 'blog' && record.published && <Popconfirm title="下架这篇文章？" description="访客将看不到文章，编辑内容仍会保留。" okText="确认下架" cancelText="取消" onConfirm={() => action('unpublish')}>
          <Button danger disabled={dirty || !editable} loading={loading === 'unpublish'}>下架文章</Button>
        </Popconfirm>}
      </>}
    </Space>
    {preview && <EditorialPreview value={value} kind={kind} onClose={() => setPreview(false)} />}
  </>
}

export default function EditorialEditor({ kind }: { kind: PageKind }) {
  const [canWrite,setCanWrite] = useState(false)
  const [selectedSlug,setSlug] = useState<string | undefined>()
  const [page,setPage] = useState(1)
  const [reload,setReload] = useState(0)
  const [list,setList] = useState<ArticlePage>()
  const [listError,setListError] = useState(false)
  useEffect(() => {
    let active = true
    setCanWrite(getRole() === 'admin')
    void preloadRolePerms().then(() => { if (active) setCanWrite(hasPerm('guest_site_settings.write')) }).catch(() => {})
    return () => { active = false }
  },[])
  useEffect(() => {
    if (kind !== 'blog' || selectedSlug !== undefined) return
    let active = true
    setList(undefined)
    setListError(false)
    getJSON<ArticlePage>(base + '/blog?page=' + page).then(result => { if (active) setList(result) })
      .catch(() => { if (active) setListError(true) })
    return () => { active = false }
  },[kind,selectedSlug,page,reload])
  if (kind !== 'blog') return <>
    <Typography.Paragraph type="secondary">编辑官网 {titleByKind[kind]}。发布前仍显示原版本；如果从未发布，则显示 Coming soon。</Typography.Paragraph>
    <RecordEditor kind={kind} canWrite={canWrite} />
  </>
  return <>
    <Typography.Paragraph type="secondary">每篇文章有独立网址，单独保存草稿、预览和发布。</Typography.Paragraph>
    {selectedSlug !== undefined
      ? <RecordEditor key={selectedSlug} kind="blog" selectedSlug={selectedSlug} canWrite={canWrite}
          onClose={() => setSlug(undefined)} onSaved={slug => setSlug(slug)} />
      : <>
        {canWrite && <Button type="primary" onClick={() => setSlug('')} style={{ marginBottom: 12 }}>新建文章</Button>}
        {listError
          ? <Alert type="error" message="无法读取文章列表" action={<Button onClick={() => setReload(reload + 1)}>重试</Button>} />
          : <List loading={!list} dataSource={list?.items || []} locale={{ emptyText:'还没有文章' }} renderItem={article => (
            <List.Item key={article.slug} actions={[<Button key="edit" type="link" onClick={() => setSlug(article.slug)}>{canWrite ? '编辑' : '查看'}</Button>]}>
              <List.Item.Meta title={<Space wrap>{article.title}<Tag color={article.isPublished ? 'green' : 'default'}>{article.isPublished ? '已发布' : '未发布'}</Tag>{article.hasDraft && <Tag color="gold">有草稿</Tag>}</Space>}
                description={'/blog/' + article.slug} />
            </List.Item>
          )} />}
        <Space style={{ marginTop: 12 }}>
          {page > 1 && <Button onClick={() => setPage(page - 1)}>上一页</Button>}
          {list?.hasMore && <Button onClick={() => setPage(page + 1)}>下一页</Button>}
        </Space>
      </>}
  </>
}
