'use client'

import { ArrowDownOutlined, ArrowUpOutlined, CloseOutlined, PlusOutlined } from '@ant-design/icons'
import { App, Button, Card, Select, Space, Tag, Tooltip, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { getJSON, putJSON } from '../../../lib/api'
import type { GuestSiteProperty } from '../../../lib/guestSite'
import styles from './homepageFeaturedEditor.module.css'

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
    <Card
      size="small"
      title="首页推荐房源"
      extra={<Tag color={dirty ? 'gold' : undefined} className={styles.state}>{dirty ? '有未保存修改' : saved.length ? '手动推荐' : '自动推荐'}</Tag>}
      style={{ marginBottom: 16 }}
    >
      <div className={styles.toolbar}>
        <Typography.Text type="secondary">只调整首页展示，不影响全部房源的排序。</Typography.Text>
        {!loadError ? (
          <Select<string>
            aria-label="选择首页推荐房源"
            showSearch
            optionFilterProp="label"
            placeholder={<span className={styles.placeholder}><PlusOutlined aria-hidden /> 添加已上架房源</span>}
            className={styles.picker}
            disabled={formDisabled || selected.length >= 6}
            loading={loading}
            value={undefined}
            onChange={(id) => setSelected((current) => current.length >= 6 || current.includes(id) ? current : [...current, id])}
            options={published.filter((row) => !selected.includes(row.id)).map((row) => ({ value: row.id, label: label(row) }))}
            notFoundContent="没有可添加的已上架房源"
          />
        ) : null}
      </div>
      {loadError ? (
        <Space><Typography.Text type="danger">无法读取首页推荐。</Typography.Text><Button onClick={() => setReload((value) => value + 1)}>重试</Button></Space>
      ) : (
        <>
          <div className={styles.listHeading}>
            <span>展示顺序</span>
            <span className={styles.count}>{selected.length} / 6 套</span>
          </div>
          {selected.length ? (
            <ol className={styles.list} aria-label="首页推荐展示顺序">
              {selected.map((id, index) => {
                const row = rows.find((item) => item.id === id)
                const name = labelFor(id)
                const title = row?.hero_title || row?.airbnb_listing_name || (row?.code ? '未设置展示标题' : id)
                return (
                  <li key={id} className={styles.row}>
                    <span className={styles.rank} aria-label={`第 ${index + 1} 位`}>{index + 1}</span>
                    <div className={styles.identity}>
                      {row?.code ? <span className={styles.code}>{row.code}</span> : null}
                      <span className={styles.name} title={title}>{title}</span>
                      {invalidIds.includes(id) ? <Typography.Text type="danger" className={styles.invalid}>不可展示，请移除</Typography.Text> : null}
                    </div>
                    <div className={styles.actions}>
                      <Tooltip title="上移"><Button type="text" icon={<ArrowUpOutlined />} aria-label={`上移 ${name}`} disabled={formDisabled || index === 0} onClick={() => move(index, -1)} /></Tooltip>
                      <Tooltip title="下移"><Button type="text" icon={<ArrowDownOutlined />} aria-label={`下移 ${name}`} disabled={formDisabled || index === selected.length - 1} onClick={() => move(index, 1)} /></Tooltip>
                      <Tooltip title="移除"><Button type="text" icon={<CloseOutlined />} aria-label={`移除 ${name}`} disabled={formDisabled} onClick={() => setSelected((current) => current.filter((value) => value !== id))} /></Tooltip>
                    </div>
                  </li>
                )
              })}
            </ol>
          ) : <div className={styles.empty}>{loading ? '正在读取推荐房源…' : '未手动推荐，首页将按原排序展示前 3 套。'}</div>}
          <div className={styles.footer}>
            <Typography.Text type="secondary" className={styles.hint}>{selected.length ? '首页按此处顺序展示。' : '可以添加最多 6 套。'}</Typography.Text>
            <Space wrap size={8}>
              <Button type="text" disabled={formDisabled || !selected.length} onClick={() => setSelected([])}>恢复自动排序</Button>
              <Button type="primary" disabled={formDisabled || !dirty || invalidIds.length > 0} loading={saving} onClick={() => void save()}>保存首页推荐</Button>
            </Space>
          </div>
        </>
      )}
    </Card>
  )
}
