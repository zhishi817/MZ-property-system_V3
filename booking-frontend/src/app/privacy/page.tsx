import type { Metadata } from 'next'
import { SITE_CONTACT, SITE_URL } from '../../lib/siteConfig'
import { EditorialShell } from '../editorial/EditorialPage'
import style from '../editorial/editorial.module.css'

export const metadata: Metadata = {
  title: 'Privacy Policy | MZ Property',
  description: 'How MZ Property collects, uses, stores and discloses personal information.',
  alternates: { canonical: `${SITE_URL}/privacy` },
}

// Draft policy content pending Miranda's confirmation. Draft status must not be rendered to guests.
export default function Page() {
  return <EditorialShell>
    <article className={style.legalArticle}>
      <p className={style.eyebrow}>MZ Property · Legal</p>
      <h1>Privacy Policy</h1>
      <p className={style.lead}>This policy explains how MZ Property handles personal information under the Privacy Act 1988 (Cth) and the Australian Privacy Principles where they apply.</p>

      <section><h2>1. Who we are</h2><p>MZ Property provides accommodation and property-management services in Melbourne. In this policy, “we”, “us” and “our” mean MZ Property Pty Ltd.</p></section>
      <section><h2>2. Information we collect</h2><p>We may collect your name, email address, phone number, requested stay dates, guest numbers, property or stay details, and the information you include in an enquiry. We may also collect basic technical information through cookies or analytics, such as browser, device and page-use data.</p></section>
      <section><h2>3. Why we collect it</h2><p>We use personal information to respond to enquiries, confirm availability and pricing, arrange and manage stays, provide property-management services, process authorised payments, keep business records, improve our website and comply with legal obligations.</p></section>
      <section><h2>4. When we disclose it</h2><p>We may disclose information to service providers that help us operate, including booking platforms, payment providers, website hosting, technology, analytics and professional advisers. We disclose only what is reasonably needed for the service or as required by law. We do not sell personal information.</p></section>
      <section><h2>5. Overseas disclosure</h2><p>Some booking, payment, hosting or technology providers may store or process information outside Australia. Where the Australian Privacy Principles apply, we take reasonable steps to ensure overseas recipients handle personal information consistently with those principles, subject to any lawful exception.</p></section>
      <section><h2>6. Storage and security</h2><p>We use reasonable administrative, technical and physical safeguards to protect personal information from misuse, interference, loss and unauthorised access, modification or disclosure. We keep information only for as long as reasonably needed for our services, records and legal obligations.</p></section>
      <section><h2>7. Access and correction</h2><p>You may ask to access or correct personal information we hold about you. Contact us using the details below. We may need to verify your identity and, if access cannot be provided, we will explain why where required by law.</p></section>
      <section><h2>8. Marketing choices</h2><p>If we send direct marketing, you can opt out at any time by using the unsubscribe option or contacting us. We will still send service messages needed for an active enquiry or stay.</p></section>
      <section><h2>9. Cookies and analytics</h2><p>Our website may use cookies and analytics to operate, understand use and improve performance. You can limit cookies through your browser settings, although some website functions may be affected.</p></section>
      <section><h2>10. Questions and complaints</h2><p>Contact us first if you have a privacy question or complaint. We will consider it and respond within a reasonable time. If you are not satisfied, you may contact the <a href="https://www.oaic.gov.au/privacy/privacy-complaints" target="_blank" rel="noreferrer">Office of the Australian Information Commissioner (OAIC)</a>.</p></section>
      <section><h2>11. Contact us</h2><address><a href={`mailto:${SITE_CONTACT.email}`}>{SITE_CONTACT.email}</a><br />{SITE_CONTACT.address}</address></section>
    </article>
  </EditorialShell>
}
