/**
 * 封面模板
 * ========
 *
 * 国内论文交稿普遍要求使用**学校指定的封面**：校名、学院、专业、学号、指导教师、
 * 完成时间都是必填项，缺一项就可能被退回。此前我们的导出直接从「论文题目」开始，
 * 学生只能自己拿 Word 手动排一个封面 —— 而手动排版正是他们最不擅长的部分。
 *
 * 这里给 5 套通用封面，不涉及 AI，纯排版。它们不是要冒充某个学校的官方模板，
 * 而是把**结构件**做对：该有的字段都在该在的位置、字号符合惯例、A4 版面留白合理。
 * 学生拿到后通常只需要替换校名与校徽，或把学校官方模板的字段搬过来。
 *
 * 每套模板的差异只在排版风格（标题位置、装饰线、字体），字段是同一组 ——
 * 这样界面上「换模板」只是换样子，用户填过的内容不会丢。
 */

import {
  AlignmentType,
  BorderStyle,
  ImageRun,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  convertInchesToTwip,
} from 'docx'

/** 封面上要填的字段。全部可选：留空的字段整行不输出，避免出现「学号：」后面一片空白。 */
export interface CoverFields {
  /** 学校名称，如「XX大学」 */
  school: string
  /** 学院，如「计算机科学与技术学院」 */
  college: string
  /** 专业，如「软件工程」 */
  major: string
  /** 论文题目 */
  title: string
  /** 副标题（可选），如「——以某平台为例」 */
  subtitle: string
  /** 作者姓名 */
  author: string
  /** 学号 */
  studentId: string
  /** 指导教师 */
  supervisor: string
  /** 完成时间，如「2026 年 6 月」 */
  date: string
  /** 学历层次文案，如「本科毕业论文」 */
  degree: string
}

/** 一套封面模板的定义。`build` 只负责产出段落，页面设置由 docx-export 统一给。 */
export interface CoverTemplate {
  id: string
  name: string
  /** 一句话说明风格，显示在模板卡片下方 */
  hint: string
  build: (fields: CoverFields) => Array<Paragraph | Table>
}

const FONT_HEITI = '黑体'
const FONT_SONGTI = '宋体'
/** 楷体在封面里常用于题名，Word / WPS 都自带。 */
const FONT_KAITI = '楷体'

/** 半磅字号：初号 84 / 小初 72 / 一号 52 / 二号 44 / 小二 36 / 三号 32 / 小三 30 / 四号 28 / 小四 24 / 五号 21 */
const SIZE_CHUHAO = 84
const SIZE_YIHAO = 52
const SIZE_ERHAO = 44
const SIZE_XIAOER = 36
const SIZE_SANHAO = 32
const SIZE_SIHAO = 28
const SIZE_XIAOSI = 24

/** 空行：用段落推进纵向位置，比算式 margin 更接近 Word 里「敲回车」的直觉。 */
const blank = (size = SIZE_XIAOSI, count = 1): Paragraph[] =>
  Array.from({ length: count }, () => new Paragraph({
    spacing: { after: 0, line: 360 },
    children: [new TextRun({ text: '', size })],
  }))

/** 居中一行。空值直接不输出 —— 版面里留一个「学号：」比整行缺失更难看。 */
function centered(
  text: string,
  options: { size?: number; font?: string; bold?: boolean; after?: number; spacing?: number } = {},
): Paragraph | null {
  const value = (text ?? '').trim()
  if (!value) return null
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: options.after ?? 120, line: options.spacing ?? 360 },
    children: [
      new TextRun({
        text: value,
        size: options.size ?? SIZE_SIHAO,
        font: options.font ?? FONT_SONGTI,
        bold: options.bold ?? false,
      }),
    ],
  })
}

