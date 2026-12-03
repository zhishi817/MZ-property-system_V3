import type { Request, Response } from 'express'
import { pgPool } from '../dbAdapter'
import { cleaningInspectionTaskKind, effectiveInspectionMode, resolveInspectionTaskAssignment } from '../lib/cleaningInspection'
import { activeCleaningTaskWhereSql, validCleaningTaskOrderWhereSql } from '../services/cleaningSync'
import { resolvePropertyPublicGuideLink } from './property_guide_link_sync'

type Query = (sql: string, values: string[]) => Promise<{ rows: any[] }>
type Guide = (propertyId: string, fallback: string | null) => Promise<string | null>

const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

type Contact = { name: string; phone_au: string | null }

function dialableAu(value: unknown): string | null {
  const raw = text(value)
  if (!raw || !/^[+0-9 .()-]{8,32}$/.test(raw)) return null
  const compact = raw.replace(/[ .()-]/g, '')
  const match = /^(?:\+61|61|0)([23478]\d{8})$/.exec(compact)
  return match ? `+61${match[1]}` : null
}

export function projectedWorkerVisitPersonnel(rows: any[], date: string | null) {
  const cleaners = new Map<string, Contact>()
  const inspectors = new Map<string, Contact>()
  if (date) for (const row of rows) {
    const kind = cleaningInspectionTaskKind(row.task_type)
    const cleanId = text(row.cleaner_id || row.assignee_id)
    const cleanName = text(row.cleaner_id ? row.cleaner_name : row.assignee_name)
    if (row.task_date === date && (kind === 'checkout' || kind === 'stayover') && cleanId && cleanName && !cleaners.has(cleanId)) {
      cleaners.set(cleanId, { name: cleanName, phone_au: dialableAu(row.cleaner_id ? row.cleaner_phone_au : row.assignee_phone_au) })
    }

    const mode = effectiveInspectionMode(row)
    if (mode !== 'same_day' && mode !== 'deferred') continue
    if ((mode === 'deferred' ? row.inspection_due_date : row.task_date) !== date) continue
    const assignment = resolveInspectionTaskAssignment(row)
    if (assignment.userId && assignment.userName && !inspectors.has(assignment.userId)) {
      inspectors.set(assignment.userId, { name: assignment.userName,
        phone_au: dialableAu(assignment.source === 'inspector' ? row.inspector_phone_au : row.assignee_phone_au) })
    }
  }
  return {
    // Keep the original names-only response for existing clients.
    cleaners: [...new Set([...cleaners.values()].map((row) => row.name))],
    inspectors: [...new Set([...inspectors.values()].map((row) => row.name))],
    cleaner_contacts: [...cleaners.values()],
    inspector_contacts: [...inspectors.values()],
  }
}

