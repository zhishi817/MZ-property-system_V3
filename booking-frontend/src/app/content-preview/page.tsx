import type { Metadata } from 'next'
import EditorialPreviewClient from './EditorialPreviewClient'
export const metadata: Metadata = { title: 'Website content preview', robots: { index:false, follow:false } }
export default function Page() { return <EditorialPreviewClient /> }