/** 一行「标签：值」，标签用固定宽度靠右，值靠左，形成整齐的两列。 */
function labelled(label: string, value: string, size = SIZE_SIHAO): TableRow | null {
  const text = (value ?? '').trim()
  if (!text) return null
  const cell = (content: string, align: (typeof AlignmentType)[keyof typeof AlignmentType], bold = false) =>
    new TableCell({
      width: { size: 50, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      },
      children: [
        new Paragraph({
          alignment: align,
          spacing: { after: 60, line: 360 },
          children: [new TextRun({ text: content, size, font: FONT_SONGTI, bold })],
        }),
      ],
    })

  return new TableRow({
    children: [
      // 标签右对齐贴近中线，值左对齐从「教师」「学号」这些字之后开始，视觉上是一列对齐
      cell(`${label}：`, AlignmentType.RIGHT),
      // 值下方加一条下划线式的横线，贴近手填封面的样子；用下划线字符比表格边框更稳
      cell(` ${text}`, AlignmentType.LEFT, true),
    ],
  })
}

/** 把若干「标签：值」组成一张无边框两列表格，纵向居中排布。 */
function infoTable(rows: Array<TableRow | null>): Table[] {
  const kept = rows.filter((row): row is TableRow => row !== null)
  if (!kept.length) return []
  return [
    new Table({
      width: { size: 70, type: WidthType.PERCENTAGE },
      alignment: AlignmentType.CENTER,
      rows: kept,
    }),
  ]
}

/** 一条横线：用段落下边框实现，比表格更轻量。 */
function rule(color = '000000', size = 6): Paragraph {
  return new Paragraph({
    spacing: { before: 120, after: 120 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size, color },
    },
    children: [new TextRun({ text: '', size: SIZE_XIAOSI })],
  })
}

/** 统一收集，顺手滤掉 null（字段留空时那些行不输出）。 */
function compact(items: Array<Paragraph | Table | null>): Array<Paragraph | Table> {
  return items.filter((item): item is Paragraph | Table => item !== null)
}

/* ------------------------------------------------------------------ */
/* 模板一：经典学位论文封面（校名在上、题目居中、信息表在下）              */
/* ------------------------------------------------------------------ */

const classic: CoverTemplate = {
  id: 'classic',
  name: '经典学位封面',
  hint: '校名居中 + 论文题目 + 信息表，最通用的一版',
  build: (fields) => [
    ...blank(SIZE_YIHAO, 1),
    ...compact([
      centered(fields.school, { size: SIZE_YIHAO, font: FONT_HEITI, bold: true, after: 300 }),
      centered(fields.degree || '毕业论文', { size: SIZE_ERHAO, font: FONT_HEITI, after: 200 }),
    ]),
    ...blank(SIZE_XIAOER, 3),
    ...compact([
      centered(fields.title, { size: SIZE_XIAOER, font: FONT_HEITI, bold: true, after: 160, spacing: 420 }),
      centered(fields.subtitle, { size: SIZE_SANHAO, font: FONT_KAITI, after: 200 }),
    ]),
    ...blank(SIZE_XIAOER, 4),
    ...infoTable([
      labelled('学　　院', fields.college),
      labelled('专　　业', fields.major),
      labelled('学生姓名', fields.author),
      labelled('学　　号', fields.studentId),
      labelled('指导教师', fields.supervisor),
    ]),
    ...blank(SIZE_SIHAO, 3),
    ...compact([centered(fields.date, { size: SIZE_SIHAO, font: FONT_SONGTI })]),
  ],
}

/* ------------------------------------------------------------------ */
/* 模板二：简约横线版（题名上下各一条线，信息紧凑）                      */
/* ------------------------------------------------------------------ */

const minimal: CoverTemplate = {
  id: 'minimal',
  name: '简约横线版',
  hint: '题名上下加横线，版面干净，适合打印后装订',
  build: (fields) => [
    ...blank(SIZE_ERHAO, 2),
    ...compact([
      centered(fields.school, { size: SIZE_ERHAO, font: FONT_HEITI, bold: true, after: 120 }),
      centered(fields.college, { size: SIZE_SANHAO, font: FONT_SONGTI, after: 200 }),
    ]),
    rule(),
    ...blank(SIZE_SANHAO, 1),
    ...compact([
      centered(fields.title, { size: SIZE_XIAOER, font: FONT_HEITI, bold: true, after: 120, spacing: 420 }),
      centered(fields.subtitle, { size: SIZE_SIHAO, font: FONT_KAITI, after: 120 }),
    ]),
    ...blank(SIZE_SANHAO, 1),
    rule(),
    ...blank(SIZE_XIAOER, 3),
    ...infoTable([
      labelled('专　　业', fields.major),
      labelled('姓　　名', fields.author),
      labelled('学　　号', fields.studentId),
      labelled('指导教师', fields.supervisor),
    ]),
    ...blank(SIZE_SIHAO, 3),
    ...compact([centered(fields.date, { size: SIZE_SIHAO, font: FONT_SONGTI })]),
  ],
}

