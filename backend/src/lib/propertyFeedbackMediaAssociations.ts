import { r2KeyFromUrl } from '../r2'
import { currentMzappTaskPhotoKeyFromReference, normalizeMzappTaskPhotoKey, offlineTaskPhotoReferenceVariants } from './mzappTaskPhotoReference'

export function feedbackMediaUrlArray(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map((value) => String(value || '').trim()).filter(Boolean)
  const text = String(raw || '').trim()
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.map((value) => String(value || '').trim()).filter(Boolean) : []
  } catch {
    return [text]
  }
}

// Canonical mzapp references are usable only in the currently configured namespace.
// Do not decode escaped path segments or silently fall back to a different bucket.
export function currentFeedbackR2Key(value: string): string | null {
  if (!/^r2:\/\//i.test(value) || /[%\s]/.test(value)) return null
  return currentMzappTaskPhotoKeyFromReference(value)
}

export function feedbackMediaRowReferencesKey(row: any, key: string): boolean {
  const projectItems = (() => {
    const raw = row?.project_items
    if (Array.isArray(raw)) return raw
    try { return JSON.parse(String(raw || '')) } catch { return [] }
  })()
  const references = [
    ...feedbackMediaUrlArray(row?.photo_urls),
    ...feedbackMediaUrlArray(row?.before_photo_urls),
    ...feedbackMediaUrlArray(row?.after_photo_urls),
    ...feedbackMediaUrlArray(row?.repair_photo_urls),
    ...feedbackMediaUrlArray(row?.completion_photo_urls),
    ...feedbackMediaUrlArray(row?.attachment_urls),
    ...(Array.isArray(projectItems) ? projectItems.flatMap((item: any) => [
      ...feedbackMediaUrlArray(item?.before_photos),
      ...feedbackMediaUrlArray(item?.after_photos),
    ]) : []),
  ]
  return references.some((reference) => {
    const normalized = String(reference || '').trim()
    return /^r2:\/\//i.test(normalized)
      ? currentFeedbackR2Key(normalized) === key
      : normalized === key || r2KeyFromUrl(normalized) === key
  })
}

export async function findPropertyFeedbackMediaRows(pool: any, key: string, requestedWorkTaskId: string = '') {
  const result = await pool.query(
    `SELECT 'property_maintenance'::text AS feedback_source_type,
            m.id::text AS feedback_source_id,
            m.property_id,
            m.source_task_id::text AS source_task_id,
            m.created_by_user_id::text AS created_by_user_id,
            to_jsonb(m.photo_urls) AS photo_urls,
            to_jsonb(NULL::text) AS before_photo_urls,
            to_jsonb(NULL::text) AS after_photo_urls,
            to_jsonb(m.repair_photo_urls) AS repair_photo_urls,
            to_jsonb(m.completion_photo_urls) AS completion_photo_urls,
            to_jsonb(NULL::text) AS attachment_urls,
            to_jsonb(m.project_items) AS project_items,
            NULL::text AS assignee_id,
            NULL::text AS work_task_id,
            false AS historical_work_record_media,
            NULL::text AS work_record_actor_user_id
       FROM property_maintenance m
       JOIN properties p ON p.id::text = m.property_id::text
      WHERE m.deleted_at IS NULL
        AND (
          COALESCE(m.photo_urls::text, '') LIKE $1
          OR COALESCE(m.repair_photo_urls::text, '') LIKE $1
          OR COALESCE(m.completion_photo_urls::text, '') LIKE $1
          OR COALESCE(m.project_items::text, '') LIKE $1
        )
     UNION ALL
     SELECT 'property_deep_cleaning'::text AS feedback_source_type,
            d.id::text AS feedback_source_id,
            d.property_id,
            d.source_task_id::text AS source_task_id,
            d.created_by_user_id::text AS created_by_user_id,
            to_jsonb(d.photo_urls) AS photo_urls,
            to_jsonb(NULL::text) AS before_photo_urls,
            to_jsonb(NULL::text) AS after_photo_urls,
            to_jsonb(d.repair_photo_urls) AS repair_photo_urls,
            to_jsonb(NULL::text) AS completion_photo_urls,
            to_jsonb(d.attachment_urls) AS attachment_urls,
            to_jsonb(d.project_items) AS project_items,
            NULL::text AS assignee_id,
            NULL::text AS work_task_id,
            false AS historical_work_record_media,
            NULL::text AS work_record_actor_user_id
       FROM property_deep_cleaning d
       JOIN properties p ON p.id::text = d.property_id::text
      WHERE d.deleted_at IS NULL
        AND (
          COALESCE(d.photo_urls::text, '') LIKE $1
          OR COALESCE(d.repair_photo_urls::text, '') LIKE $1
          OR COALESCE(d.attachment_urls::text, '') LIKE $1
          OR COALESCE(d.project_items::text, '') LIKE $1
        )
     UNION ALL
     SELECT 'property_daily_necessities'::text AS feedback_source_type,
            n.id::text AS feedback_source_id,
            n.property_id,
            n.source_task_id::text AS source_task_id,
            n.created_by_user_id::text AS created_by_user_id,
            to_jsonb(n.photo_urls) AS photo_urls,
            to_jsonb(n.before_photo_urls) AS before_photo_urls,
            to_jsonb(n.after_photo_urls) AS after_photo_urls,
            to_jsonb(NULL::text) AS repair_photo_urls,
            to_jsonb(NULL::text) AS completion_photo_urls,
            to_jsonb(NULL::text) AS attachment_urls,
            to_jsonb(NULL::text) AS project_items,
            NULL::text AS assignee_id,
            NULL::text AS work_task_id,
            false AS historical_work_record_media,
            NULL::text AS work_record_actor_user_id
       FROM property_daily_necessities n
      JOIN properties p ON p.id::text = n.property_id::text
      WHERE n.deleted_at IS NULL
        AND (
          COALESCE(n.photo_urls::text, '') LIKE $1
          OR COALESCE(n.before_photo_urls::text, '') LIKE $1
          OR COALESCE(n.after_photo_urls::text, '') LIKE $1
        )
     UNION ALL
     SELECT 'external_maintenance_orders'::text AS feedback_source_type,
            e.id::text AS feedback_source_id,
            NULL::text AS property_id,
            NULL::text AS source_task_id,
            NULL::text AS created_by_user_id,
            to_jsonb(NULL::text) AS photo_urls,
            to_jsonb(NULL::text) AS before_photo_urls,
            to_jsonb(NULL::text) AS after_photo_urls,
            to_jsonb(NULL::text) AS repair_photo_urls,
            to_jsonb(e.completion_photo_urls) AS completion_photo_urls,
            to_jsonb(NULL::text) AS attachment_urls,
            to_jsonb(NULL::text) AS project_items,
            w.assignee_id::text AS assignee_id,
            w.id::text AS work_task_id,
            false AS historical_work_record_media,
            NULL::text AS work_record_actor_user_id
       FROM external_maintenance_orders e
       JOIN work_tasks w
         ON w.source_type = 'external_maintenance_orders'
        AND w.source_id::text = e.id::text
      WHERE COALESCE(e.completion_photo_urls::text, '') LIKE $1
     UNION ALL
     SELECT w.source_type::text AS feedback_source_type,
            w.source_id::text AS feedback_source_id,
            w.property_id::text AS property_id,
            NULL::text AS source_task_id,
            NULL::text AS created_by_user_id,
            COALESCE(event.payload#>'{patch,photo_urls}', '[]'::jsonb) AS photo_urls,
            COALESCE(event.payload#>'{patch,before_photo_urls}', '[]'::jsonb) AS before_photo_urls,
            COALESCE(event.payload#>'{patch,after_photo_urls}', '[]'::jsonb) AS after_photo_urls,
            COALESCE(event.payload#>'{patch,repair_photo_urls}', '[]'::jsonb) AS repair_photo_urls,
            COALESCE(
              event.payload#>'{patch,completion_photo_urls}',
              event.payload#>'{work_record_transition,completion_photo_urls}',
              '[]'::jsonb
            ) AS completion_photo_urls,
            COALESCE(event.payload#>'{patch,attachment_urls}', '[]'::jsonb) AS attachment_urls,
            COALESCE(event.payload#>'{patch,project_items}', '[]'::jsonb) AS project_items,
            w.assignee_id::text AS assignee_id,
            w.id::text AS work_task_id,
            true AS historical_work_record_media,
            CASE
              WHEN event.payload->>'maintenance_action' IN ('executor_complete', 'submit')
                THEN event.caused_by_user_id::text
              WHEN event.payload#>>'{execution_evidence,is_execution}' = 'true'
                AND event.payload#>>'{execution_evidence,actor_user_id}' = event.caused_by_user_id::text
                THEN event.caused_by_user_id::text
              ELSE NULL::text
            END AS work_record_actor_user_id
       FROM work_task_events event
       JOIN work_tasks w ON event.task_id = ('work_task:' || w.id::text)
      WHERE $2::text <> ''
        AND w.id::text = $2::text
        AND w.source_type IN ('property_maintenance', 'property_deep_cleaning', 'property_daily_necessities', 'external_maintenance_orders')
        AND event.event_type = 'TASK_COMPLETED'
        AND COALESCE(event.payload::text, '') LIKE $1`,
    [`%${key}%`, String(requestedWorkTaskId || '').trim()],
  )
  const uniqueRows = new Map<string, any>()
  for (const row of (result?.rows || []).filter((candidate: any) => feedbackMediaRowReferencesKey(candidate, key))) {
    const identity = `${String(row?.feedback_source_type || '').trim()}:${String(row?.feedback_source_id || '').trim()}`
    const existing = uniqueRows.get(identity)
    uniqueRows.set(identity, existing
      ? {
          ...row,
          ...existing,
          work_task_id: existing.work_task_id || row.work_task_id || null,
          assignee_id: existing.assignee_id || row.assignee_id || null,
          property_id: existing.property_id || row.property_id || null,
          source_task_id: existing.source_task_id || row.source_task_id || null,
          created_by_user_id: existing.created_by_user_id || row.created_by_user_id || null,
          historical_work_record_media: existing.historical_work_record_media === true || row.historical_work_record_media === true,
          work_record_actor_user_id: existing.work_record_actor_user_id || row.work_record_actor_user_id || null,
        }
      : row)
  }
  return Array.from(uniqueRows.values())
}

/**
 * A repair record can store client-supplied photo references. Before the PDF
 * worker uses storage credentials, apply the same exact source association
 * and viewer policy as the protected feedback-media reader, and reject any
 * competing task provenance instead of falling back to an unrelated source.
 */
export async function authorizeMaintenanceRecordPhoto(
  pool: any, record: { id: string; property_id?: string; source_task_id?: string },
  key: string, viewer: any,
) {
  const id = String(record?.id || '').trim()
  const propertyId = String(record?.property_id || '').trim()
  const sourceTaskId = String(record?.source_task_id || '').trim()
  if (!id || !propertyId || !viewer?.sub) return false

  // Flat app/web uploads are the legacy photo prefixes. Do not allow nested
  // namespaces such as profile documents or receipts even if pasted into a row.
  const flatPhoto = /^(?:mzapp|maintenance|cleaning)\/[0-9]{10,16}-[a-z0-9]{4,32}\.(?:jpe?g|png|webp|gif|heic|heif|avif|tiff?|bmp)$/i.test(key)
  const cleaningUpload = /^cleaning\/media\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_-]+$/.exec(key)
  if (!flatPhoto && !(cleaningUpload && sourceTaskId && cleaningUpload[1] === sourceTaskId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128))) return false

  const alternatives = offlineTaskPhotoReferenceVariants(key)
  const [associations, offline, competing] = await Promise.all([
    findPropertyFeedbackMediaRows(pool, key),
    alternatives.length ? findOfflineWorkTaskPhotoRows(pool, alternatives) : [],
    pool.query(
      `SELECT candidate.reference
         FROM (
           SELECT COALESCE(to_jsonb(w.photo_urls), '[]'::jsonb) || COALESCE(to_jsonb(w.completion_photo_urls), '[]'::jsonb) AS photos
             FROM work_tasks w
            WHERE (w.source_type = 'property_maintenance' AND w.source_id::text = $2 AND w.property_id::text = $3) IS NOT TRUE
              AND position($1 IN COALESCE(w.photo_urls::text, '') || COALESCE(w.completion_photo_urls::text, '')) > 0
           UNION ALL
           SELECT jsonb_build_array(m.url) FROM cleaning_task_media m WHERE position($1 IN m.url) > 0
           UNION ALL
           SELECT jsonb_build_array(u.photo_url) || COALESCE(to_jsonb(u.photo_urls), '[]'::jsonb)
             FROM cleaning_consumable_usages u
            WHERE position($1 IN COALESCE(u.photo_url, '') || COALESCE(u.photo_urls::text, '')) > 0
           UNION ALL
           SELECT jsonb_build_array(d.url) FROM cleaning_day_end_media d WHERE position($1 IN d.url) > 0
           UNION ALL
           SELECT to_jsonb(g.photo_urls) FROM guest_luggage_notices g WHERE position($1 IN g.photo_urls::text) > 0
           UNION ALL
           SELECT jsonb_build_array(value)
             FROM work_task_events e
             LEFT JOIN work_tasks w ON e.task_id = ('work_task:' || w.id::text)
             CROSS JOIN LATERAL jsonb_path_query(e.payload, '$.** ? (@.type() == "string")') AS refs(value)
            WHERE position($1 IN e.payload::text) > 0
              AND (w.source_type = 'property_maintenance' AND w.source_id::text = $2 AND w.property_id::text = $3) IS NOT TRUE
           UNION ALL
           SELECT m.photo_urls_json || m.completion_json || m.repair_json
             FROM (
               SELECT COALESCE(to_jsonb(photo_urls),'[]'::jsonb) AS photo_urls_json,
                      COALESCE(to_jsonb(completion_photo_urls),'[]'::jsonb) AS completion_json,
                      COALESCE(to_jsonb(repair_photo_urls),'[]'::jsonb) AS repair_json
                 FROM property_maintenance
                WHERE deleted_at IS NOT NULL AND id::text <> $2
                  AND position($1 IN COALESCE(photo_urls::text,'') || COALESCE(completion_photo_urls::text,'') || COALESCE(repair_photo_urls::text,'')) > 0
             ) m
         ) source
         CROSS JOIN LATERAL jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(source.photos) = 'array' THEN source.photos ELSE '[]'::jsonb END
         ) AS candidate(reference)
        WHERE position($1 IN candidate.reference) > 0`,
      [key, id, propertyId],
    ),
  ])
  const matched = associations.length === 1 ? associations[0] : null
  if (!matched || matched.feedback_source_type !== 'property_maintenance'
    || String(matched.feedback_source_id) !== id || String(matched.property_id) !== propertyId
    || String(matched.source_task_id || '') !== sourceTaskId
    || offline.length) return false

  if ((competing.rows || []).some((entry: any) => {
    const ref = String(entry.reference || '').trim()
    return (currentFeedbackR2Key(ref) || r2KeyFromUrl(ref) || ref) === key
  })) return false
  const { canViewMzappPropertyFeedback } = await import('../modules/mzapp')
  return canViewMzappPropertyFeedback(viewer, matched, String(viewer.sub))
}

