import type { Metadata } from 'next'
import { SITE_CONTACT, SITE_URL } from '../../lib/siteConfig'
import { EditorialShell } from '../editorial/EditorialPage'
import style from '../editorial/editorial.module.css'

export const metadata: Metadata = {
  title: 'Accommodation Terms | MZ Property',
  description: 'Booking, stay, cancellation and house rules for MZ Property accommodation.',
  alternates: { canonical: `${SITE_URL}/terms` },
}

// Draft accommodation terms pending Miranda's confirmation. Draft status must not be rendered to guests.
export default function Page() {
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