/* ------------------------------------------------------------------ */
/* 模板三：正式红头版（校名大号、下方粗线，接近公文/学报风格）            */
/* ------------------------------------------------------------------ */

const formal: CoverTemplate = {
  id: 'formal',
  name: '正式版',
  hint: '校名大号 + 粗分隔线，适合开题报告与课程论文',
  build: (fields) => [
    ...blank(SIZE_CHUHAO, 1),
    ...compact([
      centered(fields.school, { size: SIZE_CHUHAO, font: FONT_HEITI, bold: true, after: 200 }),
    ]),
    rule('000000', 18),
    ...blank(SIZE_XIAOER, 1),
    ...compact([
      centered(fields.degree || '毕业论文', { size: SIZE_SANHAO, font: FONT_SONGTI, after: 300 }),
    ]),
    ...blank(SIZE_ERHAO, 2),
    ...compact([
      centered(fields.title, { size: SIZE_YIHAO, font: FONT_HEITI, bold: true, after: 160, spacing: 480 }),
      centered(fields.subtitle, { size: SIZE_SANHAO, font: FONT_KAITI, after: 200 }),
    ]),
    ...blank(SIZE_XIAOER, 3),
    ...infoTable([
      labelled('学　　院', fields.college),
      labelled('专　　业', fields.major),
      labelled('作　　者', fields.author),
      labelled('学　　号', fields.studentId),
      labelled('指导教师', fields.supervisor),
    ]),
    ...blank(SIZE_SIHAO, 2),
    ...compact([centered(fields.date, { size: SIZE_SIHAO })]),
  ],
}

/* ------------------------------------------------------------------ */
/* 模板四：双线版（上下细线夹住题名区，最常见的中国高校封面样式）          */
/* ------------------------------------------------------------------ */

const doubleRule: CoverTemplate = {
  id: 'double-rule',
  name: '双线题名版',
  hint: '题名区用双线框住，信息表居下，多数高校的常见样式',
  build: (fields) => [
    ...blank(SIZE_YIHAO, 1),
    ...compact([centered(fields.school, { size: SIZE_YIHAO, font: FONT_HEITI, bold: true, after: 100 })]),
    rule('000000', 12),
    rule('000000', 4),
    ...blank(SIZE_XIAOER, 2),
    ...compact([
      centered(fields.title, { size: SIZE_XIAOER, font: FONT_HEITI, bold: true, after: 160, spacing: 440 }),
      centered(fields.subtitle, { size: SIZE_SANHAO, font: FONT_KAITI, after: 160 }),
    ]),
    ...blank(SIZE_XIAOER, 1),
    rule('000000', 4),
    rule('000000', 12),
    ...blank(SIZE_XIAOER, 3),
    ...infoTable([
      labelled('院　　系', fields.college, SIZE_SIHAO),
      labelled('专　　业', fields.major, SIZE_SIHAO),
      labelled('学生姓名', fields.author, SIZE_SIHAO),
      labelled('学　　号', fields.studentId, SIZE_SIHAO),
      labelled('指导教师', fields.supervisor, SIZE_SIHAO),
    ]),
    ...blank(SIZE_SIHAO, 2),
    ...compact([centered(fields.date, { size: SIZE_SIHAO })]),
  ],
}

/* ------------------------------------------------------------------ */
/* 模板五：极简无框版（只在中间放题名与作者，适合课程小论文）            */
/* ------------------------------------------------------------------ */

