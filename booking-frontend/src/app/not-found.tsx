import { EditorialShell } from './editorial/EditorialPage'
import style from './editorial/editorial.module.css'

export default function NotFound() {
  return (
    <EditorialShell>
      <section className={style.notFound}>
        <p className={style.eyebrow}>404 · Page not found</p>
        <h1>That page isn’t here.</h1>
        <p className={style.lead}>The link may be out of date, or the property may no longer be published.</p>
        <div className={style.notFoundActions}>
          <a className="ds-button ds-button--primary" href="/properties">Browse properties</a>
          <a className="ds-button ds-button--secondary" href="/contact">Contact us</a>
        </div>
      </section>
    </EditorialShell>
  )
}
