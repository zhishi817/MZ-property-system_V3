'use client'

import s from './enquiryTopics.module.css'

const TOPICS = [
  { id: 'booking', title: 'Book a Stay', description: 'Ask about availability or get help with a booking.' },
  { id: 'property_management', title: 'Short-Term Rental Management', description: 'Get help listing, pricing and running your property.' },
  { id: 'rent_while_selling', title: 'Short-Term Rental While Selling', description: 'Keep hosting guests while your property is on the market.' },
  { id: 'staging', title: 'Property Staging & Styling', description: 'Get your property styled for guests or for sale.' },
  { id: 'other', title: 'Something Else', description: 'Ask us anything that doesn’t fit the options above.' },
] as const

export type EnquiryTopic = typeof TOPICS[number]['id']
export function needsOwnerDetails(topic: EnquiryTopic | '') {
  return topic === 'property_management' || topic === 'rent_while_selling'
}

export default function EnquiryTopics({ id, value, onChange, error }: {
  id: string
  value: EnquiryTopic | ''
  onChange: (value: EnquiryTopic) => void
  error?: string
}) {
  return (
    <fieldset className={s.group} id={id} aria-describedby={error ? `${id}-error` : undefined}>
      <legend>What can we help you with? <span aria-hidden="true">*</span></legend>
      <div className={s.choices}>
        {TOPICS.map((topic) => (
          <label key={topic.id} className={s.choice} data-selected={value === topic.id}>
            <input type="radio" name={id} value={topic.id} checked={value === topic.id} required
              aria-label={topic.title} aria-describedby={`${id}-${topic.id}-description`}
              onChange={() => onChange(topic.id)} />
            <span><strong>{topic.title}</strong><small id={`${id}-${topic.id}-description`}>{topic.description}</small></span>
          </label>
        ))}
      </div>
      {value === 'booking' ? <p className={s.note}>Have a particular property in mind? <a href="/properties">Browse our stays</a> and enquire directly from its listing.</p> : null}
      {error ? <p className={s.error} id={`${id}-error`}>{error}</p> : null}
    </fieldset>
  )
}
