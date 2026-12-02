/**
 * 真正的 .docx 导出
 * =================
 *
 * 之前用「HTML 塞进 .doc」的做法：Word 能打开，但那是 Word 的兼容模式，
 * 字体、首行缩进、行距在 WPS 与 Word 之间会飘，上传到学校系统时也常被判为
 * 「非标准 docx」。学生卡住的从来不是「生成不出来」，而是「格式不对被退回」。
 *
 * 这里换成 OOXML 真文档，一次解决四件事：
 *
 *  1. **页面设置**：A4、上下 2.54cm / 左右 3.17cm（Word 中文默认），正文小四宋体。
 *  2. **标题层级**：一级/二级/三级用中文学位论文惯例（黑体三号 / 黑体四号 / 黑体小四）。
 *  3. **自动目录**：插 TOC 域，打开后在 Word 里按 F9 即可生成 —— 我们自己算页码
 *     是靠不住的（不同机器字体度量不同），交给 Word 是正确的做法。
 *  4. **页码**：页脚居中页码，正文从 1 开始。
 *
 * 另外代码围栏用等宽字体 + 保留空白，避免建表语句被折行吃掉缩进。
 */

import {
  AlignmentType,
  Document,
  Footer,
  HeadingLevel,
  NumberFormat,
  PageNumber,
  Packer,
  Paragraph,
  SectionType,
  Table,
  TableOfContents,
  TextRun,
  convertInchesToTwip,
  type ISectionOptions,
} from 'docx'

import type { ThesisOutlineNode } from '@/api/thesis'
import { estimatePageNumbers } from 'docx/layout'
import {
  buildUploadedCover,
  findCoverTemplate,
  type CoverFields,
  type CoverImage,
} from './cover-templates'

/** 与页面设置一致：A4 宽 11906 twip、高 16838 twip，左右各留 3.17cm。 */
const PAGE_WIDTH_TWIPS = 11906
const PAGE_HEIGHT_TWIPS = 16838
const MARGIN_LR_TWIPS = convertInchesToTwip(1.25)
const MARGIN_TB_TWIPS = convertInchesToTwip(1)

/** 中文排版常用字号（半磅值）：小二 36 / 三号 32 / 小三 30 / 四号 28 / 小四 24 / 五号 21 */
const SIZE_SANHAO = 32
const SIZE_SIHAO = 28
const SIZE_XIAOSI = 24
const SIZE_WUHAO = 21

const FONT_HEITI = '黑体'
const FONT_SONGTI = '宋体'
const FONT_MONO = 'Consolas'

export interface ExportMeta {
  topic: string
  tierLabel: string
  discipline: string
  major: string
  targetWords: number
}

export interface FullTextExportInput {
  topic: string
  sections: Array<{ title: string; content: string }>
  references: Array<{ index: number; citation: string; doi: string }>
  wordCount: number
  model: string
  /**
   * 大纲树（生成全文时用的那一份）。
   *
   * **目录能不能出二级标题，全看这个字段。** 正文里的小节标题是模型照抄大纲的**裸短语**
   * （如「研究背景与意义」），后端提示词明确要求它「不要自己加 1.1 这类编号」——
   * 因为模型自己编号会重复、会漏节。所以导出时必须回头查大纲，才知道正文里某一行
   * 到底是小节标题还是普通段落。没有大纲时退化为原行为（只能识别带编号的 `1.1 xxx`）。
   */
  outline?: ThesisOutlineNode[]
  /**
   * 中英文摘要与关键词。
   *
   * 允许整体缺失（`undefined` 或 `null`）：功能上线前的旧稿件、以及摘要那次调用失败的稿件里
   * 都没有它们，导出时必须能正常出文档（少一页摘要，不是报错）。
   */
  abstractZh?: string | null
  keywordsZh?: string | null
  abstractEn?: string | null
  keywordsEn?: string | null
}

/**
 * 封面选项。
 *
 * `fields` 里的题目、专业等通常与表单重叠，但**刻意不自动填充**：封面上的
 * 「学院」往往比表单里的「专业」高一级，指导教师、学号表单里根本没有；
 * 由用户在封面弹窗里自己确认一遍，比猜错再让用户去 Word 里改要省事。
 */
export interface CoverOptions {
  templateId: string
  fields: CoverFields
  /**
   * 用户上传的封面图（学校官方封面截图/扫描件）。
   *
   * 给了它就走「整页图片」那条路，忽略 `templateId` 与 `fields` 的排版 ——
   * 学校明确要求套用它的封面时，任何自拟版式都会被打回，此时只该忠实贴图。
   */
  image?: CoverImage | null
}

/* ------------------------------------------------------------------ */
/* 段落工厂                                                            */
/* ------------------------------------------------------------------ */

