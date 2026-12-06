import type { HomepageContent } from '../../lib/homepage'
import { SITE_CONTACT } from '../../lib/siteConfig'
import s from './home.module.css'
import EditorialLinks from '../editorial/EditorialLinks'

type FooterContent = Pick<HomepageContent, 'contactEmail' | 'contactPhone' | 'contactWhatsapp' | 'contactAddress'>

export default function SiteFooter({ content: _content, footerLabel = '' }: { content: FooterContent; footerLabel?: string }) {
  return (
    <footer className={s.siteFooter}>
      <div className={s.footerGrid}>
        <a className={s.footerBrand} href="/" aria-label="MZ Property home"><img src="/homepage/brand-source.png" alt="MZ Property" /></a>
        <div><h2>Socials</h2><a href="https://www.facebook.com/mzpropertymelbourne" target="_blank" rel="noreferrer">Facebook</a><a href="https://www.youtube.com/@MZProperty" target="_blank" rel="noreferrer">YouTube</a><a href="https://www.instagram.com/mzproperty.melbourne/" target="_blank" rel="noreferrer">Instagram</a></div>
        <div><h2>Menu</h2><a href="/#home">Home</a><a href="/properties">All Properties</a><a href="/our-story">Our Story</a><a href="/owners">List your property</a><a href="/#testimonials">Reviews</a><a href="/contact">Contact us</a><EditorialLinks section="menu" /></div>
        <div><h2>Info</h2><a href={`mailto:${SITE_CONTACT.email}`}>{SITE_CONTACT.email}</a><a href={SITE_CONTACT.phoneHref}>Tel: {SITE_CONTACT.phoneDisplay}</a><a href={SITE_CONTACT.whatsappHref} target="_blank" rel="noreferrer">WhatsApp</a><address>{SITE_CONTACT.address}</address></div>
        <div><h2>Legal</h2><EditorialLinks section="legal" /></div>
      </div>
      <div className={s.footerBottom}><span>© 2026 MZ Property Pty Ltd</span>{footerLabel ? <span>{footerLabel}</span> : null}</div>
    </footer>
  )
}
