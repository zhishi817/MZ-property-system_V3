// A pre-v6 worker claims every kind with next_retry_at <= now(), including
// unknown kinds. Keep the v6 physical timestamp permanently infinite and
// schedule with a separate, server-written timestamp in the existing params.
export const PRIVATE_MAINTENANCE_PDF_KIND = 'maintenance_record_pdf_v6'
export const LEGACY_MAINTENANCE_PDF_KIND = 'maintenance_record_pdf'
export const MAINTENANCE_PDF_ALLOWED_PERMISSIONS = ['property_maintenance.view', 'property_maintenance.write', 'rbac.manage']
export const MAINTENANCE_PDF_JOB_DUE_SQL = `CASE
  WHEN kind = '${PRIVATE_MAINTENANCE_PDF_KIND}'
    THEN COALESCE((params->>'maintenance_due_at')::timestamptz, created_at)
  ELSE next_retry_at END`
