import dayjs from 'dayjs'

const TASK_CENTER_TIMEZONE = 'Australia/Melbourne'
const TASK_CENTER_DAY_END_HOUR = 18

function melbourneDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TASK_CENTER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const map = Object.fromEntries(parts.map((item) => [item.type, item.value]))
  return {
    year: String(map.year || ''),
    month: String(map.month || ''),
    day: String(map.day || ''),
    hour: Number(map.hour || 0),
  }
}

export function defaultTaskCenterDate(now = new Date()) {
  const parts = melbourneDateParts(now)
  const base = dayjs(`${parts.year}-${parts.month}-${parts.day}`)
  return parts.hour >= TASK_CENTER_DAY_END_HOUR ? base.add(1, 'day') : base
}
