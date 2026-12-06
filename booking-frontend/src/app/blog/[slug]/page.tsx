import { cache } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { EditorialArticle } from '../../editorial/EditorialPage'
import { loadEditorialPage } from '../../../lib/serverApi'
import { SITE_URL } from '../../../lib/siteConfig'
const load = cache((slug: string) => loadEditorialPage('blog', slug))
export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const article = await load(params.slug)
  return article ? {
    title: article.title + ' | MZ Property', description: article.summary || article.body.slice(0, 150),
    alternates: { canonical: `${SITE_URL}/blog/${encodeURIComponent(params.slug)}` },
  } : { title: 'Article not found | MZ Property', robots: { index: false, follow: false } }
}
export default async function Page({ params }: { params: { slug: string } }) {
  const article = await load(params.slug)
  if (!article) notFound()
  return <EditorialArticle kind="blog" value={article} />
}
