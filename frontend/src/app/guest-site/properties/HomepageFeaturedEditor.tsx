'use client'

import { App, Button, Card, Select, Space, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { getJSON, putJSON } from '../../../lib/api'
import type { GuestSiteProperty } from '../../../lib/guestSite'

const ENDPOINT = '/cms/guest-site/homepage-featured'
type Selection = { property_ids: string[] }

export default function HomepageFeaturedEditor({ rows, canWrite }: { rows: GuestSiteProperty[]; canWrite: boolean }) {
  const { message } = App.useApp()
  const [selected, setSelected] = useState<string[]>([])
  const [saved, setSaved] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(false)
    getJSON<Selection>(ENDPOINT).then((data) => {
      if (!active) return
      if (!Array.isArray(data.property_ids)) throw new Error('invalid_homepage_featured_response')
      setSelected(data.property_ids)
      setSaved(data.property_ids)
    }).catch(() => { if (active) setLoadError(true) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [reload])

  const published = rows.filter((row) => row.is_published)
  const label = (row: GuestSiteProperty) => [row.code, row.hero_title || row.airbnb_listing_name].filter(Boolean).join(' · ') || row.id
  const labelFor = (id: string) => {
    const row = rows.find((item) => item.id === id)
    return row ? label(row) : id
  }
  const invalidIds = selected.filter((id) => !published.some((row) => row.id === id))
  const dirty = JSON.stringify(selected) !== JSON.stringify(saved)
  const formDisabled = !canWrite || loading || saving || loadError

  function move(index: number, offset: number) {
    const next = [...selected]
    const target = index + offset
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    setSelected(next)
  }

  async function save() {
    if (formDisabled || !dirty || invalidIds.length) return
    setSaving(true)
    try {
      const result = await putJSON<Selection>(ENDPOINT, { property_ids: selected })
      setSelected(result.property_ids)
      setSaved(result.property_ids)
      message.success('首页推荐已保存')
    } catch (error: any) {
      message.error(error?.message === 'homepage_featured_properties_must_be_published' ? '只能推荐已上架房源，请刷新房源列表后重试。' : '首页推荐保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card size="small" title="首页推荐房源" style={{ marginBottom: 16 }}>
      <Typography.Paragraph type="secondary">
        最多选择 6 套已上架房源，按下方顺序展示，不改变「全部房源」排序。未选择或所选房源均已下架时，首页按原排序展示前 3 套。
      </Typography.Paragraph>
      {loadError ? <Space><Typography.Text type="danger">无法读取首页推荐。</Typography.Text><Button onClick={() => setReload((value) => value + 1)}>重试</Button></Space> : (
        <Select
          aria-label="选择首页推荐房源"
          mode="multiple"
          showSearch
          maxCount={6}
          optionFilterProp="label"
          placeholder="选择已上架房源"
          style={{ width: 'min(100%, 560px)' }}
          disabled={formDisabled}
          loading={loading}
          value={selected}
          onChange={(value: string[]) => setSelected(value)}
          options={[
            ...published.map((row) => ({ value: row.id, label: label(row) })),
            ...invalidIds.map((id) => ({ value: id, label: `${labelFor(id)}（不可展示）` })),
          ]}
        />
      )}
      {!loadError && selected.length ? (
        <Space direction="vertical" style={{ marginTop: 12, width: '100%' }}>
          {selected.map((id, index) => (
            <Space key={id} wrap>
              <Typography.Text>{index + 1}. {labelFor(id)}{invalidIds.includes(id) ? '（不可展示，请移除）' : ''}</Typography.Text>
              <Button size="small" aria-label={`上移 ${labelFor(id)}`} disabled={formDisabled || index === 0} onClick={() => move(index, -1)}>上移</Button>
              <Button size="small" aria-label={`下移 ${labelFor(id)}`} disabled={formDisabled || index === selected.length - 1} onClick={() => move(index, 1)}>下移</Button>
            </Space>
          ))}
        </Space>
      ) : null}
      {!loadError ? <Space wrap style={{ marginTop: 12, width: '100%' }}>
        <Button disabled={formDisabled || !selected.length} onClick={() => setSelected([])}>恢复自动排序</Button>
        <Button type="primary" disabled={formDisabled || !dirty || invalidIds.length > 0} loading={saving} onClick={() => void save()}>保存首页推荐</Button>
      </Space> : null}
    </Card>
  )
}
