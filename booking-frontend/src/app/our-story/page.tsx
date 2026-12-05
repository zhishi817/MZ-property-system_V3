import type { Metadata } from 'next'
import OurStoryPage from './OurStoryPage'
import { loadPublicOurStory } from '../../lib/serverApi'

export const metadata: Metadata = {
  title: 'Our Story | MZ Property',
  description: 'From a small Southbank beginning to caring for properties across Melbourne — the story behind MZ Property.',
}

export default async function Page() {
  const story = await loadPublicOurStory().catch(() => null)
  return <OurStoryPage content={story?.content} />
}
