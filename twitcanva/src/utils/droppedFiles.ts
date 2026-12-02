/**
 * droppedFiles.ts
 *
 * 「从电脑拖文件进画布」的判定与分类。
 *
 * 画布原来只认素材库拖拽（携带 `ASSET_DRAG_MIME`）。从系统拖入文件时
 * `dragover` 不会 preventDefault，浏览器就把这次拖拽当成「用文件导航」，直接
 * 把图片在标签页里打开、把画布整站顶掉。所以必须先把「这是不是系统文件拖拽」
 * 判出来，再由画布接管。
 *
 * 分类放在这里而不是 drop 回调里，是因为两个地方都要用：`dragover` 阶段只想
 * 判断「该不该接管」，`drop` 阶段才需要细分类列出可接收的文件。分类规则必须
 * 只有一份，否则「高亮提示能放」和「实际能不能放」会打架。
 */

/** 图片扩展名（含 iOS / Windows 常见的变体） */
const IMAGE_EXTENSION = /\.(png|jpe?g|jfif|gif|webp|bmp|avif|apng|svg|ico)$/i;
/** 视频扩展名 */
const VIDEO_EXTENSION = /\.(mp4|webm|mov|m4v|mkv|avi|mpe?g|3gp|ogv)$/i;
/** HEIC / HEIF：浏览器解不了、后端也不收，需要单独给出转换指引 */
const HEIC_EXTENSION = /\.(heic|heif)$/i;

/** 单个文件上限，与后端素材上传限制保持一致（200MB） */
export const MAX_DROPPED_FILE_BYTES = 200 * 1024 * 1024;

export type DroppedFileKind = 'image' | 'video' | 'heic' | 'unsupported' | 'oversize';

export interface ClassifiedDroppedFile {
    file: File;
    kind: DroppedFileKind;
    /** 可读的中文文件名，用于失败提示与节点提示词 */
    name: string;
}

/**
 * 拖拽是否来自操作系统（而非页面内部元素）。
 *
 * `types` 里出现 `Files` 就是系统文件拖拽；页面内拖拽（素材库、节点、帧排序）
 * 带的是自定义 MIME 或 `application/json`，不会有 `Files`。某些浏览器在
 * `dragover` 阶段只暴露 `types` 不暴露 `files`，所以这里只查 `types`。
 */
export function hasSystemFileDrag(dataTransfer: DataTransfer | null): boolean {
    if (!dataTransfer) return false;
    return Array.from(dataTransfer.types || []).includes('Files');
}

/**
 * 把一次拖拽里的文件分好类。
 *
 * 返回顺序与用户选择顺序一致，调用方可以直接按顺序摆放节点。
 * 超大文件与 HEIC 也一并返回（而不是直接丢弃），这样调用方可以汇总成一条
 * 提示告诉用户「哪几个没进来、为什么」，比静默忽略一堆文件好排查。
 */
export function classifyDroppedFiles(files: FileList | File[] | null): ClassifiedDroppedFile[] {
    if (!files) return [];
    const list = Array.from(files);
    return list.map((file) => {
        const name = file.name || '未命名文件';
        // 部分系统（相册导出、下载工具）不给 file.type，这里按扩展名兜底
        const mime = (file.type || '').toLowerCase();

        if (HEIC_EXTENSION.test(name) || mime === 'image/heic' || mime === 'image/heif') {
            return { file, kind: 'heic', name };
        }
        if (file.size > MAX_DROPPED_FILE_BYTES) {
            return { file, kind: 'oversize', name };
        }
        if (mime.startsWith('image/') || IMAGE_EXTENSION.test(name)) {
            return { file, kind: 'image', name };
        }
        if (mime.startsWith('video/') || VIDEO_EXTENSION.test(name)) {
            return { file, kind: 'video', name };
        }
        return { file, kind: 'unsupported', name };
    });
}

/** 把被跳过的文件汇总成一条可读提示；全部可接收时返回空串。 */
export function describeSkippedFiles(items: ClassifiedDroppedFile[]): string {
    const heic = items.filter((item) => item.kind === 'heic');
    const oversize = items.filter((item) => item.kind === 'oversize');
    const unsupported = items.filter((item) => item.kind === 'unsupported');

    const parts: string[] = [];
    if (heic.length) {
        parts.push(`${heic.length} 个 HEIC / HEIF 文件无法直接显示，请先转换为 JPG 或 PNG`);
    }
    if (oversize.length) {
        parts.push(`${oversize.length} 个文件超过 200MB`);
    }
    if (unsupported.length) {
        parts.push(`${unsupported.length} 个文件不是图片或视频`);
    }
    return parts.length ? `${parts.join('；')}，已跳过。` : '';
}
