import { computed, onMounted } from 'vue'
import { useAppStore } from '@/stores/app'
import { navSections } from '@/navigation/navData'
import type { NavItem, NavSection } from '@/navigation/navData'
import { useImageGenerationStore } from '@/stores/imageGeneration'
import { useSmartEditTaskStore } from '@/stores/smartEditTask'

const navItemsByKey = new Map<string, NavItem>(
  navSections.flatMap((section) => section.items).map((item) => [item.key, item]),
)

export function useNavigationVisibility() {
  const app = useAppStore()
  const img = useImageGenerationStore()
  const retouchTask = useSmartEditTaskStore()

  onMounted(() => {
    void app.loadNavigationSettings()
  })

  const sections = computed<NavSection[]>(() => {
    const configured = app.navigationSections
    const source =
      configured.length > 0
        ? configured.map((section) => ({
            id: section.id,
            title: section.title,
            items: section.itemKeys
              .map((key) => navItemsByKey.get(key))
              .filter((item): item is NavItem => Boolean(item)),
          }))
        : navSections

    return source
      .map((section) => ({
        ...section,
        items: section.items
          .filter((item) => app.isNavigationVisible(item.key))
          .map((item) =>
            // 图片生成进行中：在左侧菜单的「图片生成」项上展示旋转图标 + 「生成中」徽标，
            // 用户切到其它栏目也能一眼看到生图任务仍在后台工作。
            item.key === 'imggen' && img.generating
              ? { ...item, loading: true, tag: '生成中' }
              : // 智能修图同理：任务已提到全局 store，切走后仍在跑，导航上要能看见
                item.key === 'retouch' && retouchTask.busy
                ? { ...item, loading: true, tag: '修图中' }
                : item,
          ),
      }))
      .filter((section) => section.items.length > 0)
  })

  return { sections }
}
