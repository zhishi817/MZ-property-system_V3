import type { ReactNode } from 'react'
import type { EditorialCopy } from '../../lib/serverApi'
import { DEFAULT_HOMEPAGE_CONTENT } from '../../lib/homepage'
import HomeHeader from '../home/HomeHeader'
import SiteFooter from '../home/SiteFooter'
import style from './editorial.module.css'

export function EditorialShell({ children, preview = false }: { children: ReactNode; preview?: boolean }) {
  return <div className={style.shell}>
    {!preview && <HomeHeader />}
    <main className={style.content}>{children}</main>
    {!preview && <SiteFooter content={DEFAULT_HOMEPAGE_CONTENT} footerLabel="" />}
  </div>
}

export function EditorialArticle({ value, kind, preview = false }: {
  value: EditorialCopy | null; kind: 'terms' | 'privacy' | 'blog'; preview?: boolean
}) {
  const defaultTitle = kind === 'terms' ? 'Terms & Conditions' : kind === 'privacy' ? 'Privacy Policy' : 'Blog'
  return <EditorialShell preview={preview}>
    <article id={kind === 'terms' && !preview ? 'cancellation' : undefined}>
      {kind === 'blog' && !preview && <a className="ds-text-link" href="/blog">Back to Blog</a>}
      <p className={style.eyebrow}>MZ Property · {kind === 'blog' ? 'Blog' : 'Legal'}</p>
      <h1>{value?.title || defaultTitle}</h1>
      {value?.summary && <p className={style.lead}>{value.summary}</p>}
      {!value ? <p>{kind !== 'blog' && !preview && 'Coming soon. '}Please contact our team if you need current policy information.</p> : <div className={style.body}>
        {value.body.split(/\r?\n[ \t]*\r?\n+/).map((paragraph,index) => <p key={index}>{paragraph}</p>)}
      </div>}
    </article>
  </EditorialShell>
}
