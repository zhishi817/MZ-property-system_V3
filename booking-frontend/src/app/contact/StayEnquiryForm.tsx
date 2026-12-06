"use client"

import { useRef, useState, type FormEvent } from 'react'
import { postJSON } from '../../lib/api'
import { melbourneBookingDate, validateBookingStay, type PublishedBookingSelection } from '../../lib/bookingEnquiry'
import home from '../home/home.module.css'
import s from './contact.module.css'

export function StayEnquiryForm({ booking }: { booking: PublishedBookingSelection }) {
  const [checkin, setCheckin] = useState(booking.checkin)
  const [checkout, setCheckout] = useState(booking.checkout)
  const [guests, setGuests] = useState(booking.guests)
  const [feedback, setFeedback] = useState('')
  const [pending, setPending] = useState(false)
  const [receipt, setReceipt] = useState('')
  const inFlight = useRef(false)
  const title = booking.title
  const today = melbourneBookingDate()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || receipt) return
    const fields = new FormData(event.currentTarget)
    const getText = (name: string) => String(fields.get(name) || '').trim()
    const name = getText('guest_name')
    const phone = getText('guest_phone')
    const email = getText('guest_email')
    const guestCount = Number(guests)
    if (!name || phone.length < 3 || !email || !Number.isInteger(guestCount) || guestCount < 1 || guestCount > booking.capacity) {
      setFeedback('Enter your name, email, phone number and guest count.')
      return
    }
    if (!validateBookingStay(checkin, checkout, melbourneBookingDate())) {
      setFeedback('Choose a valid check-in date and a later check-out date.')
      return
    }
    setFeedback('')
    inFlight.current = true
    setPending(true)
    try {
      const result = await postJSON<{ ok?: boolean; id?: string }>('/public/guest-site/inquiries', {
        property_id: booking.propertyId,
        checkin,
        checkout,
        guest_count: guestCount,
        guest_name: name,
        guest_phone: phone,
        guest_email: email,
        message: getText('message'),
      })
      if (!result?.ok || !result.id) throw new Error('unconfirmed_enquiry')
      setReceipt(result.id)
    } catch (error) {
      setFeedback(error instanceof Error && error.message === 'selected_dates_unavailable'
        ? 'These dates are no longer available. Please choose different dates.'
        : error instanceof Error && error.message === 'property_not_found'
          ? 'This property is no longer available for enquiries.'
          : 'We could not confirm that your enquiry was received. Contact our team before sending again to avoid a duplicate.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  if (receipt) return <div className={s.previewForm} role="status" data-enquiry-receipt>
    <h3>Enquiry received</h3>
    <p>We’ll contact you to confirm availability and pricing. No booking or payment has been made.</p>
    <p>Enquiry reference: {receipt}</p>
  </div>

  return <form className={s.previewForm} onSubmit={submit} aria-busy={pending} data-stay-enquiry>
    <h3>Request to book: {title}</h3>
    <p>This is an enquiry, not a booking. Our team still needs to confirm availability and pricing.</p>
    <div className={s.twoColumn}>
      <label className={s.field}><span>Check-in</span><input name="checkin" type="date" required min={today} value={checkin} disabled={pending} onChange={(event) => setCheckin(event.target.value)} /></label>
      <label className={s.field}><span>Check-out</span><input name="checkout" type="date" required value={checkout} min={checkin >= today ? checkin : today} disabled={pending} onChange={(event) => setCheckout(event.target.value)} /></label>
      <label className={s.field}><span>Guests</span><input name="guest_count" type="number" required min={1} max={booking.capacity} step={1} value={guests} disabled={pending} onChange={(event) => setGuests(event.target.value)} /></label>
      <label className={s.field}><span>Name</span><input name="guest_name" required maxLength={120} autoComplete="name" disabled={pending} /></label>
      <label className={s.field}><span>Email</span><input name="guest_email" type="email" required maxLength={180} autoComplete="email" disabled={pending} /></label>
      <label className={s.field}><span>Phone</span><input name="guest_phone" type="tel" required minLength={3} maxLength={60} autoComplete="tel" disabled={pending} /></label>
    </div>
    <label className={s.field}><span>Message <small>Optional</small></span><textarea name="message" rows={4} maxLength={2000} disabled={pending} /></label>
    <div className={s.formFooter}>
      <button className={home.button} type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send enquiry'}</button>
      <p>We use your details to respond to your enquiry. Read our <a href="/privacy">Privacy Policy</a>.</p>
    </div>
    {feedback ? <p className={s.formFailure} role="alert">{feedback}</p> : null}
  </form>
}
