'use client'

import { useEffect, useState } from 'react'
import OurStoryPage from '../our-story/OurStoryPage'
import { normalizeStory, type StoryContent } from '../our-story/storyContent'

export default function StoryPreview() {
  const [content, setContent] = useState<StoryContent | null>(null)
  useEffect(() => {
    let origin: string
    try { origin = new URL(process.env.NEXT_PUBLIC_ADMIN_FRONTEND_URL || 'http://localhost:3006').origin } catch { return }
    const nonce = window.location.hash.slice(1)
    if (window.parent === window || !/^[a-f0-9-]{36}$/.test(nonce)) return
    function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== window.parent
        || event.data?.type !== 'mz-admin-story-preview' || event.data?.nonce !== nonce) return
      setContent(normalizeStory(event.data.content))
      window.parent.postMessage({ type: 'mz-story-preview-rendered', nonce }, origin)
    }
    window.addEventListener('message', receive)
    window.parent.postMessage({ type: 'mz-story-preview-ready', nonce }, origin)
    return () => window.removeEventListener('message', receive)
  }, [])
  if (!content) return <main className="ds-preview-state">Open the Our Story preview from the signed-in admin editor.</main>
  return <div onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest('a')) event.preventDefault()
  }}><OurStoryPage content={content} /></div>
}
