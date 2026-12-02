/**
 * 视频节点连了一张图时，该不该默认按参考图跑。
 *
 * 首帧模式会把整段视频钉死从这张图开始，画面几乎是静图原样动起来；
 * 而画布上的图基本都是「素材」——用户拿它当人设 / 场景 / 画风的依据，再写一句话让它动。
 * 所以只要连了一张图、模型又支持 reference2video，就默认按参考图走，
 * 想要「从这张图开始动」的用户可以在控制条上点「首帧」切回去。
 *
 * 两张及以上不在这里决定：那是「首尾帧 / 多图参考」的取舍，仍由用户点开关。
 *
 * 判定放在这里是为了让画布控件和生成流程用同一套规则：
 * 控件决定界面上显示哪种模式，生成流程决定请求里带 image（首帧）还是 reference_images（参考图），
 * 两处一旦各写一份，就会出现「界面写着参考图、实际送的是首帧」这种看不见的分歧。
 */
export interface DefaultReferenceModeInput {
  /** 父节点里有视频节点 → 运动控制，不参与参考图判定 */
  hasVideoParent: boolean;
  /** 节点上已存的模式；为空表示用户还没选过 */
  videoMode?: string;
  /** 图片父节点数量（文本节点不算） */
  imageInputCount: number;
  /** 当前视频模型是否声明支持 reference2video */
  modelSupportsReference: boolean;
}

export function shouldDefaultToReferenceMode(input: DefaultReferenceModeInput): boolean {
  if (input.hasVideoParent) return false;
  // 用户显式选过模式（首帧 / 首尾帧 / 参考图）就不再替他改
  if (input.videoMode) return false;
  if (input.imageInputCount !== 1) return false;
  // 模型不支持参考图时硬切过去，图会被上游忽略，比首帧还差
  return input.modelSupportsReference;
}