export async function findOfflineWorkTaskPhotoRows(pool: any, references: string[]) {
  const keys = Array.from(new Set(references
    .map((reference) => normalizeMzappTaskPhotoKey(reference))
    .filter((key): key is string => Boolean(key))))
  const result = await pool.query(
    `SELECT w.id,
            w.assignee_id,
            w.photo_urls,
            w.completion_photo_urls,
            record_media.actor_user_ids AS work_record_actor_user_ids,
            record_media.photo_references AS work_record_photo_references
       FROM work_tasks w
       LEFT JOIN LATERAL (
         SELECT
           array_agg(DISTINCT COALESCE(
             NULLIF(event.payload#>>'{work_record_transition,assignee_id}', ''),
             event.caused_by_user_id
           )) FILTER (WHERE COALESCE(
             NULLIF(event.payload#>>'{work_record_transition,assignee_id}', ''),
             event.caused_by_user_id
           ) IS NOT NULL) AS actor_user_ids,
           jsonb_agg(DISTINCT stored.value) AS photo_references
         FROM work_task_events event
         CROSS JOIN LATERAL jsonb_array_elements_text(
           COALESCE(event.payload#>'{work_record_transition,completion_photo_urls}', '[]'::jsonb)
           || COALESCE(event.payload#>'{patch,photo_urls}', '[]'::jsonb)
           || COALESCE(event.payload#>'{patch,completion_photo_urls}', '[]'::jsonb)
         ) AS stored(value)
         WHERE event.task_id = ('work_task:' || w.id::text)
           AND (
             stored.value = ANY($1::text[])
             OR (
               CASE
                 WHEN stored.value ~* '^r2://[a-z0-9][a-z0-9._-]{0,119}/mzapp/[^?#]+$'
                   THEN regexp_replace(stored.value, '^r2://[^/]+/', '')
                 WHEN stored.value ~* '^https://[^/?#@:]+\\.r2\\.dev/mzapp/[^?#]+$'
                   THEN regexp_replace(stored.value, '^https://[^/]+/', '')
                 ELSE ''
               END
             ) = ANY($2::text[])
           )
       ) record_media ON TRUE
      WHERE w.source_type = 'cleaning_offline_tasks'
        AND (
          record_media.photo_references IS NOT NULL
          OR EXISTS (
            SELECT 1
              FROM jsonb_array_elements_text(
                COALESCE(w.photo_urls, '[]'::jsonb) || COALESCE(w.completion_photo_urls, '[]'::jsonb)
              ) AS stored(value)
             WHERE stored.value = ANY($1::text[])
                OR (
                  CASE
                    WHEN stored.value ~* '^r2://[a-z0-9][a-z0-9._-]{0,119}/mzapp/[^?#]+$'
                      THEN regexp_replace(stored.value, '^r2://[^/]+/', '')
                    WHEN stored.value ~* '^https://[^/?#@:]+\\.r2\\.dev/mzapp/[^?#]+$'
                      THEN regexp_replace(stored.value, '^https://[^/]+/', '')
                    ELSE ''
                  END
                ) = ANY($2::text[])
          )
        )
      LIMIT 2`,
    [references, keys],
  )
  return result?.rows || []
}
