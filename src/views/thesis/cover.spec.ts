import { describe, expect, it } from 'vitest'
import { Packer } from 'docx'
import { unzipSync, strFromU8 } from 'fflate'

/**
 * 封面与摘要页。
 *
 * 这两块是「格式合规」的直接体现：国内学校的送审清单里，封面字段和
 * 「中文摘要 / 关键词 / Abstract / Key words」都是硬性项，缺一项就退回重交。
 * 所以测试断言的是**文档里真的有这些内容**，而不是「函数没抛异常」。
 *
 * 同样必须解压 zip 再看 XML：docx 是 deflate 压缩的，直接搜字符串永远搜不到。
 */
import { buildFullTextDocument, buildOutlineDocument } from './docx-export'
import { COVER_TEMPLATES, findCoverTemplate, isLowResolution } from './cover-templates'
import type { CoverFields } from './cover-templates'
import type { ThesisOutlineNode } from '@/api/thesis'

const meta = {
  topic: '基于大语言模型的金融舆情分析系统',
  tierLabel: '本科在读 · 三级大纲',
  discipline: '工学',
  major: '软件工程',
  targetWords: 8000,
}

const fields: CoverFields = {
  school: '示例大学',
  college: '计算机科学与技术学院',
  major: '软件工程',
  title: '基于大语言模型的金融舆情分析系统',
  subtitle: '——以某平台为例',
  author: '张三',
  studentId: '2022010101',
  supervisor: '李四 教授',
  date: '2026 年 6 月',
  degree: '本科毕业论文',
}

const partOf = (buffer: Buffer, name: string): string => {
  const files = unzipSync(new Uint8Array(buffer))
  const entry = files[name]
  return entry ? strFromU8(entry) : ''
}

const docXml = (buffer: Buffer) => partOf(buffer, 'word/document.xml')

const baseResult = {
  topic: meta.topic,
  model: 'deepseek-v4.1-flash',
  wordCount: 8000,
  references: [],
  sections: [
    { title: '第一章 绪论', content: '研究背景。' },
    { title: '参考文献', content: '（无）' },
  ],
  abstractZh: '针对金融舆情研判滞后的问题，本文构建了基于大语言模型的分析系统。',
  keywordsZh: '大语言模型；金融舆情；情感分析',
  abstractEn: 'To address the lag in financial sentiment analysis, this paper builds a system.',
  keywordsEn: 'large language model; financial sentiment',
}

describe('封面模板', () => {
  it('每套模板都能产出文档且带上全部填写字段', async () => {
    for (const template of COVER_TEMPLATES) {
      const document = buildFullTextDocument(baseResult, meta, {
        templateId: template.id,
        fields,
      })
      const buffer = await Packer.toBuffer(document)
      const body = docXml(buffer)

      // 校名、题名、作者、学号、导师、时间一个都不能少
      for (const value of ['示例大学', '张三', '2022010101', '李四', '2026 年 6 月']) {
        expect(body, `${template.id} 缺少「${value}」`).toContain(value)
      }
      // 题名在所有模板里都必须出现
      expect(body, `${template.id} 缺少题名`).toContain('金融舆情分析系统')
    }
  })

  it('留空的字段整行不输出，不留「学号：」式的空标签', async () => {
    const document = buildFullTextDocument(baseResult, meta, {
      templateId: 'classic',
      fields: { ...fields, studentId: '', supervisor: '', subtitle: '' },
    })
    const body = docXml(await Packer.toBuffer(document))
    expect(body).not.toContain('学　　号')
    expect(body).not.toContain('指导教师')
    // 填了的内容仍在
    expect(body).toContain('张三')
  })

  it('封面页没有页码，正文页码从 1 重新开始', async () => {
    const document = buildFullTextDocument(baseResult, meta, {
      templateId: 'classic',
      fields,
    })
    const buffer = await Packer.toBuffer(document)
    const body = docXml(buffer)

    // 三节：封面 / 摘要 / 正文 —— 分节是让页码各算各的唯一办法
    const sectionBreaks = body.match(/<w:sectPr/g) ?? []
    expect(sectionBreaks.length).toBe(3)
    // 正文节显式从 1 开始
    expect(body).toMatch(/w:pgNumType[^/]*w:start="1"/)
  })

  it('未知模板 id 回落到经典封面而不是报错', () => {
    expect(findCoverTemplate('不存在的模板').id).toBe('classic')
    expect(findCoverTemplate(null).id).toBe('classic')
    expect(findCoverTemplate(undefined).id).toBe('classic')
  })
})

