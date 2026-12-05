import type { Metadata } from 'next'
import StoryPreview from './StoryPreview'

export const metadata: Metadata = { title: 'Our Story preview', robots: { index: false, follow: false } }
export default function Page() { return <StoryPreview /> }
