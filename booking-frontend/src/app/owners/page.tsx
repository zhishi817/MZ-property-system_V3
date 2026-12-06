import type { Metadata } from 'next'
import { DEFAULT_HOMEPAGE_CONTENT } from '../../lib/homepage'
import { SITE_URL } from '../../lib/siteConfig'
import ContactForm from '../home/ContactForm'
import HomeHeader from '../home/HomeHeader'
import SiteFooter from '../home/SiteFooter'
import home from '../home/home.module.css'
import s from './owners.module.css'

export const metadata: Metadata = {
  title: 'Property Management for Owners | MZ Property',
  description: 'Explore MZ Property management, cleaning, pricing, guest communication, maintenance coordination and reporting for Melbourne owners.',
  alternates: { canonical: `${SITE_URL}/owners` },
  openGraph: {
    title: 'Property Management for Owners | MZ Property',
    description: 'Thoughtful short-stay property management for owners across Melbourne.',
    url: `${SITE_URL}/owners`,
    siteName: 'MZ Property',
    locale: 'en_AU',
    type: 'website',
    images: [{ url: '/homepage/brand-source.png', alt: 'MZ Property' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Property Management for Owners | MZ Property',
    description: 'Thoughtful short-stay property management for owners across Melbourne.',
    images: ['/homepage/brand-source.png'],
  },
}

const services = [
  ['Full management', 'A coordinated service covering the day-to-day work of running a furnished short-stay property.'],
  ['Cleaning and quality inspections', 'Cleaning, linen preparation and a separate inspection process help prepare the home for each arrival.'],
  ['Pricing', 'We review pricing and stay settings while keeping final decisions clear for owners.'],
  ['Guest communication', 'Our team supports guest questions and stay communication from enquiry through departure.'],
  ['Maintenance coordination', 'We coordinate routine property care and help organise repairs when attention is needed.'],
  ['Financial reporting', 'Owners receive practical reporting to help them understand property activity and performance.'],
] as const

const steps = [
  ['Tell us about your property', 'Share the location, property type, current use and what you want help with.'],
  ['Discuss the management approach', 'We will talk through suitability, priorities, responsibilities and the service scope.'],
  ['Prepare the property', 'Where appropriate, we coordinate listing preparation, presentation and the operational details needed before welcoming guests.'],
  ['Manage, care and report', 'Our team handles the agreed ongoing work and keeps you informed through practical communication and reporting.'],
] as const

const serviceAreas = ['Melbourne CBD', 'Southbank', 'Docklands', 'South Melbourne', 'St Kilda'] as const

export default function OwnersPage() {
  return (
    <div className={`${home.page} ${s.page}`}>
      <a className={home.skipLink} href="#owners-content">Skip to owner services</a>
      <HomeHeader />
      <main id="owners-content">
        <section className={s.hero} aria-labelledby="owners-title">
          <div>
            <p className={s.eyebrow}>For owners · Melbourne</p>
            <h1 id="owners-title">List your property with a team that cares for the details</h1>
            <p className={s.heroIntro}>From guest communication and pricing to cleaning, inspections and maintenance coordination, we help owners manage furnished Melbourne stays with a clear, practical approach.</p>
            <div className={s.heroActions}><a className="ds-button ds-button--primary" href="#owner-enquiry">Discuss your property</a><a className="ds-button ds-button--secondary" href="/our-story">Read our story</a></div>
          </div>
          <aside className={s.heroRecord} aria-label="MZ Property experience">
            <div><strong>Since 2018</strong><span>Melbourne property care</span></div>
            <div><strong>120+ homes</strong><span>managed across Melbourne</span></div>
          </aside>
        </section>

        <section className={s.intro} aria-labelledby="owner-story-title">
          <p className={s.eyebrow}>Our approach</p>
          <h2 id="owner-story-title">Property care shaped by owners and guests</h2>
          <p>{DEFAULT_HOMEPAGE_CONTENT.storyIntro}</p>
          <p>Our story began with a small Southbank apartment. The same practical attention to preparation, communication and property condition continues to guide how we work with owners today.</p>
        </section>

        <section className={s.services} aria-labelledby="owner-services-title">
          <div className={s.sectionHeading}><p className={s.eyebrow}>Management services</p><h2 id="owner-services-title">Support across the hosting journey</h2></div>
          <div className={s.serviceGrid}>{services.map(([title, body]) => <article key={title}><h3>{title}</h3><p>{body}</p></article>)}</div>
        </section>

        <section className={s.process} aria-labelledby="owner-process-title">
          <div className={s.sectionHeading}><p className={s.eyebrow}>How it works</p><h2 id="owner-process-title">A clear path from first conversation to ongoing care</h2></div>
          <ol>{steps.map(([title, body], index) => <li key={title}><span>{String(index + 1).padStart(2, '0')}</span><div><h3>{title}</h3><p>{body}</p></div></li>)}</ol>
        </section>

        <section className={s.areas} aria-labelledby="owner-areas-title">
          <div><p className={s.eyebrow}>Service areas</p><h2 id="owner-areas-title">Melbourne-focused, locally supported</h2><p>Our work is centred on Melbourne and its inner-city areas. If your property is elsewhere in Melbourne, ask our team whether we can support it.</p></div>
          <ul>{serviceAreas.map((area) => <li key={area}>{area}</li>)}</ul>
        </section>

        <section className={s.enquiry} id="owner-enquiry" aria-labelledby="owner-enquiry-title">
          <div className={s.enquiryIntro}><p className={s.eyebrow}>Owner enquiry</p><h2 id="owner-enquiry-title">Tell us about your property</h2><p>Share a little about the property and what you would like help with. Short-Term Rental Management is already selected below.</p></div>
          <div className={s.formShell}><ContactForm initialTopic="property_management" /></div>
        </section>
      </main>
      <SiteFooter content={DEFAULT_HOMEPAGE_CONTENT} />
    </div>
  )
}
