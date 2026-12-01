const fields = {
  checkout_time: ['time', '退房时间'],
  checkin_time: ['time', '入住时间'],
  guest_special_request: ['note', '客人需求'],
  old_code: ['password', '旧密码'],
  new_code: ['password', '新密码'],
  keys_required: ['keys', '需挂钥匙套数'],
} as const

export type ManagerFieldNoticeInput = {
  task: { id: string; order_id?: string | null; task_date?: string | null }
  field: keyof typeof fields
  before: unknown
  after: unknown
}

const text = (value: unknown) => String(value ?? '').trim()

export function buildManagerFieldNotices(inputs: ManagerFieldNoticeInput[]) {
  const groups = new Map<string, {
    taskId: string; orderId: string | null; taskDate: string | null
    changes: Set<string>; body: string[]; inboxBody: string[]
  }>()
  for (const { task, field, before, after } of inputs) {
    const taskId = text(task.id)
    const previous = text(before)
    const next = text(after)
    if (!taskId || previous === next) continue
    const [change, label] = fields[field]
    const group = groups.get(taskId) ?? {
      taskId, orderId: text(task.order_id) || null, taskDate: text(task.task_date) || null,
      changes: new Set<string>(), body: [], inboxBody: [],
    }
    const line = `${label}：${next || (field === 'guest_special_request' ? '已清空' : '-')}（原：${previous || '-'}）`
    group.changes.add(change)
    group.body.push(change === 'password' ? `${label}：已更新（值已隐藏）` : line)
    group.inboxBody.push(line)
    groups.set(taskId, group)
  }
  return Array.from(groups.values(), (group) => ({
    ...group,
    changes: Array.from(group.changes),
    body: group.body.join('\n'),
    inboxBody: group.inboxBody.join('\n'),
  }))
}
