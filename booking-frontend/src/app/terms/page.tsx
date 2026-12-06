import type { Metadata } from 'next'
import { loadEditorialPage } from '../../lib/serverApi'
import { SITE_URL } from '../../lib/siteConfig'
import { EditorialArticle } from '../editorial/EditorialPage'
export const metadata: Metadata = { title: 'Terms & Conditions | MZ Property', alternates: { canonical: `${SITE_URL}/terms` } }
export default async function Page() {
  return <EditorialArticle kind="terms" value={await loadEditorialPage('legal', 'terms')} />
}
