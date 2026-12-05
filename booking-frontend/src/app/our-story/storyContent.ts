import defaults from './story-defaults.json'

export type StoryContent = Partial<typeof defaults>

export function normalizeStory(input: unknown): typeof defaults {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const result = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const value = raw[key]
    if (typeof value !== 'string' || value.length > 3500) continue
    if (key.endsWith('.image')) {
      if (value === defaults[key] || /^\/uploads\/guest-site\/story\/[a-f0-9-]+\.webp$/.test(value)) {
        result[key] = value
      } else {
        try {
          const url = new URL(value)
          if (url.protocol === 'https:' && !url.username && !url.password) result[key] = value
        } catch {}
      }
    } else if (value.trim() || key.endsWith('.caption')) {
      result[key] = value
    }
  }
  return result
}
