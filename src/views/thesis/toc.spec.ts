import { describe, expect, it } from 'vitest'
import { Packer } from 'docx'
import { unzipSync, strFromU8 } from 'fflate'

/**
 * 目录结构与二级标题。
 *
 * <p>这一组测试锁的是一个**真实交付缺陷**：正文里的小节标题是裸短语
 * （「研究背景与意义」），因为后端提示词明确要求模型「不要自己加 1.1 这类编号」
 * —— 模型自己编号会重复、会漏节。而旧的导出逻辑只在「行首有编号或 #」时
 * 才把一行当成标题，于是每一节的小节标题都被排成普通段落，
 * 导出的目录**只有章、没有节**，学生还得自己一条条加。</p>
 *
 * <p>所以测试的核心断言是：给定大纲，正文里的裸标题必须变成 Heading2/3，
 * 并且在目录域覆盖的层级范围内（1-3）。</p>
 */
import {
  buildFullTextDocument,
  matchOutlineHeading,
  sectionContextOf,
  sectionParagraphs,
} from './docx-export'
import type { ThesisOutlineNode } from '@/api/thesis'

const meta = {
  topic: '基于大语言模型的金融舆情分析系统',
  tierLabel: '本科在读 · 三级大纲',
  discipline: '工学',
  major: '软件工程',
  targetWords: 8000,
}

/** 两章的大纲：第一章 2 节，第二章 1 节带 1 个三级目。 */
const outline: ThesisOutlineNode[] = [
  {
    id: 'c1',
    title: '第一章 绪论',
    level: 1,
    children: [
      { id: 's11', title: '研究背景与意义', level: 2, children: [] },
      { id: 's12', title: '国内外研究现状', level: 2, children: [] },
    ],
  },
  {
    id: 'c2',
    title: '第二章 关键技术',
    level: 1,
    children: [
      {
        id: 's21',
        title: '大语言模型',
        level: 2,
        children: [{ id: 's211', title: '提示词工程', level: 3, children: [] }],
      },
    ],
  },
]

/** 正文：小节标题是裸短语（模型照抄大纲、不带编号），这是真机实测的形状。 */
const sections = [
  {
    title: '第一章 绪论',
    content:
      '研究背景与意义\n\n金融舆情信息分散，人工研判滞后。\n\n国内外研究现状\n\n已有研究多集中于算法效果验证。',
  },
  {
    title: '第二章 关键技术',
    content:
      '大语言模型\n\n大语言模型以自回归方式生成文本。\n\n提示词工程\n\n通过结构化提示约束输出格式。',
  },
]

const partOf = (buffer: Buffer, name: string): string => {
  const files = unzipSync(new Uint8Array(buffer))
  const entry = files[name]
  return entry ? strFromU8(entry) : ''
}
const docXml = (buffer: Buffer) => partOf(buffer, 'word/document.xml')

describe('matchOutlineHeading', () => {
  const context = sectionContextOf(outline[0], 1)

  it('认出裸标题并补上 x.y 编号', () => {
    expect(matchOutlineHeading('研究背景与意义', context)).toEqual({
      text: '1.1 研究背景与意义',
      level: 2,
      number: '1.1',
    })
    expect(matchOutlineHeading('国内外研究现状', context)).toEqual({
      text: '1.2 国内外研究现状',
      level: 2,
      number: '1.2',
    })
  })

  it('容忍模型在标题后补句号或冒号', () => {
    expect(matchOutlineHeading('研究背景与意义。', context)?.number).toBe('1.1')
    expect(matchOutlineHeading('研究背景与意义：', context)?.number).toBe('1.1')
    // 模型偶尔仍自带编号，也要认出来（且不重复编号）
    expect(matchOutlineHeading('1.1 研究背景与意义', context)).toEqual({
      text: '1.1 研究背景与意义',
      level: 2,
      number: '1.1',
    })
  })

  it('不把正文句子当标题', () => {
    // 含同一批词但是句子 —— 必须走普通段落，否则正文会被切成碎片
    expect(
      matchOutlineHeading('研究背景与意义在当前阶段的具体表现值得讨论。', context),
    ).toBeNull()
    // 长行一律不是标题
    expect(matchOutlineHeading('金融舆情信息分散在财经门户与社交平台之间并且噪声很大', context)).toBeNull()
    expect(matchOutlineHeading('', context)).toBeNull()
  })

  it('没有大纲时什么也不认', () => {
    expect(matchOutlineHeading('研究背景与意义', { headings: [] })).toBeNull()
  })
})

describe('sectionContextOf', () => {
  it('按章序号生成二级与三级编号', () => {
    const second = sectionContextOf(outline[1], 2)
    expect(second.headings).toEqual([
      { title: '大语言模型', level: 2, number: '2.1' },
      { title: '提示词工程', level: 3, number: '2.1.1' },
    ])
  })

  it('章没有子节点时返回空上下文', () => {
    expect(sectionContextOf(undefined, 1).headings).toEqual([])
    expect(sectionContextOf({ id: 'x', title: '第一章', level: 1, children: [] }, 1).headings).toEqual([])
  })
})

