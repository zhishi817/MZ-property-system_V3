import type { Metadata } from 'next'
import { loadEditorialPage } from '../../lib/serverApi'
import { SITE_URL } from '../../lib/siteConfig'
import { EditorialArticle } from '../editorial/EditorialPage'
export const metadata: Metadata = { title: 'Privacy Policy | MZ Property', alternates: { canonical: `${SITE_URL}/privacy` } }
export default async function Page() {
  return <EditorialArticle kind="privacy" value={await loadEditorialPage('legal', 'privacy')} />
}
