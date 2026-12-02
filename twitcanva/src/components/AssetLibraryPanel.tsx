import React, { useState, useEffect, useRef } from 'react';
import { X, Trash2, ImageOff, Play, Upload, Loader2 } from 'lucide-react';
import {
    listCanvasAssets,
    deleteCanvasAsset,
    fromApiCategory,
    uploadCanvasAsset,
    getAccessToken,
} from '../services/apiClient';
import { describeUploadFailure } from '../hooks/useAssetHandlers';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { writeAssetDragData } from '../utils/assetDrag';

interface LibraryAsset {
    id: string;
    name: string;
    category: string;
    url: string;
    type: 'image' | 'video';
}

interface AssetLibraryPanelProps {
    isOpen: boolean;
    onClose: () => void;
    onSelectAsset: (url: string, type: 'image' | 'video') => void;
    panelY?: number;
    variant?: 'panel' | 'modal';
    canvasTheme?: 'dark' | 'light';
}

const CATEGORIES = [
    '全部',
    '角色',
    '场景',
    '道具',
    '风格',
    '音效',
    '其他'
];

/** 单文件上限与后端一致（200MB）；大于这个值不发起请求，直接给出提示。 */
const MAX_ASSET_BYTES = 200 * 1024 * 1024;

export const AssetLibraryPanel: React.FC<AssetLibraryPanelProps> = ({
    isOpen,
    onClose,
    onSelectAsset,
    panelY = 100,
    variant = 'panel',
    canvasTheme = 'dark'
}) => {
    const [selectedCategory, setSelectedCategory] = useState('全部');
    const [assets, setAssets] = useState<LibraryAsset[]>([]);
    const [loading, setLoading] = useState(false);
    /** 上传中：按钮转圈并禁用，避免连点重复上传 */
    const [uploading, setUploading] = useState(false);
    /** 批量上传进度（已完成 / 总数），null 表示当前不在批量上传中 */
    const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
    /** 一次性提示：成功条数或失败原因，几秒后自动消失 */
    const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
    const noticeTimer = useRef<number | null>(null);

    useEffect(() => () => {
        if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    }, []);

    const showNotice = (tone: 'ok' | 'error', text: string) => {
        setNotice({ tone, text });
        if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
    };

    useEffect(() => {
        if (isOpen) {
            fetchLibrary();
        }
    }, [isOpen]);

    const fetchLibrary = async () => {
        setLoading(true);
        try {
            const data = await listCanvasAssets();
            setAssets(
                data.map(asset => ({
                    id: asset.key,
                    name: asset.name || asset.key,
                    category: fromApiCategory(asset.category),
                    url: asset.url,
                    type: asset.type === 'video' ? 'video' : 'image'
                }))
            );
        } catch (error) {
            console.error("加载素材库失败:", error);
        } finally {
            setLoading(false);
        }
    };

    const handleDeleteAsset = async (id: string, e: React.MouseEvent) => {
        e.stopPropagation(); // Prevent selection
        // Confirmation is now handled in the UI before this is called

        try {
            await deleteCanvasAsset(id);
            setAssets(prev => prev.filter(a => a.id !== id));
        } catch (error) {
            console.error("删除失败:", error);
        }
    };

    /**
     * 上传素材到素材库。
     *
     * - 多选时逐个串行上传：并发传大文件容易把配额校验和带宽一起打满，
     *   串行还能给出「2/5」这种可读进度；
     * - 归档分类跟随当前页签：在「角色」下上传的图直接归到角色，
     *   「全部」时落到「其他」，传完刷新即可在当前视图看到；
     * - 单个文件失败不中断其余文件，结束时汇总提示。
     */
    const handleUploadFiles = async (files: File[], category: string) => {
        if (!files.length || uploading) return;
        // 画布允许匿名浏览，但素材库是按账号存的：没登录就别发注定 401 的请求
        if (!getAccessToken()) {
            showNotice('error', '请先登录后再上传素材。');
            return;
        }
        const targetCategory = category === '全部' ? '其他' : category;
        setUploading(true);
        setUploadProgress({ done: 0, total: files.length });
        let succeeded = 0;
        let firstError: string | null = null;

        for (let index = 0; index < files.length; index += 1) {
            const file = files[index];
            const isMediaType = file.type.startsWith('image/') || file.type.startsWith('video/');
            if (!isMediaType) {
                firstError = firstError || '只支持上传图片或视频文件。';
            } else if (file.size > MAX_ASSET_BYTES) {
                firstError = firstError || `「${file.name}」超过 200MB，请压缩后再上传。`;
            } else {
                try {
                    await uploadCanvasAsset(file, { category: targetCategory, name: file.name });
                    succeeded += 1;
                } catch (error) {
                    console.error('上传素材失败:', error);
                    firstError = firstError || describeUploadFailure(error);
                }
            }
            setUploadProgress({ done: index + 1, total: files.length });
        }

        setUploading(false);
        setUploadProgress(null);
        if (succeeded > 0) {
            await fetchLibrary();
            showNotice('ok', succeeded === 1 ? '已上传 1 个素材' : `已上传 ${succeeded} 个素材`);
        }
        if (firstError) showNotice('error', firstError);
    };

    if (!isOpen) return null;

    // Theme helper
    const isDark = canvasTheme === 'dark';

    if (variant === 'modal') {
        return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
                <div
                    className={`flex flex-col w-[800px] h-[600px] border rounded-2xl shadow-2xl overflow-hidden transition-colors duration-300 ${isDark ? 'bg-[#0a0a0a] border-neutral-800' : 'bg-white border-neutral-200'}`}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className={`flex items-center justify-between p-4 border-b ${isDark ? 'border-neutral-800' : 'border-neutral-200'}`}>
                        <h2 className={`text-lg font-medium pl-2 ${isDark ? 'text-white' : 'text-neutral-900'}`}>素材库</h2>
                        <button onClick={onClose} className={`p-2 rounded-lg transition-colors ${isDark ? 'hover:bg-neutral-800 text-neutral-400 hover:text-white' : 'hover:bg-neutral-100 text-neutral-500 hover:text-neutral-900'}`}>
                            <X size={20} />
                        </button>
                    </div>
                    {/* Reuse internal content logic */}
                    <AssetLibraryContent
                        selectedCategory={selectedCategory}
                        setSelectedCategory={setSelectedCategory}
                        assets={assets}
                        loading={loading}
                        onSelectAsset={onSelectAsset}
                        onDeleteAsset={handleDeleteAsset}
                        variant={variant}
                        canvasTheme={canvasTheme}
                        onUploadFiles={handleUploadFiles}
                        uploading={uploading}
                        uploadProgress={uploadProgress}
                        notice={notice}
                    />
                </div>
                {/* Click outside to close */}
                <div className="absolute inset-0 -z-10" onClick={onClose} />
            </div>
        );
    }

    return (
        <div
            className={`fixed left-20 z-40 w-[700px] backdrop-blur-xl border rounded-2xl shadow-2xl flex flex-col max-h-[500px] overflow-hidden animate-in slide-in-from-left-4 duration-200 transition-colors ${isDark ? 'bg-[#0a0a0a]/95 border-neutral-800' : 'bg-white/95 border-neutral-200'}`}
            style={{ top: Math.min(window.innerHeight - 510, Math.max(20, panelY)) }}
        >
            <AssetLibraryContent
                selectedCategory={selectedCategory}
                setSelectedCategory={setSelectedCategory}
                assets={assets}
                loading={loading}
                onSelectAsset={onSelectAsset}
                onDeleteAsset={handleDeleteAsset}
                variant={variant}
                canvasTheme={canvasTheme}
                onUploadFiles={handleUploadFiles}
                uploading={uploading}
                uploadProgress={uploadProgress}
                notice={notice}
            />
        </div>
    );
};