describe('sectionParagraphs 的标题提升', () => {
  it('裸标题被提升成标题段落，正文仍是正文', () => {
    // 索引取值在 TS 的 noUncheckedIndexedAccess 下是可选类型，显式断言掉
    const paragraphs = sectionParagraphs(sections[0]!.content, sectionContextOf(outline[0], 1))
    const json = JSON.stringify(paragraphs)
    expect(json).toContain('1.1 研究背景与意义')
    expect(json).toContain('1.2 国内外研究现状')
    // 两个标题 + 两段正文
    expect(paragraphs).toHaveLength(4)
  })

  it('不给上下文时保持旧行为（裸标题当正文）', () => {
    const paragraphs = sectionParagraphs(sections[0]!.content)
    const json = JSON.stringify(paragraphs)
    // 没有编号可算，也就不该凭空造出「1.1」
    expect(json).not.toContain('1.1 研究背景与意义')
    expect(paragraphs).toHaveLength(4)
  })
})

describe('导出文档的目录结构', () => {
  it('目录域覆盖 1-3 级，且正文里的二级/三级标题真的用 Heading2/3', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'stub',
        wordCount: 100,
        references: [],
        sections,
        outline,
      },
      meta,
      null,
    )
    const body = docXml(await Packer.toBuffer(document))

    // \o "1-3"：目录收集 1-3 级标题
    expect(body).toContain('TOC')
    expect(body).toMatch(/1-3/)
    // 二级与三级标题的段落样式必须真的是 Heading2 / Heading3，
    // 否则标题文字在文档里也不会被目录域收集到
    expect(body).toContain('Heading2')
    expect(body).toContain('1.1 研究背景与意义')
    expect(body).toContain('2.1 大语言模型')
  })

  it('目录条目带页码：pageNumbers 估算器把数字写进域结果', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'stub',
        wordCount: 100,
        references: [],
        sections,
        outline,
      },
      meta,
      null,
    )
    const body = docXml(await Packer.toBuffer(document))

    // 目录域由 begin / instrText / separate / 结果 / end 组成。
    // 有页码时域结果里会出现 PAGEREF 或数字文本；这里断言「域里带页码指示」
    expect(body).toContain('PAGEREF')
    // 打开提示不应该再要求用户按 F9 —— 页码是导出时算好的
    expect(body.toLowerCase()).not.toContain('按 f9')
  })

  it('没有大纲时仍能导出，只是目录里没有节', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'stub',
        wordCount: 100,
        references: [],
        sections,
        // 刻意不给 outline：模拟旧数据 / 调用方漏传
      },
      meta,
      null,
    )
    const body = docXml(await Packer.toBuffer(document))
    expect(body).toContain('TOC')
    expect(body).toContain('第一章 绪论')
    // 裸标题保持正文形态，不产生假的 1.1
    expect(body).not.toContain('1.1 研究背景与意义')
  })
})

describe('关键词行的标点', () => {
  /*
   * 中文标签用全角冒号、英文标签必须用半角「: 」。
   * 英文摘要里写成「Key words：xxx」是国内模板审查会指出的格式问题，
   * 而两者的排版代码是同一条，所以只能按标签内容区分。
   */
  const base = {
    topic: meta.topic,
    model: 'm',
    wordCount: 100,
    references: [],
    sections: [{ title: '第一章 绪论', content: '正文。' }],
    abstractZh: '中文摘要。',
    keywordsZh: '甲；乙',
    abstractEn: 'English body.',
    keywordsEn: 'a; b',
  }

  it('中文用全角冒号，英文用半角冒号', async () => {
    const body = docXml(await Packer.toBuffer(buildFullTextDocument(base, meta, null)))
    // 标签与关键词是两个独立 TextRun，XML 里不连续，所以要分开断言
    expect(body).toContain('关键词：')
    expect(body).toContain('Key words: ')
    expect(body).not.toContain('Key words：')
    expect(body).toContain('甲；乙')
    expect(body).toContain('a; b')
  })
})

