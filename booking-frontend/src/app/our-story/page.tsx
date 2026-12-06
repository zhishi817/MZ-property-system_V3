import type { Metadata } from 'next'
import OurStoryPage from './OurStoryPage'
import { loadPublicOurStory } from '../../lib/serverApi'
import { SITE_URL } from '../../lib/siteConfig'

export const metadata: Metadata = {
  title: 'Our Story | MZ Property',
  description: 'From a small Southbank beginning to caring for properties across Melbourne — the story behind MZ Property.',
  alternates: { canonical: `${SITE_URL}/our-story` },
}

export default async function Page() {
  const story = await loadPublicOurStory().catch(() => null)
  return <OurStoryPage content={story?.content} />
}