/** 论文大标题：黑体三号居中，与封面区分开（封面不在本文件内）。 */
function titleParagraph(topic: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 240, after: 240, line: 360 },
    children: [
      new TextRun({ text: topic, bold: true, size: SIZE_SANHAO, font: FONT_HEITI }),
    ],
  })
}

/** 署名信息行：小五宋体灰色居中，不参与目录。 */
function metaParagraph(text: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 120 },
    children: [new TextRun({ text, size: SIZE_WUHAO, font: FONT_SONGTI, color: '666666' })],
  })
}

/**
 * 目录页的页首标题。
 *
 * 刻意**不用** Heading 样式：目录域是 `\o "1-3"`（只收 Heading1–3），
 * 若把「目录」本身做成 Heading1，它会变成目录里的第一条（「目录 2」），
 * 任何学校的模板都不会这么排。普通段落 + 手工字号既排得对，也保证不被收录。
 *
 * 字号字体与摘要页的「摘　　要」保持一致（黑体三号居中）：两个前置页的标题
 * 若一粗一细、一大一小，装订后一眼就能看出来。
 */
function tocHeading(text: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after: 240, line: 360 },
    children: [new TextRun({ text, size: SIZE_SANHAO, font: FONT_HEITI, bold: true })],
  })
}

/**
 * 一级标题。
 *
 * 用内置 `Heading1` 而不是手调字号，这样 Word 的导航窗格和 TOC 域才认得出层级 ——
 * 目录条目靠 `outlineLevel` 收集，纯样式加粗的段落不会出现在目录里。
 */
function headingParagraph(text: string, level: 1 | 2 | 3): Paragraph {
  const map = {
    1: { heading: HeadingLevel.HEADING_1, size: SIZE_SANHAO, indent: 0 },
    2: { heading: HeadingLevel.HEADING_2, size: SIZE_SIHAO, indent: 0 },
    3: { heading: HeadingLevel.HEADING_3, size: SIZE_XIAOSI, indent: 0 },
  } as const
  const conf = map[level]
  return new Paragraph({
    heading: conf.heading,
    spacing: { before: level === 1 ? 320 : 240, after: 160, line: 360 },
    indent: { left: conf.indent },
    children: [
      new TextRun({ text, bold: true, size: conf.size, font: FONT_HEITI }),
    ],
  })
}

/** 正文段落：小四宋体，首行缩进两字，1.5 倍行距。 */
function bodyParagraph(text: string): Paragraph {
  return new Paragraph({
    spacing: { after: 80, line: 360 },
    indent: { firstLine: convertInchesToTwip(0.29) },
    children: [new TextRun({ text, size: SIZE_XIAOSI, font: FONT_SONGTI })],
  })
}

/** 参考文献条目：五号宋体，悬挂缩进，便于看出编号对齐。 */
function referenceParagraph(text: string): Paragraph {
  return new Paragraph({
    spacing: { after: 60, line: 300 },
    indent: { left: convertInchesToTwip(0.3), hanging: convertInchesToTwip(0.3) },
    children: [new TextRun({ text, size: SIZE_WUHAO, font: FONT_SONGTI })],
  })
}

/**
 * 代码块：等宽字体 + 逐行独立段落。
 *
 * Word 不接受带 `\n` 的单个 run —— 换行会被吞掉，整段代码挤成一行。所以按行拆成
 * 多个 Paragraph，并用保留空白的段落样式，缩进才不会丢。
 */
function codeParagraphs(code: string, language: string): Paragraph[] {
  const out: Paragraph[] = []
  if (language) {
    out.push(
      new Paragraph({
        spacing: { before: 80, after: 40 },
        children: [
          new TextRun({ text: language, size: SIZE_WUHAO, font: FONT_SONGTI, color: '888888' }),
        ],
      }),
    )
  }
  for (const line of code.split('\n')) {
    out.push(
      new Paragraph({
        spacing: { after: 0, line: 260 },
        shading: { fill: 'F7F7F7' },
        children: [
          new TextRun({
            text: line.length ? line : ' ',
            size: SIZE_WUHAO,
            font: FONT_MONO,
          }),
        ],
      }),
    )
  }
  return out
}

/* ------------------------------------------------------------------ */
/* 正文铺排                                                            */
/* ------------------------------------------------------------------ */

/**
 * 正文里的小节标题。
 *
 * 模型写正文时经常把小节标题写成 Markdown（`## 1.1 研究背景`）或纯文本（`1.1 研究背景`）。
 * 一律当正文段落输出的话，导出的文档目录里只有章、没有节，而且正文会出现字面的 `##`。
 * 这里识别两种形态并提升成 Heading2/3，让目录层级完整。
 *
 * 判据刻意收紧：必须以「数字.数字」开头（可带 1–3 层），或者以 `#` 开头。
 * 放宽到「短句 + 有编号」会把正文里的「2. 方法如下」也当成标题。
 */