describe('AI 提示的位置', () => {
  const fields = {
    school: '示例大学',
    college: '计算机学院',
    major: '软件工程',
    title: meta.topic,
    subtitle: '',
    author: '张三',
    studentId: '2022010101',
    supervisor: '李四',
    date: '2026 年 6 月',
    degree: '本科毕业论文',
  }

  it('带封面时「由 xxx 生成」出现在封面页最底部', async () => {
    const document = buildFullTextDocument(
      {
        topic: meta.topic,
        model: 'deepseek-v4.1-flash',
        wordCount: 8000,
        references: [],
        sections,
        outline,
        // 必须有摘要，否则文档里没有「摘　　要」这个参照点
        abstractZh: '中文摘要。',
        keywordsZh: '甲；乙',
        abstractEn: 'Abstract body.',
        keywordsEn: 'a; b',
      },
      meta,
      { templateId: 'classic', fields },
    )
    const body = docXml(await Packer.toBuffer(document))
    expect(body).toContain('由 deepseek-v4.1-flash 生成')

    const aiNoticeAt = body.indexOf('由 deepseek-v4.1-flash 生成')
    const abstractAt = body.indexOf('摘　　要')
    const dateAt = body.indexOf('2026 年 6 月')

    /*
     * 判据用「语义位置」而不是 sectPr 的字符下标。
     *
     * 踩过的坑：最初断言 `indexOf('<w:sectPr')` 在提示之后，结果一直失败 ——
     * 因为分节符是该节**最后一个段落**的 pPr 子元素，同一段落里 sectPr 排在文字
     * 之前，于是「提示 < sectPr」永远不成立，哪怕它明明在封面里。
     * 换成「提示在摘要页标题之前」就与实现细节无关了。
     */
    expect(aiNoticeAt).toBeGreaterThan(-1)
    expect(abstractAt).toBeGreaterThan(-1)
    expect(aiNoticeAt).toBeLessThan(abstractAt)

    // 而且是封面最底：晚于日期行，不该夹在信息表和日期之间
    expect(dateAt).toBeGreaterThan(-1)
    expect(aiNoticeAt).toBeGreaterThan(dateAt)
  })

  it('不插封面时这句话不出现（用户要的是干净草稿）', async () => {
    const document = buildFullTextDocument(
      { topic: meta.topic, model: 'deepseek-v4.1-flash', wordCount: 8000, references: [], sections, outline },
      meta,
      null,
    )
    const body = docXml(await Packer.toBuffer(document))
    expect(body).not.toContain('由 deepseek-v4.1-flash 生成')
  })
})

describe('目录页的页首', () => {
  /*
   * 目录页顶部曾经排着论文题名（黑体三号）和一行
   * 「本科在读 · 工学 / 软件工程 · 目标字数 8000 字」，条目直接接在下面。
   *
   * 两行都不属于论文的正式结构：题名在封面已有，目标字数只在生成前有意义。
   * 目录页应当只以「目录」二字起头。
   */
  const fields = {
    school: '示例大学',
    college: '计算机学院',
    major: '软件工程',
    title: meta.topic,
    subtitle: '',
    author: '张三',
    studentId: '2022010101',
    supervisor: '李四',
    date: '2026 年 6 月',
    degree: '本科毕业论文',
  }

  const input = {
    topic: meta.topic,
    model: 'm',
    wordCount: 100,
    references: [],
    sections,
    outline,
    abstractZh: '中文摘要。',
    keywordsZh: '甲；乙',
    abstractEn: 'English body.',
    keywordsEn: 'a; b',
  }

  /**
   * 抽「目录页顶部」的文本节点：上一节结束之后、TOC 域之前。
   *
   * <p>这里有个坑：`sectPr` 写在该节**最后一个段落**的 `pPr` 里，而 `pPr` 在
   * 段落文字之前 —— 所以不能从 `</w:sectPr>` 直接切，那样会把上一节末尾的
   * 「Key words: a; b」也算进来（实测就是这么错的）。要切到这个段落的
   * `</w:p>` 之后。</p>
   */
  function tocLeadTexts(body: string): string[] {
    const tocAt = body.indexOf('TOC')
    const sectAt = body.lastIndexOf('<w:sectPr', tocAt)
    const sectionEnd = body.indexOf('</w:sectPr>', sectAt)
    const paragraphEnd = body.indexOf('</w:p>', sectionEnd) + '</w:p>'.length
    return [...body.slice(paragraphEnd, tocAt).matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(
      (match) => match[1] ?? '',
    )
  }

  it('带封面时目录页顶部只有「目录」二字', async () => {
    const body = docXml(
      await Packer.toBuffer(buildFullTextDocument(input, meta, { templateId: 'classic', fields })),
    )
    expect(tocLeadTexts(body)).toEqual(['目录'])
  })

  it('目录页不再复述题名（题名只在封面出现一次）', async () => {
    const body = docXml(
      await Packer.toBuffer(buildFullTextDocument(input, meta, { templateId: 'classic', fields })),
    )
    const titleRuns = [...body.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].filter(
      (match) => match[1] === meta.topic,
    )
    expect(titleRuns).toHaveLength(1)
  })

  it('「目录」是普通段落而不是 Heading，否则它会被自己的目录收录', async () => {
    const body = docXml(
      await Packer.toBuffer(buildFullTextDocument(input, meta, { templateId: 'classic', fields })),
    )
    const lead = body.slice(
      body.indexOf('</w:p>', body.indexOf('</w:sectPr>', body.lastIndexOf('<w:sectPr', body.indexOf('TOC')))),
      body.indexOf('TOC'),
    )
    expect(lead).toContain('目录')
    expect(lead).not.toContain('Heading')
  })

  it('不插封面时保留题名当草稿抬头（否则全文看不到题目）', async () => {
    const body = docXml(await Packer.toBuffer(buildFullTextDocument(input, meta, null)))
    expect(tocLeadTexts(body)).toEqual([meta.topic, '目录'])
  })
})