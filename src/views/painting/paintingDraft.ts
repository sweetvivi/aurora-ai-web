import { reactive } from 'vue'
import type { PaintingImage } from '@/api/painting'

/**
 * 绘画页输入区的跨页草稿。
 *
 * <p>和 {@link paintingJob} 是两个东西：那个记「正在跑的生成任务」，这个记「用户已经填好、
 * 但还没被消耗掉的输入」。</p>
 *
 * <p>为什么必须提到模块级：绘画页是栏目子路由，切到别的栏目时组件会被卸载，`prompt` /
 * `references` / 参数都挂在实例上，回来时是空的——用户刚上传的参考图和写的描述全没了，
 * 而生成其实还在后台跑。更糟的是卸载钩子还会 `revokeObjectURL` 掉预览，等于连缩略图都恢复不了。</p>
 *
 * <p>只有「同一标签页内切换路由」能保住：`File` 对象没法序列化，刷新浏览器仍然会丢，
 * 这属于预期行为（要跨刷新得改成保存服务端附件 ID）。</p>
 */
export interface PaintingReference {
  id: string
  file: File
  previewUrl: string
  fileName: string
  /** 上传完成后的服务端图片；null 表示还在上传或上传失败 */
  uploaded: PaintingImage | null
}

export const paintingDraft = reactive({
  ownerId: null as string | null,
  /** 输入框里的描述文本 */
  prompt: '',
  /** 已选参考图（最多 4 张，含预览与上传结果） */
  references: [] as PaintingReference[],
  continuousReference: false,
  autoReferenceId: null as string | null,
  /**
   * 选中的模型 key。存 key 而不是下标：模型目录是异步拉的，切页回来时列表还没到，
   * 存下标会被「首屏默认选第一个」的逻辑覆盖掉。
   */
  modelKey: '',
  /** 选中的比例下标 */
  ratioIndex: 0,
  /** 一次要出的张数 */
  count: 1,
})

export function setPaintingDraftOwner(ownerId: number | string | null | undefined) {
  const next = ownerId == null || String(ownerId).trim() === '' ? null : String(ownerId)
  if (paintingDraft.ownerId === next) return
  /*
   * 匿名 → 登录：把整份「输入设置」带过去，不只是文案。
   *
   * 匿名用户填好「21:9 / 3 张」再点生成时，会被 requireLogin 送去登录页；如果回来只有
   * 文案还在、参数全回默认，用户看到的就是「明明选了 3 张只出 1 张」「明明选了 21:9
   * 出的是 16:9」——很像生成端偶发丢参数，实际是登录这一步把草稿重置了。
   *
   * 登出 / 换账号仍然全清：这些参数属于上一个账号的上下文，不该跨人复用；
   * 参考图（File / blob URL）任何时候都不跨账号。
   */
  const promoting = paintingDraft.ownerId === null && next !== null
  const anonymousPrompt = promoting ? paintingDraft.prompt : ''
  const anonymousSettings = promoting
    ? {
        modelKey: paintingDraft.modelKey,
        ratioIndex: paintingDraft.ratioIndex,
        count: paintingDraft.count,
      }
    : { modelKey: '', ratioIndex: 0, count: 1 }
  for (const reference of paintingDraft.references) URL.revokeObjectURL(reference.previewUrl)
  paintingDraft.ownerId = next
  paintingDraft.prompt = anonymousPrompt
  paintingDraft.references = []
  paintingDraft.continuousReference = false
  paintingDraft.autoReferenceId = null
  paintingDraft.modelKey = anonymousSettings.modelKey
  paintingDraft.ratioIndex = anonymousSettings.ratioIndex
  paintingDraft.count = anonymousSettings.count
}
