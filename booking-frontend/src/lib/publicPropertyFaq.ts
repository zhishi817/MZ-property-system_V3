type PublicQuestion = { question: string; answer: string }

const legacyFaqEnglish: Record<string, PublicQuestion> = {
  '如何确认预订？\n先提交询单，我们的团队会根据日期与人数确认可订性并联系你。': {
    question: 'How do I confirm a booking?',
    answer: 'Submit an enquiry and our team will check availability for your dates and guest count, then get in touch.',
  },
  '支持长租吗？\n支持。请在询单里告诉我们你的入住日期、退房日期和人数。': {
    question: 'Can I enquire about a longer stay?',
    answer: 'Yes. Please include your check-in date, check-out date and guest count in your enquiry.',
  },
}

const managedServiceQuestion = /\b(?:early|earlier)\b.*\bcheck\s*in\b|\bcheck\s*in\b.*\b(?:early|earlier)\b|\b(?:late|later)\b.*\bcheck\s*out\b|\bcheck\s*out\b.*\b(?:late|later)\b|\b(?:luggage|baggage|bags?)\b.*\b(?:drop|leave|store|storage|arrival|check\s*in)\b|\b(?:drop|leave|store|storage)\b.*\b(?:luggage|baggage|bags?)\b/

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function keyFor(question: string): string {
  return question.toLowerCase().replace(/[‐‑‒–—-]/g, ' ').replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim()
}

// Company FAQs never grant a property-specific exception or guarantee a streaming-enabled TV.
export function publicPropertyFaq(value: unknown): PublicQuestion[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: PublicQuestion[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const question = clean(raw.question)
    const answer = clean(raw.answer)
    if (!question || !answer) continue
    const item = legacyFaqEnglish[`${question}\n${answer}`] || { question, answer }
    if (/[\u3400-\u9fff]/u.test(item.question + item.answer)) continue
    const key = keyFor(item.question)
    if (!key || seen.has(key) || managedServiceQuestion.test(key)) continue
    seen.add(key)
    const streaming = /\b(?:netflix|streaming)\b/.test(key)
    result.push({
      question: key === 'can i watch the netflix' ? 'Can I watch Netflix?' : item.question,
      answer: streaming
        ? 'Streaming availability varies by apartment. If the TV supports Netflix, sign in with your own account. Ask our team to confirm before booking.'
        : item.answer,
    })
  }
  return result
}
