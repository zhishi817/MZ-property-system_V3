import { buildWorkTaskVisibilityHints, emitWorkTaskEvent } from '../services/workTaskEvents'

export class DeepCleaningWorkflowError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
const WorkflowError = DeepCleaningWorkflowError

/** Existing completion transition; caller owns the exact authorized locked source and transaction. */
export async function completeDeepCleaningRecord(client: any, id: string, row: any, body: any) {
  // Optional task-executor before evidence is committed with completion, never
  // replacing the original report or mixing its phase with after evidence.
  if (body.before_photo_urls !== undefined) {
    if (!Array.isArray(body.before_photo_urls) || body.before_photo_urls.some((x:any) => typeof x !== 'string' || !x.trim() || /^(blob:|file:|data:)/i.test(x.trim()))) throw new WorkflowError(400,'deep_cleaning_before_photo_invalid')
    const beforeType=(await client.query(`SELECT data_type,udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='property_deep_cleaning' AND column_name='photo_urls'`)).rows[0]
    const beforeCast=beforeType?.udt_name==='_text' ? 'text[]' : beforeType?.data_type==='jsonb' ? 'jsonb' : null
    if (!beforeCast) throw new WorkflowError(503,'deep_cleaning_media_schema_not_ready')
    let existingBefore=row.photo_urls
    if (existingBefore == null || (typeof existingBefore === 'string' && !existingBefore.trim())) existingBefore=[]
    else if (typeof existingBefore==='string') {
      try { existingBefore=JSON.parse(existingBefore) } catch { throw new WorkflowError(409,'deep_cleaning_before_photo_source_invalid') }
    }
    if (!Array.isArray(existingBefore) || existingBefore.some((x:any)=>typeof x!=='string' || !x.trim() || /^(blob:|file:|data:)/i.test(x.trim()))) throw new WorkflowError(409,'deep_cleaning_before_photo_source_invalid')
    // Preserve every valid stored reference byte-for-byte; never repair old
    // malformed evidence by dropping it during an unrelated completion.
    const beforePhotos=Array.from(new Set([...existingBefore,...body.before_photo_urls.map((x:string)=>x.trim())]))
    row=(await client.query(`UPDATE property_deep_cleaning SET photo_urls=$2::${beforeCast} WHERE id=$1 RETURNING *`,[id,beforeCast==='jsonb' ? JSON.stringify(beforePhotos) : beforePhotos])).rows[0]
  }
  if (!Array.isArray(body.completion_photo_urls) || !body.completion_photo_urls.length || body.completion_photo_urls.some((x:any) => typeof x !== 'string' || !x.trim() || /^(blob:|file:|data:)/i.test(x))) throw new WorkflowError(400,'deep_cleaning_completion_photo_required')
  if (body.completion_note != null && (typeof body.completion_note !== 'string')) throw new WorkflowError(400,'deep_cleaning_note_invalid')
  const start = body.started_at === undefined ? (row.started_at instanceof Date ? row.started_at.toISOString() : row.started_at) : body.started_at
  const end = body.ended_at === undefined ? (row.ended_at instanceof Date ? row.ended_at.toISOString() : row.ended_at) : body.ended_at
  for (const value of [start,end]) if (value != null && (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))) throw new WorkflowError(400,'deep_cleaning_time_invalid')
  if (start && end && Date.parse(end) < Date.parse(start)) throw new WorkflowError(400,'deep_cleaning_time_invalid')
  const duration = start && end ? Math.trunc((Date.parse(end)-Date.parse(start))/60000) : row.duration_minutes ?? null
  const mediaType = await client.query(`SELECT data_type,udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='property_deep_cleaning' AND column_name='repair_photo_urls'`)
  const col = mediaType.rows[0]
  const cast = col?.udt_name === '_text' ? 'text[]' : col?.data_type === 'jsonb' ? 'jsonb' : null
  if (!cast) throw new WorkflowError(503,'deep_cleaning_media_schema_not_ready')
  let existingPhotos = row.repair_photo_urls
  if (typeof existingPhotos === 'string') { try { existingPhotos = JSON.parse(existingPhotos) } catch { existingPhotos = [] } }
  const photos = Array.from(new Set([...(Array.isArray(existingPhotos) ? existingPhotos.filter((x:any) => typeof x === 'string' && x.trim()) : []),...body.completion_photo_urls.map((x:string) => x.trim())]))
  return (await client.query(`UPDATE property_deep_cleaning SET status='pending_review',review_status='pending',repair_photo_urls=$2::${cast},repair_notes=$3,started_at=$4::timestamptz,ended_at=$5::timestamptz,duration_minutes=$6,completed_at=now(),updated_at=now() WHERE id=$1 RETURNING *`,[id,cast === 'jsonb' ? JSON.stringify(photos) : photos,body.completion_note?.trim() || null,start || null,end || null,duration])).rows[0]
}

/** Project the same native source in both standalone and composed transactions. */
export async function projectDeepCleaningWorkTask(client: any, id: string, updated: any, projectedStatus: string) {
  const workId = `property_deep_cleaning:${id}`
  await client.query(`INSERT INTO work_tasks(id,task_kind,source_type,source_id,property_id,title,summary,scheduled_date,assignee_id,status,urgency,photo_urls,completion_photo_urls,completion_note,created_at,updated_at)
    VALUES($1,'deep_cleaning','property_deep_cleaning',$2,$3,$4,$5,$6::date,$7,$8,$9,$10::jsonb,$11::jsonb,$12,now(),now())
    ON CONFLICT(source_type,source_id) DO UPDATE SET assignee_id=EXCLUDED.assignee_id,scheduled_date=EXCLUDED.scheduled_date,status=EXCLUDED.status,photo_urls=EXCLUDED.photo_urls,completion_photo_urls=EXCLUDED.completion_photo_urls,completion_note=EXCLUDED.completion_note,updated_at=now()`,
    [workId,id,updated.property_id,updated.work_no || id,updated.project_desc || updated.details || null,updated.eta,updated.assignee_id,projectedStatus,updated.urgency || 'normal',JSON.stringify(updated.photo_urls || []),JSON.stringify(updated.repair_photo_urls || []),updated.repair_notes || null])
}

export async function publishDeepCleaningWorkflowEvent(
  client: any, id: string, action: string, row: any, updated: any, projectedStatus: string, actorId: string,
  batchMetadata: Record<string, unknown> = {}, emit: typeof emitWorkTaskEvent = emitWorkTaskEvent,
) {
  const workId = `property_deep_cleaning:${id}`
  const visibilityHints = buildWorkTaskVisibilityHints(updated)
  visibilityHints.user_ids = Array.from(new Set([...(visibilityHints.user_ids || []),row.assignee_id,updated.assignee_id].filter(Boolean)))
  const event = await emit({taskId:`work_task:${workId}`,sourceType:'property_deep_cleaning',sourceRefIds:[id],eventType:action === 'assign' ? 'TASK_ASSIGNMENT_CHANGED' : 'TASK_UPDATED',changeScope:action === 'assign' ? 'membership' : 'list',changedFields:['status','assignee_id','photo_urls','completion_photo_urls','deep_cleaning_workflow'],patch:{status:projectedStatus,assignee_id:updated.assignee_id,photo_urls:updated.photo_urls,completion_photo_urls:updated.repair_photo_urls},payload:{deep_cleaning_action:action,...batchMetadata},causedByUserId:actorId,visibilityHints},client)
  if (!event) throw new Error('deep_cleaning_events_not_ready')
}
