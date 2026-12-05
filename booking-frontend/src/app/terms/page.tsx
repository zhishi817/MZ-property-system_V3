import type { Metadata } from 'next'
import { loadEditorialPage } from '../../lib/serverApi'
import { EditorialArticle } from '../editorial/EditorialPage'
export const metadata: Metadata = { title: 'Terms & Conditions | MZ Property' }
export default async function Page() {
  return <EditorialArticle kind="terms" value={await loadEditorialPage('legal', 'terms')} />
}