const contextSql = `
  SELECT w.source_type, w.scheduled_date::text AS scheduled_date, w.start_time, w.end_time,
         p.id::text AS property_id, p.code, p.address, p.access_guide_link, p.wifi_ssid, p.wifi_password,
         e.site_address, e.client_contact_name, e.client_contact_phone, personnel.assignments
  FROM work_tasks w
  LEFT JOIN property_maintenance m ON w.source_type = 'property_maintenance' AND m.id::text = w.source_id::text
  LEFT JOIN external_maintenance_orders e ON w.source_type = 'external_maintenance_orders' AND e.id::text = w.source_id::text
  LEFT JOIN properties p ON p.id::text = w.property_id::text AND m.property_id::text = p.id::text
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(to_jsonb(appointment) ORDER BY appointment.id) AS assignments
    FROM (
      SELECT t.id, COALESCE(NULLIF(t.task_type, ''), NULLIF(t.type, '')) AS task_type,
             COALESCE(t.task_date, t.date)::text AS task_date, t.inspection_due_date::text AS inspection_due_date,
             t.inspection_mode, t.inspection_scope, t.status,
             t.assignee_id, t.cleaner_id, t.inspector_id,
             a.phone_au AS assignee_phone_au, c.phone_au AS cleaner_phone_au, i.phone_au AS inspector_phone_au,
             COALESCE(NULLIF(BTRIM(a.display_name), ''), CASE WHEN a.username NOT LIKE '%@%' THEN a.username END) AS assignee_name,
             COALESCE(NULLIF(BTRIM(c.display_name), ''), CASE WHEN c.username NOT LIKE '%@%' THEN c.username END) AS cleaner_name,
             COALESCE(NULLIF(BTRIM(i.display_name), ''), CASE WHEN i.username NOT LIKE '%@%' THEN i.username END) AS inspector_name
      FROM cleaning_tasks t
      LEFT JOIN orders o ON o.id::text = t.order_id::text
      LEFT JOIN users a ON a.id::text = t.assignee_id::text
      LEFT JOIN users c ON c.id::text = t.cleaner_id::text
      LEFT JOIN users i ON i.id::text = t.inspector_id::text
      WHERE p.id IS NOT NULL AND p.archived IS DISTINCT FROM TRUE
        AND m.assignee_id::text = $2 AND m.deleted_at IS NULL
        AND (t.property_id::text = p.id::text OR (
          upper(t.property_id::text) = upper(p.code) AND NOT EXISTS (
            SELECT 1 FROM properties conflicting
            WHERE conflicting.id::text = t.property_id::text
               OR (upper(conflicting.code) = upper(p.code) AND conflicting.id <> p.id)
          )
        ))
        AND (COALESCE(t.task_date, t.date) = w.scheduled_date OR t.inspection_due_date = w.scheduled_date)
        AND ${activeCleaningTaskWhereSql('t')} AND ${validCleaningTaskOrderWhereSql('t', 'o')}
    ) appointment
  ) personnel ON TRUE
  WHERE w.id::text = $1 AND w.assignee_id::text = $2 AND w.task_kind = 'maintenance'
    AND w.status IN ('assigned', 'in_progress')
    AND (
      (m.id IS NOT NULL AND p.id IS NOT NULL AND p.archived IS DISTINCT FROM TRUE
       AND m.assignee_id::text = $2 AND m.deleted_at IS NULL
       AND lower(COALESCE(m.status, '')) IN ('assigned', 'in_progress', 'repairing', 'started')
       AND lower(COALESCE(m.review_status, '')) NOT IN ('approved', 'closed'))
      OR
      (e.id IS NOT NULL AND e.assignee_id::text = $2 AND e.status IN ('assigned', 'in_progress'))
    )
  LIMIT 1`

export function createWorkerVisitContextHandler(query: Query | null, resolveGuide: Guide) {
  return async (req: Request, res: Response) => {
    res.set('Cache-Control', 'private, no-store')
    if ((req as Request & { session_unverified?: boolean }).session_unverified) {
      return res.status(503).json({ code: 'worker_visit_unavailable' })
    }
    const user = (req as Request & { user?: { sub?: unknown; role?: unknown; roles?: unknown[] } }).user
    const actor = text(user?.sub)
    if (!actor) return res.status(401).json({ code: 'unauthorized' })
    const roles = [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])]
    if (!roles.includes('maintenance_staff')) return res.status(403).json({ code: 'worker_visit_forbidden' })
    const taskId = text(req.params.id)
    if (!taskId || !/^[a-zA-Z0-9_:-]{1,180}$/.test(taskId)) return res.status(400).json({ code: 'worker_visit_invalid_task_id' })
    if (!query) return res.status(503).json({ code: 'worker_visit_unavailable' })
    try {
      const row = (await query(contextSql, [taskId, actor])).rows[0]
      if (!row) return res.status(404).json({ code: 'worker_visit_not_found' })
      const scheduled_date = text(row.scheduled_date)
      if (row.source_type === 'external_maintenance_orders') {
        return res.json({ kind: 'external', scheduled_date, address: text(row.site_address),
          contact_name: text(row.client_contact_name), contact_phone: text(row.client_contact_phone),
          start_time: text(row.start_time), end_time: text(row.end_time) })
      }
      const propertyId = text(row.property_id)
      if (!propertyId || row.source_type !== 'property_maintenance') return res.status(404).json({ code: 'worker_visit_not_found' })
      const accessLink = await resolveGuide(propertyId, text(row.access_guide_link))
      return res.json({ kind: 'internal', scheduled_date, property: {
        code: text(row.code), address: text(row.address), access_guide_link: accessLink?.match(/^https?:\/\/[^\s]+$/i) ? accessLink : null,
        wifi_ssid: text(row.wifi_ssid), wifi_password: typeof row.wifi_password === 'string' ? row.wifi_password : null,
      }, ...projectedWorkerVisitPersonnel(Array.isArray(row.assignments) ? row.assignments : [], scheduled_date) })
    } catch {
      return res.status(503).json({ code: 'worker_visit_unavailable' })
    }
  }
}

const pool = pgPool
export const getWorkerVisitContext = createWorkerVisitContextHandler(pool ? (sql, values) => pool.query(sql, values) : null, resolvePropertyPublicGuideLink)
