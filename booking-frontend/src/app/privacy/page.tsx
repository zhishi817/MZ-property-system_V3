import type { Metadata } from 'next'
import { loadEditorialPage } from '../../lib/serverApi'
import { EditorialArticle } from '../editorial/EditorialPage'
export const metadata: Metadata = { title: 'Privacy Policy | MZ Property' }
export default async function Page() {
  return <EditorialArticle kind="privacy" value={await loadEditorialPage('legal', 'privacy')} />
}
