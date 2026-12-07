import type { Metadata } from 'next'
import { SITE_URL } from '../../lib/siteConfig'
import { loadEditorialPage } from '../../lib/serverApi'
import { EditorialArticle } from '../editorial/EditorialPage'

export const metadata: Metadata = {
  title: 'Accommodation Terms | MZ Property',
  description: 'Booking, stay, cancellation and house rules for MZ Property accommodation.',
  alternates: { canonical: `${SITE_URL}/terms` },
}

export default async function Page() {
  return <EditorialArticle kind="terms" value={await loadEditorialPage('legal', 'terms')} />
}