/**
 * 素材缩略图。
 *
 * 两个坑都在这里兜住：
 * - 受保护地址必须先 blob 化再挂到 `src` 上（见 `useResolvedMediaUrl`），
 *   直接给 `src` 会先发一次不带 Bearer 的请求，401 后触发 onError，
 *   等 blob 回来时 src 已被改掉，首次打开就永远是一张破图；
 * - 视频类素材不能用 `<img>` 渲染，浏览器解不出画面，同样只会得到破图。
 */
const AssetThumbnail: React.FC<{ asset: LibraryAsset }> = ({ asset }) => {
    const { src, failed, loading } = useResolvedMediaUrl(asset.url);
    const [failedToRender, setFailedToRender] = useState(false);
    const isVideo = asset.type === 'video';

    if (failed || failedToRender) {
        return (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-neutral-500">
                <ImageOff size={18} />
                <span className="text-[10px]">无法预览</span>
            </div>
        );
    }

    return (
        <>
            {loading && <div className="absolute inset-0 bg-neutral-800 animate-pulse" />}
            {isVideo ? (
                <video
                    src={src || undefined}
                    className="w-full h-full object-cover"
                    muted
                    loop
                    playsInline
                    preload="metadata"
                    onError={() => setFailedToRender(true)}
                />
            ) : (
                src && (
                    <img
                        src={src}
                        alt={asset.name}
                        className="w-full h-full object-cover"
                        onError={() => setFailedToRender(true)}
                    />
                )
            )}
            {isVideo && src && (
                <span className="absolute bottom-1 left-1 p-1 rounded bg-black/60 text-white pointer-events-none">
                    <Play size={10} fill="currentColor" />
                </span>
            )}
        </>
    );
};

