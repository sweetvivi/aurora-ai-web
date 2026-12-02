import { describe, expect, it } from 'vitest'
import { Packer } from 'docx'
import { unzipSync, strFromU8 } from 'fflate'

/**
 * 全文导出：验证拿到的是一份**真正的 .docx**（OOXML zip），而不是 HTML 改名。
 *
 * 之前这里断言的是拼出来的 HTML 片段（`<pre class="code">` 之类）。那种做法的问题
 * 不在于断言写错，而在于被测的东西本身就不对：Word 打开 .doc 兼容模式会让字体和
 * 首行缩进飘掉。所以测试也一起改成对文件本体断言。
 *
 * .docx 是 zip，里面的 XML 是 deflate 压缩过的，所以不能直接 `buffer.toString()`
 * 搜字符串 —— 必须解压出 `word/document.xml` 再查。`fflate` 是 docx 自带的依赖，
 * 不额外引入包。
 */
import {
  buildFullTextDocument,
  buildOutlineDocument,
  detectSectionHeading,
  sectionParagraphs,
  type ExportMeta,
} from './docx-export'
import type { ThesisOutlineNode } from '@/api/thesis'

const meta: ExportMeta = {
  topic: '基于深度学习的短视频推荐算法优化',
  tierLabel: '本科在读 · 三级大纲',
  discipline: '工学',
  major: '软件工程',
  targetWords: 8000,
}

/** docx 本质是 zip，开头必须是 PK\x03\x04。 */
const isZip = (buffer: Buffer) =>
  buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b

/** 取出 docx 里指定部件的 XML 文本。 */
const partOf = (buffer: Buffer, name: string): string => {
  const files = unzipSync(new Uint8Array(buffer))
  const entry = files[name]
  return entry ? strFromU8(entry) : ''
}

const docXml = (buffer: Buffer) => partOf(buffer, 'word/document.xml')

describe('buildFullTextDocument', () => {
  it('产出的是一份 zip 格式的 docx，而不是 HTML', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'deepseek-v4.1-flash',
        wordCount: 8000,
        references: [],
        sections: [{ title: '第一章 绪论', content: '研究背景。' }],
      },
      meta,
    )
    const buffer = await Packer.toBuffer(document)
    expect(isZip(buffer)).toBe(true)
    // 老实现是 <html xmlns:o=...>，OOXML 里不可能出现；出现说明又回到 HTML 伪装了
    expect(docXml(buffer)).not.toContain('<html xmlns:o=')
    expect(docXml(buffer)).toContain('w:document')
  })

  it('文档里带目录域与页码，正文段落保留首行缩进', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'stub',
        wordCount: 100,
        references: [],
        sections: [{ title: '第一章 绪论', content: '第一段。\n\n第二段。' }],
      },
      meta,
    )
    const buffer = await Packer.toBuffer(document)
    const body = docXml(buffer)
    // TOC 域标志：Word 认这个才会生成目录并支持 F9 刷新
    expect(body).toContain('TOC')
    // 正文首行缩进（twip 值由 convertInchesToTwip(0.29) 得出，约 418）
    expect(body).toMatch(/w:firstLine="\d+"/)
    // 页码域在页脚部件里
    expect(partOf(buffer, 'word/footer1.xml')).toContain('PAGE')
  })

  it('参考文献按编号逐条输出，不参与正文拆段', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'stub',
        wordCount: 100,
        references: [
          { index: 1, citation: '张三. 舆情分析[J]. 计算机学报, 2024.', doi: '10.1/x' },
          { index: 2, citation: '李四. 推荐系统[M]. 北京: 科学出版社, 2023.', doi: '10.1/y' },
        ],
        sections: [{ title: '参考文献', content: '（无）' }],
      },
      meta,
    )
    const buffer = await Packer.toBuffer(document)
    const body = docXml(buffer)
    expect(body).toContain('[1] 张三')
    // 参考文献的占位正文不该被当成正文段落输出
    expect(body).not.toContain('（无）')
  })
})

describe('sectionParagraphs', () => {
  it('代码围栏被拆成逐行段落，缩进得以保留', () => {
    const paragraphs = sectionParagraphs(
      '一、数据模型设计\n\n```sql\ncreate table t_user (\n  id bigint primary key\n);\n```\n\n说明段落。',
    )
    // 段落对象无法直接读文本，转成 JSON 检查内容与数量
    const json = JSON.stringify(paragraphs)
    expect(json).toContain('create table t_user (')
    // 关键：带两个空格缩进的那一行必须独立存在，否则 Word 里会被折成一行
    expect(json).toContain('  id bigint primary key')
    expect(json).toContain('说明段落。')
    expect(paragraphs.length).toBeGreaterThanOrEqual(6)
  })

  it('没有代码围栏时只按空行拆段', () => {
    const paragraphs = sectionParagraphs('第一段。\n\n第二段。')
    expect(paragraphs).toHaveLength(2)
    expect(JSON.stringify(paragraphs)).toContain('第一段。')
  })
})

describe('detectSectionHeading', () => {
  it('识别 Markdown 与纯文本编号的小节标题', () => {
    expect(detectSectionHeading('## 1.1 研究背景')).toEqual({ text: '1.1 研究背景', level: 2 })
    expect(detectSectionHeading('### 1.1.1 现实背景')).toEqual({ text: '1.1.1 现实背景', level: 3 })
    expect(detectSectionHeading('1.1 研究背景')).toEqual({ text: '1.1 研究背景', level: 2 })
    expect(detectSectionHeading('2.3.1 数据来源')).toEqual({ text: '2.3.1 数据来源', level: 3 })
  })

  it('不把正文里的单层编号或长句当成标题', () => {
    // 「2. 方法如下」是正文列举，不是小节标题
    expect(detectSectionHeading('2. 方法如下')).toBeNull()
    // 带句读的长句：有编号但明显是正文
    expect(
      detectSectionHeading('1.1 本文在已有研究的基础上，进一步提出了全新的分析框架'),
    ).toBeNull()
    // 以句号收尾
    expect(detectSectionHeading('1.2 实验结果表明该方法有效。')).toBeNull()
    expect(detectSectionHeading('金融市场的信息传播结构发生了变化。')).toBeNull()
    expect(detectSectionHeading('')).toBeNull()
  })
})

describe('buildOutlineDocument', () => {
  it('按层级输出标题，并跳过顶层重复编号', async () => {
    const nodes: ThesisOutlineNode[] = [
      {
        id: 'a',
        title: '第一章 绪论',
        level: 1,
        children: [{ id: 'b', title: '研究背景', level: 2, children: [] }],
      },
    ]
    const document = buildOutlineDocument(nodes, meta, new Map([['b', '1.1']]))
    const buffer = await Packer.toBuffer(document)
    const body = docXml(buffer)
    expect(isZip(buffer)).toBe(true)
    expect(body).toContain('第一章 绪论')
    // 二级标题带编号，一级不重复加「第一章」
    expect(body).toContain('1.1 研究背景')
    expect(body).not.toContain('1 第一章 绪论')
  })
})