const SECTION_HEADING = /^(#{1,3})\s+(.+)$|^(\d+(?:\.\d+){0,2})\s+(\S.{0,48})$/

/** 把一行文本识别成小节标题，识别不出返回 null。 */
export function detectSectionHeading(line: string): { text: string; level: 2 | 3 } | null {
  const trimmed = line.trim()
  // 标题不会太长，也不会以句号收尾 —— 这两条要放在正则之前，
  // 否则「1.1 本文在已有研究的基础上……结果。」这种带编号的正文句子会被当成标题。
  if (!trimmed || trimmed.length > 40) return null
  // 标题里不会出现句读标点。长度判据单独不够用：「1.1 本文在已有研究的基础上进一步提出
  // 了一个全新的分析框架并给出了实验验证结果」既没有句号也不到 40 字，只能靠标点区分。
  if (/[。；;，,、]/.test(trimmed)) return null

  const markdown = /^(#{1,3})\s+(.+)$/.exec(trimmed)
  if (markdown) {
    // `#` 在正文里通常表示节，按二/三级处理（章由 section.title 承担）
    const level = (markdown[1] ?? '').length >= 3 ? 3 : 2
    return { text: (markdown[2] ?? '').trim(), level }
  }

  // 纯文本编号：1.1 / 1.1.1，后面跟标题而非句子
  const numbered = /^(\d+(?:\.\d+){0,2})[\s、.]\s*(\S.{0,48})$/.exec(trimmed)
  if (numbered) {
    const depth = (numbered[1] ?? '').split('.').length
    // 1.1 → 二级；1.1.1 → 三级；单层 1 不提升（那是正文里的列举）
    if (depth >= 2) {
      return { text: trimmed, level: depth >= 3 ? 3 : 2 }
    }
  }
  return null
}

/**
 * 一节正文的排版上下文。
 *
 * `headings` 是这一章在小节树里的位置信息：小节标题 → 编号（`1.1`）与层级。
 * 导出时用它把正文里的**裸标题**认出来 —— 这是目录能出二级条目的前提。
 */
export interface SectionContext {
  /** 大纲里这一章的小节，按出现顺序；`level` 是 2 或 3 */
  headings: Array<{ title: string; level: 2 | 3; number: string }>
}

/** 把大纲的一章展开成「标题 → 编号 / 层级」的查找表。 */
export function sectionContextOf(
  chapter: ThesisOutlineNode | undefined,
  chapterNumber: number,
): SectionContext {
  const headings: SectionContext['headings'] = []
  if (!chapter?.children?.length) return { headings }

  chapter.children.forEach((section, index) => {
    const number = `${chapterNumber}.${index + 1}`
    headings.push({ title: section.title.trim(), level: 2, number })
    section.children?.forEach((sub, subIndex) => {
      headings.push({ title: sub.title.trim(), level: 3, number: `${number}.${subIndex + 1}` })
    })
  })
  return { headings }
}

/**
 * 判断一行是不是大纲里的某个小节标题。
 *
 * <p><b>为什么需要这个函数。</b>后端提示词明确要求模型「小节标题照抄结构、不要加 1.1 编号」，
 * 而此前的识别逻辑（{@link detectSectionHeading}）要求标题必须带编号或 `#`。两条规则
 * 互相打架，结果就是：正文里每一节的小节标题都被当成普通段落排版，导出的目录里
 * 只有章、没有节 —— 学生拿到文档还得自己一条条加。</p>
 *
 * <p>匹配刻意严格（去空格后全等，或模型多写了个句号/冒号），不做模糊包含：
 * 「研究背景」是标题、「研究背景与意义在当前阶段的具体表现」是正文句子，
 * 用「包含」判断会把后者也当成标题，正文被切成碎片。</p>
 */
/**
 * 把一行/一个大纲标题剥成「裸标题」：去掉井号、列表符、`1.1` 编号与尾部标点。
 *
 * 大纲标题可能自带编号（`1.1 研究背景`），模型有时又给标题补个句号或把它写成
 * `- 技术可行性` 的列表项；比对前统一剥掉，否则同一节两种写法只认得出一种。
 */
function bareTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^[#\s]+/, '')
    .replace(/^[-—·•]\s*/, '')
    .replace(/^\d+(?:\.\d+)*[\s、.]*/, '')
    .replace(/[。：:.\s]+$/, '')
    .trim()
}

export function matchOutlineHeading(
  line: string,
  context: SectionContext,
): { text: string; level: 2 | 3; number: string } | null {
  if (!context.headings.length) return null
  const trimmed = line.trim()
  // 标题不会太长；长行一定是正文
  if (!trimmed || trimmed.length > 40) return null
  const normalized = bareTitle(trimmed)
  if (!normalized) return null

  const hit = context.headings.find((heading) => bareTitle(heading.title) === normalized)
  if (!hit) return null
  return { text: `${hit.number} ${normalized}`, level: hit.level, number: hit.number }
}

/**
 * 标题与正文被模型挤在同一行时的分界符。
 *
 * 实测最常见的形态是「技术可行性。系统面向……」，也有用冒号或逗号的。
 * **必须紧跟标点才算**：只判断「行首等于某个标题」会把
 * 「研究背景与意义在当前阶段的具体表现……」也认成标题（标题是「研究背景与意义」），
 * 正文会被切成碎片。
 */
const HEADING_BODY_SEPARATOR = /^[。；;，,：:]/

/**
 * 把「标题。正文……」这样的一行拆成标题与正文。
 *
 * <p>与 {@link matchOutlineHeading} 互补：那个只认整行是标题的情况，这个兜住
 * 标题后紧跟正文的写法。之所以两头都要做，是因为旧稿件已经按老提示词生成了 —
 * 光改提示词只能修新稿件，学生手里那些已生成的稿子还是会导出成没有三级标题的目录。</p>
 *
 * <p>匹配按标题长度从长到短试，避免「技术可行性」抢在「技术可行性分析」前面命中。</p>
 */
export function splitLeadingHeading(
  line: string,
  context: SectionContext,
): { heading: SectionContext['headings'][number]; rest: string } | null {
  if (!context.headings.length) return null
  const trimmed = line.trim()
  // 标题最多 20 来字，太短的行没有拆分价值
  if (trimmed.length < 4) return null

  const ordered = [...context.headings].sort((a, b) => b.title.length - a.title.length)
  for (const heading of ordered) {
    const title = bareTitle(heading.title)
    if (!title || !trimmed.startsWith(title)) continue
    const rest = trimmed.slice(title.length).trim()
    if (!HEADING_BODY_SEPARATOR.test(rest)) continue
    return { heading, rest: rest.replace(HEADING_BODY_SEPARATOR, '').trim() }
  }
  return null
}

/** 把一节正文拆成段落，代码围栏单独成块。 */
export function sectionParagraphs(content: string, context?: SectionContext): Paragraph[] {
  const out: Paragraph[] = []
  const fence = /```([^\n`]*)\n?([\s\S]*?)```/g
  let cursor = 0
  let match: RegExpExecArray | null

  const pushText = (raw: string) => {
    for (const block of raw.split(/\n{2,}/).map((line) => line.trim()).filter(Boolean)) {
      // 一个 block 可能是多行（标题 + 紧跟的正文），逐行判断
      const lines = block.split('\n')
      for (const line of lines) {
        // 先按大纲匹配裸标题：这是二级条目能进目录的关键路径，优先于编号识别
        const fromOutline = context ? matchOutlineHeading(line, context) : null
        if (fromOutline) {
          out.push(headingParagraph(fromOutline.text, fromOutline.level))
          continue
        }
        // 标题被模型挤进了正文首句（「技术可行性。系统面向……」）：拆开后照样进目录
        const split = context ? splitLeadingHeading(line, context) : null
        if (split) {
          const { heading, rest } = split
          out.push(headingParagraph(`${heading.number} ${bareTitle(heading.title)}`, heading.level))
          if (rest) out.push(bodyParagraph(rest))
          continue
        }
        const heading = detectSectionHeading(line)
        if (heading) {
          out.push(headingParagraph(heading.text, heading.level))
        } else if (line.trim()) {
          out.push(bodyParagraph(line.trim()))
        }
      }
    }
  }

  while ((match = fence.exec(content)) !== null) {
    pushText(content.slice(cursor, match.index))
    out.push(...codeParagraphs((match[2] ?? '').replace(/\s+$/, ''), (match[1] ?? '').trim()))
    cursor = match.index + match[0].length
  }
  pushText(content.slice(cursor))
  return out
}

/**
 * 全文导出用的一节：标题 + 段落，参考文献特殊处理。
 *
 * 正文里可能出现 `1.1 研究背景` 这类小节标题，它们混在纯文本里，靠正则识别后
 * 提升成 Heading2/3，否则导出的目录只有章、没有节，学生还得手动加。
 */
function sectionToParagraphs(
  section: { title: string; content: string },
  references: FullTextExportInput['references'],
  context?: SectionContext,
): Paragraph[] {
  const out: Paragraph[] = [headingParagraph(section.title, 1)]

  if (section.title.includes('参考文献') && references.length) {
    for (const reference of references) {
      out.push(referenceParagraph(`[${reference.index}] ${reference.citation}`))
    }
    return out
  }

  for (const paragraph of sectionParagraphs(section.content, context)) {
    out.push(paragraph)
  }
  return out
}

/**
 * 找出这一节对应大纲里的哪一章。
 *
 * <p>正文的 section.title 与大纲顶层标题理论上逐字相同，但模型偶尔会让服务端标题
 * 与大纲略有出入（尾部多空格、或把「第一章」写成「第 1 章」）。这里先精确匹配，
 * 再退到「去掉所有空白与数字后比较」—— 匹配不上就不给上下文，
 * 那一章的二级标题会缺失，但不会张冠李戴把别的章的标题树套上去。</p>
 */
function findChapter(outline: ThesisOutlineNode[] | undefined, title: string) {
  if (!outline?.length) return null
  const exact = outline.find((node) => node.title.trim() === title.trim())
  if (exact) return exact
  const loose = (value: string) => value.replace(/[\s　]/g, '').replace(/[0-9]/g, '')
  return outline.find((node) => loose(node.title) === loose(title)) ?? null
}

/* ------------------------------------------------------------------ */
/* 摘要页                                                              */
/* ------------------------------------------------------------------ */

/** 摘要页的标题：「摘 要」两个字中间空格是国内模板的通行写法。 */
function abstractHeading(text: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    // 用 Heading1 是为了让「摘要」也进目录 —— 多数学校的目录里确实有这一条
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 0, after: 240, line: 360 },
    children: [new TextRun({ text, size: SIZE_SANHAO, font: FONT_HEITI, bold: true })],
  })
}

/**
 * 关键词行。
 *
 * 关键词标签加粗、内容用正文样式 —— 与摘要正文同字号，符合模板惯例。
 * 关键词为空时整行不输出：导出一个「关键词：」后面空空如也，比不导出更显眼。
 */
function keywordsParagraph(label: string, keywords: string): Paragraph | null {
  const value = (keywords ?? '').trim()
  if (!value) return null
  // 中文标签用全角冒号，英文标签（Key words）必须用半角 + 空格：
  // 英文摘要里出现「Key words：xxx」全角冒号，是国内模板审查会指出的格式问题。
  const separator = /[A-Za-z]/.test(label) ? ': ' : '：'
  return new Paragraph({
    spacing: { before: 200, after: 120, line: 360 },
    children: [
      new TextRun({ text: `${label}${separator}`, size: SIZE_XIAOSI, font: FONT_HEITI, bold: true }),
      new TextRun({ text: value, size: SIZE_XIAOSI, font: FONT_SONGTI }),
    ],
  })
}

/**
 * 摘要正文段落。
 *
 * 摘要是一段连续文字，但模型偶尔会给出换行分段（尤其英文摘要）。这里保留换行、
 * 每行一个段落，首行缩进照旧 —— 强行合并成一段会让长摘要在页面上密密麻麻。
 */
function abstractBody(text: string): Paragraph[] {
  const value = (text ?? '').trim()
  if (!value) return []
  return value
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        new Paragraph({
          spacing: { after: 120, line: 360 },
          indent: { firstLine: convertInchesToTwip(0.29) },
          children: [new TextRun({ text: line, size: SIZE_XIAOSI, font: FONT_SONGTI })],
        }),
    )
}

/** 中文摘要页：标题 + 正文 + 关键词。四项全空时返回空数组（不产出空白页）。 */
function chineseAbstractPage(input: FullTextExportInput): Paragraph[] {
  const keywords = keywordsParagraph('关键词', input.keywordsZh ?? '')
  if (!input.abstractZh?.trim() && !keywords) return []
  return [
    abstractHeading('摘　　要'),
    ...abstractBody(input.abstractZh ?? ''),
    ...compactParagraphs([keywords]),
  ]
}

/** 英文摘要页：标题 + 正文 + Key words。 */
function englishAbstractPage(input: FullTextExportInput): Paragraph[] {
  const keywords = keywordsParagraph('Key words', input.keywordsEn ?? '')
  if (!input.abstractEn?.trim() && !keywords) return []
  return [
    abstractHeading('Abstract'),
    ...abstractBody(input.abstractEn ?? ''),
    ...compactParagraphs([keywords]),
  ]
}

function compactParagraphs(items: Array<Paragraph | null>): Paragraph[] {
  return items.filter((item): item is Paragraph => item !== null)
}

/* ------------------------------------------------------------------ */
/* 文档构造                                                            */
/* ------------------------------------------------------------------ */

/** 页面属性：封面、摘要、正文共用同一套 A4 版面，只有页码规则不同。 */
const pageProperties = {
  size: { width: PAGE_WIDTH_TWIPS, height: PAGE_HEIGHT_TWIPS },
  margin: {
    top: MARGIN_TB_TWIPS,
    bottom: MARGIN_TB_TWIPS,
    left: MARGIN_LR_TWIPS,
    right: MARGIN_LR_TWIPS,
  },
}

/**
 * 上传封面那一节的页面属性：A4 但**四边零页边距**。
 *
 * <p>普通正文留 3.17cm 页边距是给文字的；学校封面图本身已经把校名、边框画在纸边附近，
 * 再套一层页边距会被缩成中间一小块，四边一圈白，交上去一眼就不对。
 * 只对「上传封面」这一节放开页边距，后面的摘要与正文仍用 {@link pageProperties}。</p>
 */
const coverPageProperties = {
  size: { width: PAGE_WIDTH_TWIPS, height: PAGE_HEIGHT_TWIPS },
  margin: { top: 0, bottom: 0, left: 0, right: 0 },
}

/** 居中页码页脚，正文各节共用。 */
function pageFooter(): Footer {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ children: [PageNumber.CURRENT], size: SIZE_WUHAO, font: FONT_SONGTI }),
        ],
      }),
    ],
  })
}

/**
 * 求段落里所有文本 run 拼起来的实际文字。
 *
 * <p><b>不能用 `JSON.stringify(p).match(/"text":.../)`。</b>docx 9.x 的段落对象没有
 * `text` 键 —— 文字藏在 `rootKey: "w:t"` 的节点里（形如
 * `{"rootKey":"w:t","root":[{...},"实际文字"]}`）。按 `"text"` 去找永远匹配不到，
 * 于是每个段落都被判成「没有文字」。</p>
 *
 * <p>这个错误曾让封面上的生成来源提示从句尾飘到「指导教师」和「日期」之间：
 * 判断函数一路跳过所有段落、最后撞到信息表（Table）就返回，插在了表格后面。</p>
 */
function textOf(child: Paragraph | Table): string {
  const collected: string[] = []
  const walk = (node: unknown): void => {
    if (node === null || node === undefined) return
    if (typeof node === 'string') {
      collected.push(node)
      return
    }
    if (Array.isArray(node)) {
      // `w:t` 的 root 是 [_attr, "文字"]，字符串会被上面那条接住
      node.forEach(walk)
      return
    }
    if (typeof node === 'object') {
      Object.values(node as Record<string, unknown>).forEach(walk)
    }
  }
  walk(child)
  return collected.join('')
}

/** 最后一个「含实际文字」的元素下标；全空时返回 -1。 */
function findLastContentIndex(children: Array<Paragraph | Table>): number {
  for (let i = children.length - 1; i >= 0; i -= 1) {
    const child = children[i]
    // noUncheckedIndexedAccess 下 children[i] 带 undefined；循环条件已保证 i 有效
    if (!child) continue
    if (child instanceof Table) return i
    if (textOf(child).trim().length > 0) return i
  }
  return -1
}

/**
 * 构造全文 .docx。
 *
 * 拆出来单独一个函数是为了可测：测试只断言「文档对象里有哪些段落/样式」，
 * 不需要 DOM、不需要真的写文件。
 */
export function buildFullTextDocument(
  result: FullTextExportInput,
  meta: ExportMeta,
  cover?: CoverOptions | null,
): Document {
  /*
   * 文档拆成三节，而不是一个 section 塞满。
   *
   * 原因只有一个：**页码**。学校的格式要求是「封面不编页码、摘要起用阿拉伯数字」，
   * 而一个 section 只有一个 pageNumbers 设置。分成三节后：
   *   - 封面节：无页脚（连页码都不显示）；
   *   - 摘要节：起页码 1，罗马数字（多数模板要求摘要用 I、II，正文重新从 1 开始）；
   *   - 正文节：重新从 1 开始，阿拉伯数字。
   * 若把摘要和正文并成一节，正文第一页会是「3」而不是「1」，学生还得手动改分节符。
   */
  const sections: ISectionOptions[] = []

  if (cover) {
    /*
     * 两条路：用户上传了学校封面图 → 整页贴图；否则按选中的模板排版。
     *
     * 贴图那条路**不加**「由 xxx 生成」那行小字：图片已经占满整页，
     * 再加一行要么把图挤到下一页、要么压在图上，两种都不能交。
     * 用户既然选择套用学校原版封面，就该是一张干净的图。
     */
    if (cover.image) {
      sections.push({
        properties: {
          page: { ...coverPageProperties, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } },
          type: SectionType.NEXT_PAGE,
        },
        footers: { default: new Footer({ children: [new Paragraph({ children: [] })] }) },
        children: buildUploadedCover(cover.image),
      })
    } else {
      const template = findCoverTemplate(cover.templateId)
      /*
       * AI 生成来源写在封面最下方（一行浅灰小字），而不是正文首页。
       *
       * 放封面的理由：封面本来就是学生自己整理的扉页，这行说明在它上面不干扰正文；
       * 而正文首页会被装订进论文，写一行「由某模型生成」既不合规范、学生还得手动删。
       * 不选封面时（用户勾掉「插入封面页」）这一行就不出现 —— 那是用户明确要一份
       * 干净草稿的情形，不该再塞说明进去。
       *
       * **位置有坑**：docx 把本节的 `sectPr` 写在该节**最后一个段落**的 pPr 里。
       * 模板末尾本来就是几个收尾空行；若把提示段直接 push 到最末，sectPr 会落在
       * 倒数第二个段落上，于是这一行成了下一节（摘要页）的第一个段落 ——
       * 表现是「由 xxx 生成」跑到摘要页顶部，而不是封面底部。
       * 所以这里把提示插在「最后一个有文字的内容之后、收尾空行之前」。
       */
      const coverChildren = template.build(cover.fields)
      const notice = new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 0 },
        children: [
          new TextRun({
            text: `全文约 ${result.wordCount.toLocaleString()} 字 · 由 ${result.model} 生成`,
            size: SIZE_WUHAO,
            font: FONT_SONGTI,
            color: '999999',
          }),
        ],
      })
      const lastContent = findLastContentIndex(coverChildren)
      coverChildren.splice(lastContent + 1, 0, notice)

      sections.push({
        properties: { page: pageProperties, type: SectionType.NEXT_PAGE },
        // 封面页不带页脚：给一个空 Footer，而不是不写 footers ——
        // 不写会继承上一节的页脚，封面就会出现页码。
        footers: { default: new Footer({ children: [new Paragraph({ children: [] })] }) },
        children: coverChildren,
      })
    }
  }

  const chinesePages = chineseAbstractPage(result)
  const englishPages = englishAbstractPage(result)
  const abstractChildren: Paragraph[] = [...chinesePages]
  // 中英文摘要各自起一页：两个摘要挤在同一页，英文那半会被中文的段落挤到下一页中间
  if (chinesePages.length && englishPages.length) {
    abstractChildren.push(new Paragraph({ pageBreakBefore: true, children: [] }))
  }
  abstractChildren.push(...englishPages)

  if (abstractChildren.length) {
    sections.push({
      properties: {
        page: { ...pageProperties, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } },
        type: SectionType.NEXT_PAGE,
      },
      footers: { default: pageFooter() },
      children: abstractChildren,
    })
  }

  /*
   * 目录页只留「目录」两个字。
   *
   * 原先这里先是论文题名（黑体三号），再一行「本科在读 · 计算机 / 软件工程 ·
   * 目标字数 3000 字」，目录条目直接接在下面 —— 于是目录页顶部挂着一整个大标题，
   * 看起来像把封面又排了一遍，而且那两行都不属于论文的正式结构。
   *
   * 题名与目标字数都是**草稿期**的辅助信息：题名在封面已有，目标字数只在
   * 生成前有意义。目录页从任何模板看都应该是「目录」两个字起头，下接条目。
   *
   * 唯一例外是用户明确不要封面时：那时全文没有任何位置出现题目，
   * 补一行题名当草稿抬头，否则一份没有标题的论文连自己都认不出是哪篇。
   */
  const body: Array<Paragraph | TableOfContents> = []
  if (!cover) {
    body.push(titleParagraph(result.topic))
  }
  body.push(
    tocHeading('目录'),
    // 目录：收 1-3 级标题（章 + 节 + 目）。
    // hyperlink 让条目可点击跳转；页码由 document 的 pageNumbers 估算器写入，
    // 打开文档就是现成页码，不必按 F9 —— 见下面 new Document({ pageNumbers }).
    new TableOfContents('目录', { hyperlink: true, headingStyleRange: '1-3' }),
    new Paragraph({
      pageBreakBefore: true,
      children: [],
    }),
  )

  // 章序号只数正文章（参考文献、致谢不算），用于生成 1.1 / 2.3 这类小节编号
  let chapterNumber = 0
  for (const section of result.sections) {
    const chapter = findChapter(result.outline, section.title)
    const isBody = Boolean(chapter)
    if (isBody) chapterNumber += 1
    const context = isBody ? sectionContextOf(chapter ?? undefined, chapterNumber) : undefined
    body.push(...sectionToParagraphs(section, result.references, context))
  }

  sections.push({
    properties: {
      page: { ...pageProperties, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } },
      type: SectionType.NEXT_PAGE,
    },
    footers: { default: pageFooter() },
    children: body,
  })

  return new Document({
    creator: '边界AI 论文助手',
    title: result.topic,
    /*
     * 学位层次与专业写进文件属性，不写进正文。
     *
     * 这些信息原先排成目录页顶部的一行灰字（「本科在读 · 工学 / 软件工程 ·
     * 目标字数 3000 字」），既不属于论文结构，又会在目录页顶部占掉两行。
     * 但完全丢掉也可惜 —— 存进 Word 的「文件 → 属性」里，
     * 老师收到一堆重名文档时还能看属性区分是谁的哪一篇。
     */
    description: `${meta.tierLabel} · ${meta.discipline} / ${meta.major} · 目标字数 ${meta.targetWords.toLocaleString()} 字 · 由论文助手生成的全文`,
    /*
     * 让库在打包时把目录页码算出来写死，而不是留空等 Word 按 F9。
     *
     * 为什么值得做：目录域默认是「需要更新」状态，学生打开文档看到的是空页码或
     * 上一次的旧页码；大多数人不知道要按 F9（甚至不知道可以按），于是交上去的目录
     * 是空白的。`estimatePageNumbers` 会按 Word 的排版规则把每一页走过一遍，
     * 把页码写进目录条目里 —— 打开即见正确页码。
     *
     * 代价是要多算一遍版面（几百页的稿子多几百毫秒），换掉「学生手动更新域」这一步，
     * 这个交换很值。它算不准时（遇到它排不了的元素）会把该条目留空，
     * 而不是写一个错的数字 —— 留空的话学生按 F9 仍能补齐。
     */
    pageNumbers: estimatePageNumbers,
    sections,
  })
}

/**
 * 构造大纲 .docx：只有标题树，不留正文位置。
 *
 * 大纲的用途是「先看结构再决定写不写」，所以不插目录 —— 大纲本身就是目录。
 */
export function buildOutlineDocument(
  nodes: ThesisOutlineNode[],
  meta: ExportMeta,
  numbers: Map<string, string>,
  cover?: CoverOptions | null,
): Document {
  const children: Paragraph[] = [
    titleParagraph(meta.topic),
    metaParagraph(
      `${meta.tierLabel} · ${meta.discipline} / ${meta.major} · 目标字数 ${meta.targetWords.toLocaleString()} 字`,
    ),
    metaParagraph('论文大纲（自动编号）'),
  ]

  const visit = (list: ThesisOutlineNode[]) => {
    for (const node of list) {
      const level = Math.min(3, Math.max(1, node.level)) as 1 | 2 | 3
      // 顶层标题里已经写了「第一章」，不再重复编号
      const prefix = node.level === 1 ? '' : `${numbers.get(node.id) ?? ''} `
      children.push(headingParagraph(`${prefix}${node.title}`, level))
      visit(node.children)
    }
  }
  visit(nodes)

  const body: ISectionOptions = {
    properties: { page: pageProperties, type: SectionType.NEXT_PAGE },
    children,
  }

  const sections: ISectionOptions[] = []
  if (cover) {
    // 大纲（开题报告）同样要交封面，所以封面逻辑与全文共用同一套模板。
    // 上传的封面图在这里同样支持：开题报告套用学校原版封面的需求一模一样。
    sections.push({
      properties: cover.image
        ? { page: { ...coverPageProperties }, type: SectionType.NEXT_PAGE }
        : { page: pageProperties, type: SectionType.NEXT_PAGE },
      footers: { default: new Footer({ children: [new Paragraph({ children: [] })] }) },
      children: cover.image
        ? buildUploadedCover(cover.image)
        : findCoverTemplate(cover.templateId).build(cover.fields),
    })
  }
  sections.push(body)

  return new Document({
    creator: '边界AI 论文助手',
    title: meta.topic,
    sections,
  })
}

/* ------------------------------------------------------------------ */
/* 下载                                                                */
/* ------------------------------------------------------------------ */

/**
 * 把文档打包成 Blob 并触发浏览器下载。
 *
 * 参数不叫 `document` —— 那会遮蔽全局 `document`，TS 会把它推导成 `docx` 的
 * `File` 类型，`createElement` 自然找不到。
 */
export async function downloadDocx(file: Document, fileName: string): Promise<void> {
  const blob = await Packer.toBlob(file)
  const url = URL.createObjectURL(blob)
  const anchor = globalThis.document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  globalThis.document.body.appendChild(anchor)
  anchor.click()
  globalThis.document.body.removeChild(anchor)
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 2000)
}