import { describe, expect, it } from 'vitest'
import { parseCommerceSchema } from './schema'

/**
 * 后台允许直接编辑 schema JSON，这层解析是提交前的最后一道闸。
 * 断言的重点不是"能解析合法输入"，而是"会拒绝哪些会让工作台白屏的输入"。
 */
describe('表单 schema 的提交前校验', () => {
  it('留空表示不配置，交给前台按 form 兜底', () => {
    const result = parseCommerceSchema('   ')
    expect(result.ok).toBe(true)
    expect(result.value).toBeUndefined()
  })

  it('语法错误的 JSON 会带出可读原因', () => {
    const result = parseCommerceSchema('{ "uploads": [ }')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('JSON 语法错误')
  })

  it('顶层必须是对象，数组不行', () => {
    const result = parseCommerceSchema('[]')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('JSON 对象')
  })

  it('数组类字段写成字符串会被拦住', () => {
    const result = parseCommerceSchema('{ "uploads": "product" }')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('uploads 必须是数组')
  })

  it('上传槽缺 key 或 label 会被拦住', () => {
    const result = parseCommerceSchema('{ "uploads": [{ "key": "product" }] }')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('uploads[0]')
  })

  it('未知控件类型会被拦住（前台没有对应渲染分支）', () => {
    const result = parseCommerceSchema(
      '{ "fields": [{ "key": "a", "label": "A", "type": "radio" }] }',
    )
    expect(result.ok).toBe(false)
    expect(result.error).toContain('fields[0].type')
  })

  it('案例项的 url 必须是字符串', () => {
    const result = parseCommerceSchema('{ "gallery": [{ "url": 1 }] }')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('gallery[0].url')
  })

  it('完整的 schema 能通过并保留原结构', () => {
    const result = parseCommerceSchema(
      JSON.stringify({
        uploads: [{ key: 'product', label: '上传商品图', required: true }],
        fields: [
          { key: 'style', type: 'chips', label: '风格', multiple: false, options: ['简约'] },
          { key: 'note', type: 'textarea', label: '备注' },
        ],
        guide: { intro: '说明', steps: ['一'], tips: ['二'] },
        gallery: [{ url: '/case.jpg', title: '案例', caption: '说明' }],
        credits: { perImage: 2 },
      }),
    )
    expect(result.ok).toBe(true)
    expect(result.value?.uploads?.length).toBe(1)
    expect(result.value?.fields?.length).toBe(2)
    expect(result.value?.gallery?.[0]?.title).toBe('案例')
  })
})
