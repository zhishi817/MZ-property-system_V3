import { createHmac, timingSafeEqual } from 'node:crypto'

/** Scope for self-recording field work; never grant assignment, approval or finance privileges. */
export const FIELD_WORK_ROLES = new Set(['cleaner', 'cleaning_inspector', 'cleaner_inspector', 'maintenance_staff'])
export type FieldWorkSelfReporter = {id:string; name:string; sourceTaskId:string; sourceKind:'cleaning'|'internal_work'; feedbackSource?:'cleaning_feedback'|'inspection_feedback'}

export async function loadFieldWorkSelfReporter(client:any, user:any, propertyId:string, sourceTaskId:string):Promise<FieldWorkSelfReporter|null> {
  const id = String(user?.sub || '').trim()
  const property = String(propertyId || '').trim()
  const source = String(sourceTaskId || '').trim()
  if (!client || !id || !property || !source || property.length > 160 || source.length > 240) return null
  const row = (await client.query(`SELECT u.id::text, u.role, u.username, u.display_name,
    ARRAY(SELECT ur.role_name FROM user_roles ur WHERE ur.user_id::text=u.id::text) AS roles
    FROM users u WHERE u.id::text=$1 AND EXISTS (
      SELECT 1 FROM properties p WHERE p.id::text=$2 AND p.archived IS DISTINCT FROM TRUE
    )`, [id,property])).rows?.[0]
  if (!row) return null
  const roles = [row.role,...(Array.isArray(row.roles) ? row.roles : [])].map((role:any) => String(role||'').trim().toLowerCase())
  if (roles.includes('customer_service') || !roles.some(role => FIELD_WORK_ROLES.has(role))) return null
  const name = row.display_name || row.username || id
  if (!source.startsWith('work_task:')) {
    const freshUser = {...user,sub:id,role:row.role,roles}
    const access = await require('../modules/mzapp').propertyFeedbackSourceTaskAccess(freshUser,property,source,client)
    // The grant is task-scoped; a global manager/viewer shortcut is not an on-site assignment.
    if (!access.exists || !access.canCreate || !['cleaning_feedback','inspection_feedback'].includes(access.feedbackSource)) return null
    return {id,name,sourceTaskId:source,sourceKind:'cleaning',feedbackSource:access.feedbackSource}
  }
  const projectedId = source.slice('work_task:'.length)
  if (!projectedId) return null
  const result = await client.query(`SELECT 1
    FROM work_tasks w
    WHERE w.id::text=$1 AND w.property_id::text=$2 AND w.assignee_id::text=$3
      AND w.status IN ('pending','pending_assignment','todo','assigned','in_progress','open')
      AND (
        (w.source_type='property_maintenance' AND EXISTS (
          SELECT 1 FROM property_maintenance m WHERE m.id::text=w.source_id::text
            AND m.property_id::text=$2 AND m.assignee_id::text=$3
            AND m.deleted_at IS NULL AND m.status IN ('assigned','in_progress','open','todo')
        )) OR
        (w.source_type='property_deep_cleaning' AND EXISTS (
          SELECT 1 FROM property_deep_cleaning d WHERE d.id::text=w.source_id::text
            AND d.property_id::text=$2 AND d.assignee_id::text=$3
            AND d.deleted_at IS NULL AND d.status IN ('assigned','in_progress','open','todo')
            AND COALESCE(d.review_status,'')<>'approved'
        ))
      ) LIMIT 1`, [projectedId,property,id])
  return result.rows?.length ? {id,name,sourceTaskId:source,sourceKind:'internal_work'} : null
}


// Only the guarded uploader returns these capabilities after successful immutable storage.
// Bind the media to the worker, exact property/source, and client media identity.
export function fieldSelfWorkPhotoKey(actorId:string, propertyId:string, sourceTaskId:string, mediaId:string) {
  const secret = process.env.JWT_SECRET
  if (!secret || !/^[a-zA-Z0-9_-]{8,160}$/.test(mediaId)) return null
  const scope = createHmac('sha256',secret).update(JSON.stringify(['field-self-work:v1',actorId,propertyId,sourceTaskId,mediaId])).digest('hex')
  return `cleaning/field-self-work/${mediaId}/${scope}.jpg`
}

export function isFieldSelfWorkPhoto(key:unknown, actorId:string, propertyId:string, sourceTaskId:string) {
  if (typeof key !== 'string') return false
  const match = /^cleaning\/field-self-work\/([a-zA-Z0-9_-]{8,160})\/[a-f0-9]{64}\.jpg$/.exec(key)
  const expected = match ? fieldSelfWorkPhotoKey(actorId,propertyId,sourceTaskId,match[1]) : null
  return !!expected && key.length === expected.length && timingSafeEqual(Buffer.from(key),Buffer.from(expected))
}
