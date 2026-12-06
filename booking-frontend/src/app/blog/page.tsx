import type { Metadata } from 'next'
import { loadBlogPage } from '../../lib/serverApi'
import { SITE_URL } from '../../lib/siteConfig'
import { EditorialShell } from '../editorial/EditorialPage'
import style from '../editorial/editorial.module.css'
export const metadata: Metadata = { title: 'Blog | MZ Property', description: 'Articles from the MZ Property team in Melbourne.', alternates: { canonical: `${SITE_URL}/blog` } }
export default async function Page({ searchParams }: { searchParams: { page?: string } }) {
  const raw = Number(searchParams.page ?? 1)
  const page = Number.isInteger(raw) && raw >= 1 && raw <= 10000 ? raw : 1
  const { items, hasMore } = await loadBlogPage(page)
  return <EditorialShell>
    <p className={style.eyebrow}>MZ Property</p>
    <h1>Blog</h1>
    {!items.length && <p>{page === 1 ? 'No articles have been published yet.' : 'No articles on this page.'}</p>}
    {items.map(item => <article key={item.slug} className={style.item}>
      <h2><a className={style.articleLink} href={'/blog/' + item.slug}>{item.title}</a></h2>
      {item.summary && <p>{item.summary}</p>}
    </article>)}
    <nav className={style.links} aria-label="Blog pages">
      {page > 1 && <a className="ds-text-link" href={page === 2 ? '/blog' : '/blog?page=' + (page - 1)}>Previous page</a>}
      {hasMore && <a className="ds-text-link" href={'/blog?page=' + (page + 1)}>Next page</a>}
    </nav>
  </EditorialShell>
}