describe('摘要页', () => {
  it('中文摘要、关键词、英文摘要、Key words 都在文档里', async () => {
    const document = buildFullTextDocument(baseResult, meta, null)
    const body = docXml(await Packer.toBuffer(document))

    expect(body).toContain('摘　　要')
    expect(body).toContain('针对金融舆情研判滞后的问题')
    expect(body).toContain('关键词')
    expect(body).toContain('大语言模型；金融舆情；情感分析')
    expect(body).toContain('Abstract')
    expect(body).toContain('To address the lag in financial sentiment analysis')
    expect(body).toContain('Key words')
    expect(body).toContain('large language model; financial sentiment')
  })

  it('摘要排在目录之前（送审格式的固定顺序）', async () => {
    const document = buildFullTextDocument(baseResult, meta, null)
    const body = docXml(await Packer.toBuffer(document))
    // 关键词出现在目录域标志之前，说明摘要页确实在前面
    expect(body.indexOf('大语言模型；金融舆情')).toBeLessThan(body.indexOf('TOC'))
  })

  it('没有摘要时导出照常成功，不产出空白页', async () => {
    // 旧稿件（功能上线前生成）与摘要失败的情形都走这条路径
    const legacy = { ...baseResult, abstractZh: '', keywordsZh: '', abstractEn: '', keywordsEn: '' }
    const document = buildFullTextDocument(legacy, meta, null)
    const buffer = await Packer.toBuffer(document)
    const body = docXml(buffer)

    expect(body).not.toContain('摘　　要')
    expect(body).not.toContain('Key words')
    // 正文仍然齐全：摘要缺失不该影响交付
    expect(body).toContain('第一章 绪论')
    expect(body).toContain('TOC')
    // 只有正文一节（封面与摘要都不存在）
    expect((body.match(/<w:sectPr/g) ?? []).length).toBe(1)
  })
})

describe('旧稿件的摘要兼容', () => {
  /**
   * 真实故障的回归锁。
   *
   * 摘要字段是后加的，功能上线前存进库里的全文 JSON 里没有这些键，
   * Jackson 反序列化后 JSON 里是 `"abstractZh": null`。客户端如果直接
   * `null.split(...)` 或 `null.trim()`，阅读器会整页白屏 —— 而且是**打开旧稿件才触发**，
   * 新生成的稿件永远测不出来。
   */
  it('四个字段全是 null 时导出仍然正常，不产生摘要页', async () => {
    const legacy = {
      ...baseResult,
      abstractZh: null,
      keywordsZh: null,
      abstractEn: null,
      keywordsEn: null,
    }
    const document = buildFullTextDocument(legacy, meta, null)
    const buffer = await Packer.toBuffer(document)
    const body = docXml(buffer)

    expect(body).not.toContain('摘　　要')
    expect(body).not.toContain('Key words')
    expect(body).toContain('第一章 绪论')
  })

  it('只有中文摘要、英文为 null 时，只出中文页', async () => {
    const partial = {
      ...baseResult,
      abstractZh: '本文给出一个方法。',
      keywordsZh: '方法；验证',
      abstractEn: null,
      keywordsEn: null,
    }
    const body = docXml(await Packer.toBuffer(buildFullTextDocument(partial, meta, null)))

    expect(body).toContain('摘　　要')
    expect(body).toContain('本文给出一个方法。')
    expect(body).not.toContain('Key words')
  })
})

describe('大纲导出', () => {
  it('也能带封面，且大纲标题不被封面影响', async () => {
    const nodes: ThesisOutlineNode[] = [
      { id: 'a', title: '第一章 绪论', level: 1, children: [] },
    ]
    const document = buildOutlineDocument(nodes, meta, new Map(), {
      templateId: 'minimal',
      fields,
    })
    const body = docXml(await Packer.toBuffer(document))
    expect(body).toContain('示例大学')
    expect(body).toContain('第一章 绪论')
    expect((body.match(/<w:sectPr/g) ?? []).length).toBe(2)
  })
})
/**
 * 本地上传封面
 * ============
 *
 * 学校给的是 Word/PDF 模板时，最可靠的用法是「截成图、整页贴进去」——
 * 自拟版式一定和原稿有出入，交上去照样退回。
 *
 * 这一组的断言都围绕一个风险：**贴图这条路容易把封面撑成两页**。
 * 图片高度等于页面高度时，Word 的行高取整会把它顶到第二页，
 * 结果是封面第一页只有图的上半截、第二页一片空白 —— 打印出来直接作废。
 */
