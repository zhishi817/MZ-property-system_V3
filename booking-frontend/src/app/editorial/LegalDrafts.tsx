// Unpublished draft copy for owner review. Public routes use only published CMS values.
import { SITE_CONTACT } from '../../lib/siteConfig'
import { EditorialShell } from './EditorialPage'
import style from './editorial.module.css'

// Draft policy content pending Miranda's confirmation. Internal reference only; do not import from a public route.
export function PrivacyPolicyDraft() {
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

// Draft accommodation terms pending Miranda's confirmation. Internal reference only; do not import from a public route.
export function AccommodationTermsDraft() {
  return <EditorialShell>
    <article className={style.legalArticle}>
      <p className={style.eyebrow}>MZ Property · Legal</p>
      <h1>Accommodation Terms</h1>
      <p className={style.lead}>These terms apply to accommodation booked directly with MZ Property.</p>

      <section><h2>1. Booking and payment</h2><p>An enquiry or request is not a confirmed booking. A booking is confirmed only when we provide written confirmation and any required payment has been received. Prices, fees, payment dates and accepted payment methods will be shown or confirmed before booking.</p></section>
      <section><h2>2. Check-in and check-out</h2><p>Standard check-in is from 3:00 pm and standard check-out is by 10:00 am. Access instructions will be provided before arrival after booking requirements are complete.</p></section>
      <section><h2>3. House rules</h2><p>Smoking, pets, parties and events are not permitted. Guests must respect neighbours, common areas, noise limits, building rules and all reasonable property instructions.</p></section>
      <section><h2>4. Guests and use</h2><p>Only the confirmed number of guests may stay at the property, up to its stated capacity. The property may be used only for the agreed accommodation purpose. You must tell us before arrival if guest details change.</p></section>
      <section><h2>5. Security deposit and damage</h2><p>We may require a security deposit or payment authority before check-in. The booking guest is responsible for damage, loss, excess cleaning, missing items, rule breaches and other reasonable costs caused by the guest group, excluding fair wear and tear. We will provide details of a claim where reasonably available.</p></section>
      <section id="cancellation"><h2>6. Cancellation policy</h2><p>The following cancellation terms apply to direct bookings with MZ Property:</p><ul>
        <li>Full refund if you cancel within 48 hours of booking and the cancellation is at least 14 days before check-in.</li>
        <li>If you cancel 7 or more days before check-in, amounts paid are refunded excluding service fees.</li>
        <li>If you cancel more than 3 days but fewer than 7 days before check-in, 50% of the refundable booking amount is refunded.</li>
        <li>If you cancel within 3 days of check-in, no refund is payable.</li>
      </ul><p>Refund timing may depend on the payment provider. A booking platform’s terms may apply when the booking was made through that platform.</p></section>
      <section><h2>7. Late check-out</h2><p>A late check-out up to 11:30 am may be arranged in advance for $20, subject to approval. An unapproved late check-out is charged at $40 per hour.</p></section>
      <section><h2>8. Problems during a stay</h2><p>Tell us promptly if there is a safety issue, damage or a problem that materially affects the stay, and allow a reasonable opportunity to investigate and assist. In an emergency, contact the appropriate emergency service first.</p></section>
      <section><h2>9. Liability</h2><p>To the extent permitted by law, we are not liable for indirect or consequential loss, events outside our reasonable control, or loss caused by a guest’s act, omission or rule breach. Nothing in these terms excludes rights or remedies that cannot lawfully be excluded, including under the Australian Consumer Law.</p></section>
      <section><h2>10. Governing law</h2><p>These terms are governed by the laws of Victoria, Australia. The parties submit to the courts of Victoria and courts entitled to hear appeals from them.</p></section>
      <section><h2>11. Contact us</h2><address><a href={`mailto:${SITE_CONTACT.email}`}>{SITE_CONTACT.email}</a><br />{SITE_CONTACT.address}</address></section>
    </article>
  </EditorialShell>
}
