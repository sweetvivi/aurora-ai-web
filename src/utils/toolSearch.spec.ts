import { describe, expect, it } from 'vitest'
import { buildToolIndex, searchTools } from './toolSearch'
import { navSections, type NavSection } from '@/navigation/navData'

const sections: NavSection[] = [
  {
    id: 'main',
    title: '',
    items: [
      { key: 'home', name: '首页', icon: '' },
      { key: 'chat', name: '模型对话', icon: '' },
      { key: 'draw', name: 'AI绘画', icon: '', route: '/painting' },
      { key: 'imggen', name: '图片生成', icon: '', route: '/image-generation' },
      { key: 'stock', name: '股票分析', icon: '' },
    ],
  },
  {
    id: 'media',
    title: 'AI媒体',
    items: [
      { key: 'video', name: '视频生成3.0', icon: '', route: '/video-generation' },
      { key: '3d', name: '3D 建模', icon: '', route: '/3d' },
    ],
  },
]

const index = buildToolIndex(sections)
/** 真实侧栏数据：拼音用例要覆盖全部入口 */
const realIndex = buildToolIndex(navSections)

describe('buildToolIndex', () => {
  it('给侧栏入口补上分组标题', () => {
    const entry = index.find((item) => item.key === 'video')
    expect(entry?.section).toBe('AI媒体')
    expect(entry?.route).toBe('/video-generation')
  })

  it('首页 / 模型对话回到对话页', () => {
    expect(index.find((item) => item.key === 'home')?.route).toEqual({ path: '/' })
  })

  it('没有页面的入口不给跳转目标', () => {
    expect(index.find((item) => item.key === 'stock')?.route).toBeUndefined()
  })
})

describe('searchTools', () => {
  it('空查询只列可跳转入口', () => {
    const result = searchTools(index, '   ')
    expect(result.length).toBeGreaterThan(0)
    expect(result.every((item) => Boolean(item.route))).toBe(true)
  })

  it('名称命中优先', () => {
    expect(searchTools(index, '图片生成')[0]?.key).toBe('imggen')
  })

  it('支持同义词（生图 / 幻灯片 / 抠图 之外的常见说法）', () => {
    expect(searchTools(index, '生图').map((item) => item.key)).toContain('imggen')
    expect(searchTools(index, '三维')[0]?.key).toBe('3d')
    expect(searchTools(index, '3d建模')[0]?.key).toBe('3d')
  })

  it('忽略空格与大小写', () => {
    expect(searchTools(index, ' ai 绘画 ')[0]?.key).toBe('draw')
    expect(searchTools(index, 'VIDEO')[0]?.key).toBe('video')
  })

  it('支持全拼搜索', () => {
    expect(searchTools(realIndex, 'tupian')[0]?.key).toBe('imggen')
    expect(searchTools(realIndex, 'shengcheng').map((item) => item.key)).toEqual(
      expect.arrayContaining(['imggen', 'video']),
    )
    expect(searchTools(realIndex, 'jianmo')[0]?.key).toBe('3d')
  })

  it('支持首字母搜索', () => {
    expect(searchTools(realIndex, 'znxt')[0]?.key).toBe('retouch')
    expect(searchTools(realIndex, 'spsc')[0]?.key).toBe('video')
    expect(searchTools(realIndex, 'tpsc')[0]?.key).toBe('imggen')
  })

  it('中文名称仍优先于拼音命中', () => {
    expect(searchTools(realIndex, '视频')[0]?.key).toBe('video')
  })

  it('同分时可跳转的排在未上线之前', () => {
    const mixed = buildToolIndex([
      {
        id: 'x',
        title: '',
        items: [
          { key: 'voice', name: '配音助手', icon: '' },
          { key: 'paper', name: '论文助手', icon: '', route: '/thesis' },
        ],
      },
    ])
    expect(searchTools(mixed, '助手').map((item) => item.key)).toEqual(['paper', 'voice'])
  })

  it('没有匹配时返回空数组', () => {
    expect(searchTools(index, 'zzzz')).toEqual([])
  })
})
