import { expect, it } from 'vitest'
import { defaultTaskCenterDate } from './taskCenterDate'

it('keeps Melbourne midnight on the same task day and rolls over at 18:00', () => {
  expect(defaultTaskCenterDate(new Date('2026-12-16T13:22:14.000Z')).format('YYYY-MM-DD')).toBe('2026-12-17')
  expect(defaultTaskCenterDate(new Date('2026-12-17T06:59:59.000Z')).format('YYYY-MM-DD')).toBe('2026-12-17')
  expect(defaultTaskCenterDate(new Date('2026-12-17T07:00:00.000Z')).format('YYYY-MM-DD')).toBe('2026-12-18')
})
