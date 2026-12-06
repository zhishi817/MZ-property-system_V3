import assert from 'node:assert/strict'
import test from 'node:test'
import { publicPropertyFaq } from '../src/lib/publicPropertyFaq.ts'

const row = (question, answer = 'A helpful detail.') => ({ question, answer })

test('property stay policies always own early check-in, late check-out and luggage', () => {
  const items = publicPropertyFaq([
    row('Can I check in early or check out late?'), row('Late check‑out?'),
    row('Can I drop off my luggage before check-in?'), row('Luggage storage'),
    row('How do I confirm my booking?'), row('how do i confirm my booking!', 'Duplicate'),
  ])
  assert.deepEqual(items, [row('How do I confirm my booking?')])
})

test('streaming answer cannot guarantee equipment on every property', () => {
  const [item] = publicPropertyFaq([row('Can I watch the Netflix?', 'Yes, every apartment has Netflix.')])
  assert.equal(item.question, 'Can I watch Netflix?')
  assert.match(item.answer, /If the TV supports Netflix/)
  assert.doesNotMatch(item.answer, /every apartment/i)
  assert.match(item.answer, /your own account/)
})

test('known Dev Chinese FAQs are translated, unknown or empty entries are not invented', () => {
  const items = publicPropertyFaq([null, row(''), row('未知的问题', '未知的回答'),
    row('如何确认预订？', '先提交询单，我们的团队会根据日期与人数确认可订性并联系你。'),
    row('支持长租吗？', '支持。请在询单里告诉我们你的入住日期、退房日期和人数。')])
  assert.equal(items.length, 2)
  assert.match(items[0].question, /confirm a booking/)
  assert.match(items[1].question, /longer stay/)
})