describe('本地上传的封面图', () => {
  /** 造一张最小的合法 PNG（1×1 透明像素），只为走通 docx 的图片路径 */
  const TINY_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

  const image = (width: number, height: number) => ({
    dataUrl: TINY_PNG,
    width,
    height,
    name: 'school-cover.png',
  })

  const withImage = (width: number, height: number) =>
    buildFullTextDocument(baseResult, meta, { templateId: 'upload', fields, image: image(width, height) })

  it('图片进文档，且只占正文之前的那一节', async () => {
    const body = docXml(await Packer.toBuffer(withImage(1240, 1754)))
    expect(body).toContain('<w:drawing>')
    expect((body.match(/<w:sectPr/g) ?? []).length).toBe(3)
    // 图片必须在摘要之前（第一条 sectPr 之前）
    expect(body.indexOf('<w:drawing>')).toBeLessThan(body.indexOf('摘　　要'))
  })

  it('图片被塞进 word/media，扩展名与 data URL 一致', async () => {
    const files = unzipSync(new Uint8Array(await Packer.toBuffer(withImage(1240, 1754))))
    const media = Object.keys(files).filter((name) => name.startsWith('word/media/'))
    expect(media).toHaveLength(1)
    expect(media[0]).toContain('.png')
  })

  it('竖版 A4 比例的图铺满整页，左右不留页边距', async () => {
    const body = docXml(await Packer.toBuffer(withImage(1240, 1754)))
    // 第一个 pgMar 属于封面节，四边必须为 0：学校封面图自带边框，
    // 再套 3.17cm 页边距会被缩成中间一小块
    const firstMargin = /<w:pgMar[^/]*\/>/.exec(body)?.[0] ?? ''
    expect(firstMargin).toContain('w:top="0"')
    expect(firstMargin).toContain('w:left="0"')
    // 摘要与正文仍用正常页边距
    const allMargins = body.match(/<w:pgMar[^/]*\/>/g) ?? []
    expect(allMargins.some((margin) => margin.includes('w:left="1800"'))).toBe(true)
  })

  it('高度贴到 A4 但留余量，避免被顶到第二页', async () => {
    const body = docXml(await Packer.toBuffer(withImage(1240, 1754)))
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(body)
    expect(extent).not.toBeNull()
    const heightPx = Number(extent![2]) / 9525
    // A4 高 16838 twip ≈ 1122px；必须小于它，否则分页
    expect(heightPx).toBeLessThan(1122)
    expect(heightPx).toBeGreaterThan(1100)
  })

  it('横版图按宽度收，不会被拉变形', async () => {
    const body = docXml(await Packer.toBuffer(withImage(2000, 1000)))
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(body)
    const width = Number(extent![1]) / 9525
    const height = Number(extent![2]) / 9525
    // 原图 2:1，缩放后仍应是 2:1
    expect(Math.abs(width / height - 2)).toBeLessThan(0.02)
    expect(width).toBeLessThanOrEqual(794)
  })

  it('上传封面时不写「由 xxx 生成」那行（图上压字不能交）', async () => {
    const body = docXml(await Packer.toBuffer(withImage(1240, 1754)))
    expect(body).not.toContain('由 deepseek-v4.1-flash 生成')
  })

  it('大纲导出同样支持上传封面', async () => {
    const nodes: ThesisOutlineNode[] = [{ id: 'a', title: '第一章 绪论', level: 1, children: [] }]
    const document = buildOutlineDocument(nodes, meta, new Map(), {
      templateId: 'upload',
      fields,
      image: image(1240, 1754),
    })
    const body = docXml(await Packer.toBuffer(document))
    expect(body).toContain('<w:drawing>')
    expect(body).toContain('第一章 绪论')
  })

  it('低分辨率图会被标出来（屏幕上截图印出来发虚）', () => {
    expect(isLowResolution(image(800, 1000))).toBe(true)
    expect(isLowResolution(image(1240, 1754))).toBe(false)
  })
})
