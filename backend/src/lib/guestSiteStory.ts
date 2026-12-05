import { z } from 'zod'
import defaults from './story-defaults.json'

const fields: Record<string, z.ZodTypeAny> = {}
for (const [key, original] of Object.entries(defaults)) {
  if (key.endsWith('.image')) {
    fields[key] = z.string().trim().max(2000).refine(value => {
      if (value === original || /^\/uploads\/guest-site\/story\/[a-f0-9-]+\.webp$/.test(value)) return true
      try {
        const url = new URL(value)
        return url.protocol === 'https:' && !url.username && !url.password
      } catch { return false }
    })
  } else {
    fields[key] = z.string().trim().min(key.endsWith('.caption') ? 0 : 1).max(
      key.includes('paragraph') ? 3500 : key.endsWith('.caption') ? 500 : 220,
    )
  }
}
export const storyContentSchema = z.object(fields).strict() as unknown as z.ZodType<Record<keyof typeof defaults, string>>
const revision = z.number().int().min(0).max(2147483646)
export const storyDraftSchema = z.object({ revision, content: storyContentSchema }).strict()
export const storyPublishSchema = z.object({ revision }).strict()
export const storyRecordSchema = z.object({
  revision,
  draft: storyContentSchema.nullable(),
  published: storyContentSchema.nullable(),
})
export type StoryRecord = z.infer<typeof storyRecordSchema>
export const defaultStoryContent = defaults
export const emptyStory: StoryRecord = { revision: 0, draft: null, published: null }