const plain: CoverTemplate = {
  id: 'plain',
  name: '极简版',
  hint: '不加装饰线，只排题名与作者，适合课程论文与小文章',
  build: (fields) => [
    ...blank(SIZE_CHUHAO, 3),
    ...compact([
      centered(fields.title, { size: SIZE_ERHAO, font: FONT_HEITI, bold: true, after: 200, spacing: 480 }),
      centered(fields.subtitle, { size: SIZE_SANHAO, font: FONT_KAITI, after: 240 }),
    ]),
    ...blank(SIZE_CHUHAO, 4),
    ...compact([
      centered(fields.school, { size: SIZE_SANHAO, font: FONT_SONGTI, after: 100 }),
      centered(fields.college, { size: SIZE_XIAOSI, after: 100 }),
      centered(
        [fields.major, fields.author, fields.studentId].filter(Boolean).join('　·　'),
        { size: SIZE_XIAOSI, after: 100 },
      ),
      centered(fields.supervisor ? `指导教师：${fields.supervisor}` : '', { size: SIZE_XIAOSI, after: 100 }),
      centered(fields.date, { size: SIZE_XIAOSI }),
    ]),
  ],
}

export const COVER_TEMPLATES: CoverTemplate[] = [classic, minimal, formal, doubleRule, plain]

export const DEFAULT_COVER_TEMPLATE = classic.id

/**
 * 「本地上传」不是一个可 build 的模板，而是一个占位 id。
 *
 * 前五套模板都能用字段拼出版面；上传的封面是一张图，拼不出段落，
 * 所以它不进 `COVER_TEMPLATES`（否则 `findCoverTemplate` 会返回一个 build 不出东西的模板）。
 * 界面单独多画一张卡片，导出时走 {@link buildUploadedCover}。
 */
export const UPLOAD_COVER_ID = 'upload'

/** 用户上传的封面图。宽高是图片自身的像素尺寸，用来按 A4 等比缩放。 */
export interface CoverImage {
  /** data:image/png;base64,... 形式的完整 data URL，docx 库直接收这个 */
  dataUrl: string
  /** 原始像素宽 */
  width: number
  /** 原始像素高 */
  height: number
  /** 原始文件名，仅用于界面显示，不进文档 */
  name: string
}

/** A4 在 Word 里按 96 DPI 折算出的像素尺寸：twip / 1440 × 96 = twip / 15。 */
export const A4_WIDTH_PX = Math.round(11906 / 15)
export const A4_HEIGHT_PX = Math.round(16838 / 15)

/**
 * 把上传的封面图铺成一整页。
 *
 * <p>三条取舍：</p>
 *
 * <p><b>1. 等比缩放、不裁切。</b>学校封面通常四边有边框与校名，裁掉一条边就是废稿。
 * 所以按「contain」缩放：取宽高两个比例里的小值，缩完居中留白。留白总比切掉字好。</p>
 *
 * <p><b>2. 用零页边距。</b>普通页面的左右各留 3.17cm 是给正文的；封面图本身已经把
 * 边框画在纸边上了，再套一层页边距就会被缩成一小块。所以上传封面的这一节单独把
 * margin 设成 0（见 docx-export 的 coverPageProperties）。</p>
 *
 * <p><b>3. 高度留 2px 余量。</b>行高与图片等高时，Word 的取整偶尔会把整页顶到第二页，
 * 于是封面变成两页（第一页只有图的上半截）。留一点余量比事后排查便宜。</p>
 */
export function buildUploadedCover(image: CoverImage): Paragraph[] {
  const scale = Math.min(A4_WIDTH_PX / image.width, A4_HEIGHT_PX / image.height)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.min(A4_HEIGHT_PX - 2, Math.round(image.height * scale)))
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 0 },
      children: [
        new ImageRun({
          type: image.dataUrl.startsWith('data:image/png') ? 'png' : 'jpg',
          data: image.dataUrl,
          transformation: { width, height },
          altText: { name: image.name || '封面', description: '用户上传的封面', title: '封面' },
        }),
      ],
    }),
  ]
}

/** 这张图当整页封面会不会糊：低于 1200px 宽基本就是屏幕上截的图，印出来明显发虚。 */
export function isLowResolution(image: CoverImage): boolean {
  return image.width < 1200 || image.height < 1600
}


export function findCoverTemplate(id: string | null | undefined): CoverTemplate {
  return COVER_TEMPLATES.find((template) => template.id === id) ?? classic
}

/** 封面右下角距页面底部的余量：A4 高 16838 twip，留一点不贴边。 */
export const COVER_PAGE_HEIGHT_TWIPS = 16838
export const COVER_MARGIN_TWIPS = convertInchesToTwip(1)