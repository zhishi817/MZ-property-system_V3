import { InvoiceEditor } from '../../_components/InvoiceEditor'

export default function MaintenanceInvoicePage({ params }: { params: { workId: string } }) {
  return <InvoiceEditor mode="new" maintenanceWorkId={String(params?.workId || '')} />
}
