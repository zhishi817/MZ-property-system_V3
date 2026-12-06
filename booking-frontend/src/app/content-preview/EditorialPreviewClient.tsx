'use client'
import { useEffect, useState } from 'react'
import { EditorialArticle } from '../editorial/EditorialPage'
import type { EditorialCopy } from '../../lib/serverApi'
type Preview = { kind: 'terms' | 'privacy' | 'blog'; value: EditorialCopy }
export default function EditorialPreviewClient() {
  const [content,setContent] = useState<Preview>()
  useEffect(() => {
    let origin: string
    try { origin = new URL(process.env.NEXT_PUBLIC_ADMIN_FRONTEND_URL || 'http://localhost:3006').origin } catch { return }
    const nonce = window.location.hash.slice(1)
    if (window.parent === window || !/^[a-f0-9-]{36}$/.test(nonce)) return
    function listener(event: MessageEvent) {
      if (event.origin !== origin || event.source !== window.parent
        || event.data?.type !== 'mz-admin-editorial-preview' || event.data?.nonce !== nonce) return
      const {kind,value} = event.data
      if (!['terms','privacy','blog'].includes(kind) || typeof value?.title !== 'string' || value.title.length > 180
        || typeof value?.summary !== 'string' || value.summary.length > 320 || typeof value?.body !== 'string' || value.body.length > 40000) return
      setContent({ kind, value:{ title:value.title,summary:value.summary,body:value.body } })
      window.parent.postMessage({ type:'mz-editorial-rendered',nonce },origin)
    }
    window.addEventListener('message',listener)
    window.parent.postMessage({ type:'mz-editorial-ready',nonce },origin)
    return () => window.removeEventListener('message',listener)
  },[])
  return content ? <EditorialArticle value={content.value} kind={content.kind} preview />
    : <main className="ds-preview-state">Open this preview from the signed-in admin editor.</main>
}
