'use client'

import { Button, Descriptions, Divider, Image, Space, Spin, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { loadRepairSupplementPhoto, loadRepairSupplements, repairSupplementTaskId, type RepairSupplement, type RepairSupplementSource } from '../lib/repairSupplements'

const formatTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function displayTime(text: string) {
  const d = new Date(text)
  return Number.isFinite(d.getTime()) ? formatTime.format(d) : '时间未记录'
}

function SupplementPhoto({ taskId, objectKey }: { taskId: string; objectKey: string }) {
  const [preview, setPreview] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    void loadRepairSupplementPhoto(taskId, objectKey, controller.signal).then(blob => {
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(blob)
        setPreview(url)
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [taskId, objectKey])
  if (failed) return <Typography.Text type="secondary">照片暂不可查看</Typography.Text>
  if (!preview) return <Spin size="small" />
  return <Image src={preview} alt="补充记录照片" width="100%" height={140} style={{ objectFit: 'contain', borderRadius: 8, background: '#fafafa' }} onError={() => setFailed(true)} />
}

function Supplements({ taskId }: { taskId: string }) {
  const [state, setState] = useState<{ kind: 'loading' | 'failed' } | { kind: 'ready'; rows: RepairSupplement[] }>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void loadRepairSupplements(taskId, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setState({ kind: 'ready', rows }) })
      .catch(() => { if (!controller.signal.aborted) setState({ kind: 'failed' }) })
    return () => controller.abort()
  }, [taskId, attempt])
  const retry = () => { setState({ kind: 'loading' }); setAttempt(x => x + 1) }
  return <section aria-label="补充记录">
    <Divider orientation="left">补充记录</Divider>
    {state.kind === 'ready' ? <Button size="small" style={{ marginBottom: 8 }} onClick={retry}>刷新补充记录</Button> : null}
    {state.kind === 'loading' ? <Spin size="small" />
      : state.kind === 'failed' ? <Space><Typography.Text type="secondary">暂时无法读取补充记录</Typography.Text><Button size="small" onClick={retry}>重试</Button></Space>
      : 'rows' in state && state.rows.length ? <Space direction="vertical" style={{ width: '100%' }}>
        {state.rows.map(row => <Descriptions key={row.id} bordered size="small" column={1}>
          <Descriptions.Item label="补充人员">{row.author_name || '人员未记录'}</Descriptions.Item>
          <Descriptions.Item label="补充时间">{displayTime(row.created_at)}</Descriptions.Item>
          {row.note ? <Descriptions.Item label="备注" style={{ whiteSpace: 'pre-wrap' }}>{row.note}</Descriptions.Item> : null}
          {row.photo_urls.length ? <Descriptions.Item label="照片">
            <Image.PreviewGroup>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(115px, 165px))', gap: 8 }}>
                {row.photo_urls.map(key => <SupplementPhoto key={key} taskId={taskId} objectKey={key} />)}
              </div>
            </Image.PreviewGroup>
          </Descriptions.Item> : null}
        </Descriptions>)}
      </Space> : <Typography.Text type="secondary">暂无补充记录</Typography.Text>}
  </section>
}

export default function RepairSupplementsSection({ source, recordId }: { source: RepairSupplementSource; recordId: string }) {
  const taskId = repairSupplementTaskId(source, recordId)
  return taskId ? <Supplements key={taskId} taskId={taskId} /> : null
}