// Extracted Internal Component for reuse
const AssetLibraryContent = ({
    selectedCategory, setSelectedCategory,
    assets, loading, onSelectAsset, onDeleteAsset, variant, canvasTheme = 'dark',
    onUploadFiles, uploading = false, uploadProgress = null, notice = null
}: any) => {
    const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const isDark = canvasTheme === 'dark';

    /** 上传归档到当前页签；「全部」没有明确分类，落到「其他」 */
    const uploadCategory = selectedCategory === '全部' ? '其他' : selectedCategory;

    const handlePickFiles = () => fileInputRef.current?.click();

    const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const picked = Array.from(event.target.files || []);
        // 清空 value：否则连续选同一个文件不会再触发 change
        event.target.value = '';
        if (picked.length) onUploadFiles(picked, uploadCategory);
    };

    const filteredAssets = assets.filter((asset: any) =>
        selectedCategory === '全部' || asset.category === selectedCategory
    );

    const handleDeleteClick = (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        setDeleteConfirmId(id);
    };

    const handleConfirmDelete = (e: React.MouseEvent, id: string) => {
        onDeleteAsset(id, e);
        setDeleteConfirmId(null);
    };

    const handleCancelDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setDeleteConfirmId(null);
    };

    return (
        <>

            <div className="p-4 flex flex-col gap-4 h-full overflow-hidden">
                {/* 页签可横向滚动；上传按钮固定在右侧，不跟着滚出去 */}
                <div className="flex items-center gap-2 shrink-0 pb-2">
                    <div className="flex gap-2 overflow-x-auto scrollbar-hide flex-1 min-w-0">
                        {CATEGORIES.map(cat => (
                            <button
                                key={cat}
                                onClick={() => setSelectedCategory(cat)}
                                className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors border ${selectedCategory === cat
                                    ? isDark ? 'bg-neutral-100 text-black border-white' : 'bg-neutral-900 text-white border-neutral-900'
                                    : isDark ? 'bg-neutral-900 text-neutral-400 border-neutral-800 hover:border-neutral-600' : 'bg-white text-neutral-600 border-neutral-200 hover:border-neutral-300'
                                    }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={handlePickFiles}
                        disabled={uploading}
                        title="上传图片或视频到素材库，可多选；按当前页签归档"
                        className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap border transition-colors ${isDark
                            ? 'bg-neutral-900 text-neutral-300 border-neutral-800 hover:border-neutral-600 hover:text-white'
                            : 'bg-white text-neutral-600 border-neutral-200 hover:border-neutral-400 hover:text-neutral-900'
                            } ${uploading ? 'opacity-60 cursor-not-allowed' : ''}`}
                    >
                        {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                        <span>{uploadProgress ? `${uploadProgress.done}/${uploadProgress.total}` : '上传'}</span>
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*,video/*"
                        multiple
                        className="hidden"
                        onChange={handleFileInputChange}
                    />
                </div>

                {/* 上传结果：成功条数或失败原因，4 秒后自动消失 */}
                {notice && (
                    <div className={`shrink-0 -mt-2 text-xs leading-5 ${notice.tone === 'ok'
                        ? isDark ? 'text-emerald-400' : 'text-emerald-600'
                        : isDark ? 'text-red-400' : 'text-red-500'}`}>
                        {notice.text}
                    </div>
                )}

                {/* Content */}
                <div
                    className="flex-1 overflow-y-auto pr-2 grid gap-3 pb-4 content-start grid-cols-4"
                    style={{
                        scrollbarWidth: 'thin',
                        scrollbarColor: isDark ? '#525252 #171717' : '#d4d4d4 #fafafa'
                    }}
                >
                    {loading ? (
                        <div className="col-span-full text-center py-10 text-neutral-500">加载中…</div>
                    ) : filteredAssets.length === 0 ? (
                        <div className="col-span-full flex flex-col items-center gap-2 py-10 text-center text-sm text-neutral-500">
                            <span>该分类下暂无素材</span>
                            <button
                                type="button"
                                onClick={handlePickFiles}
                                className={`text-xs underline underline-offset-2 transition-colors ${isDark ? 'text-neutral-400 hover:text-white' : 'text-neutral-500 hover:text-neutral-900'}`}
                            >
                                上传图片或视频
                            </button>
                        </div>
                    ) : (
                        filteredAssets.map((asset: any) => (
                            <div
                                key={asset.id}
                                className="group relative aspect-square bg-neutral-900 rounded-lg overflow-hidden border border-neutral-800 hover:border-neutral-600 cursor-grab active:cursor-grabbing"
                                onClick={() => onSelectAsset(asset.url, asset.type)}
                                draggable
                                /**
                                 * 拖到画布任意位置即可落成节点。
                                 *
                                 * 只塞自定义 MIME：`text/plain` 之类的通用类型会让浏览器
                                 * 在拖出画布时把它当成文本/链接处理，落点处可能出现
                                 * 「在新标签打开」的默认行为。
                                 */
                                onDragStart={(e) => {
                                    writeAssetDragData(e.dataTransfer, {
                                        url: asset.url,
                                        type: asset.type,
                                        name: asset.name
                                    });
                                }}
                                title="点击插入 / 拖到画布生成节点"
                            >
                                <AssetThumbnail asset={asset} />
                                <div className="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2 pointer-events-none">
                                    <span className="text-white text-xs font-medium truncate">{asset.name}</span>
                                </div>

                                {/* Delete Button or Confirmation */}
                                {deleteConfirmId === asset.id ? (
                                    <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 z-20 animate-in fade-in duration-200" onClick={(e) => e.stopPropagation()}>
                                        <span className="text-white text-xs font-medium">确认删除？</span>
                                        <div className="flex gap-2">
                                            <button
                                                className="px-2 py-1 bg-red-500 hover:bg-red-600 text-white text-xs rounded transition-colors"
                                                onClick={(e) => handleConfirmDelete(e, asset.id)}
                                            >
                                                删除
                                            </button>
                                            <button
                                                className="px-2 py-1 bg-neutral-700 hover:bg-neutral-600 text-white text-xs rounded transition-colors"
                                                onClick={handleCancelDelete}
                                            >
                                                取消
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <button
                                        className="absolute top-1 right-1 p-1.5 bg-black/60 text-white rounded-md opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500/80 z-10"
                                        onClick={(e) => handleDeleteClick(e, asset.id)}
                                        title="删除素材"
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>
        </>
    );
};
