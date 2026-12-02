/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 调整镜头角度的外部 Modal 服务地址；未配置时该能力不可用。 */
  readonly VITE_MODAL_CAMERA_ENDPOINT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
