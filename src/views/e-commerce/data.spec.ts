import { describe, expect, it } from 'vitest'
import {
  FORM_UPLOAD_ROLES,
  ROLE_LABELS,
  isCommerceFieldValueFilled,
  missingRequiredCommerceFields,
  type CommerceForm,
  type UploadRole,
} from './data'

/**
 * 目录数据搬到后端之后，前端只剩「表单形态 → 上传槽」的兜底规则。
 * 这组断言守住两件事：新增表单形态不会漏配，角色文案不会缺。
 */
const FORMS: CommerceForm[] = [
  'background',
  'pattern',
  'placeholder',
  'replace',
  'retouch',
  'try-on',
]

const ROLES: UploadRole[] = ['background', 'clothing', 'model', 'pattern', 'product', 'replacement']

describe('电商工具的上传槽兜底规则', () => {
  it('每种表单形态都配了至少一个上传角色', () => {
    for (const form of FORMS) {
      const roles = FORM_UPLOAD_ROLES[form]
      expect(roles, `form=${form}`).toBeDefined()
      expect(roles.length, `form=${form}`).toBeGreaterThan(0)
    }
  })

  it('每种表单的第一个角色都是商品图（提示词语义依赖这个顺序）', () => {
    for (const form of FORMS) {
      if (form === 'try-on') {
        // 试衣以服装图为主体，不是商品图
        expect(FORM_UPLOAD_ROLES[form][0]).toBe('clothing')
        continue
      }
      expect(FORM_UPLOAD_ROLES[form][0], `form=${form}`).toBe('product')
    }
  })

  it('每个角色都有文案，供没有 uploadLabels 的工具兜底', () => {
    for (const role of ROLES) {
      expect(ROLE_LABELS[role]?.label, `role=${role}`).toBeTruthy()
      expect(ROLE_LABELS[role]?.description, `role=${role}`).toBeTruthy()
    }
  })

  it('兜底用到的角色都能在 ROLE_LABELS 里查到文案', () => {
    for (const form of FORMS) {
      for (const role of FORM_UPLOAD_ROLES[form]) {
        expect(ROLE_LABELS[role], `form=${form} role=${role}`).toBeDefined()
      }
    }
  })
})

describe('电商工具必填字段校验', () => {
  it('空字符串和空多选都会被视为未填写', () => {
    expect(isCommerceFieldValueFilled({ key: 'x', type: 'text', label: '文本' }, '  ')).toBe(false)
    expect(isCommerceFieldValueFilled({ key: 'x', type: 'chips', label: '选项' }, [])).toBe(false)
    expect(isCommerceFieldValueFilled({ key: 'x', type: 'text', label: '文本' }, '已填写')).toBe(true)
  })

  it('只返回缺少的必填项，选填项不阻塞提交', () => {
    const missing = missingRequiredCommerceFields(
      [
        { key: 'style', type: 'chips', label: '风格', required: true },
        { key: 'note', type: 'textarea', label: '备注', required: false },
      ],
      { style: [], note: '' },
    )
    expect(missing).toEqual(['风格'])
  })
})
