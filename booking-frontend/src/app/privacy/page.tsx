import type { Metadata } from 'next'
import { SITE_URL } from '../../lib/siteConfig'
import { loadEditorialPage } from '../../lib/serverApi'
import { EditorialArticle } from '../editorial/EditorialPage'

export const metadata: Metadata = {
  title: 'Privacy Policy | MZ Property',
  description: 'How MZ Property collects, uses, stores and discloses personal information.',
  alternates: { canonical: `${SITE_URL}/privacy` },
}

export default async function Page() {
  return <EditorialArticle kind="privacy" value={await loadEditorialPage('legal', 'privacy')} />
}
