'use client'
import { useEffect, useState } from 'react'
import type { EditorialAvailability } from '../../lib/serverApi'

let pending: Promise<EditorialAvailability> | undefined
function check() {
  if (!pending) pending = fetch('/api/editorial-availability', { cache:'no-store' }).then(response => {
    if (!response.ok) throw new Error('Unavailable')
    return response.json()
  }).finally(() => { pending = undefined })
  return pending
}
export default function EditorialLinks({ section }: { section: 'legal' | 'menu' }) {
  const [status,setStatus] = useState<EditorialAvailability>()
  useEffect(() => {
    let active = true
    check().then(result => { if (active) setStatus(result) }).catch(() => {})
    return () => { active = false }
  },[])
  if (section === 'menu') return status?.blog ? <a href="/blog">Blog</a> : null
  return <>
    {status?.terms ? <a href="/terms">Terms &amp; Conditions</a> : <span>Terms &amp; Conditions — coming soon</span>}
    {status?.privacy ? <a href="/privacy">Privacy Policy</a> : <span>Privacy Policy — coming soon</span>}
  </>
}
