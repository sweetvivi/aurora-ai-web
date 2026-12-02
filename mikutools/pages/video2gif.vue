<template>
    <div class="video2gif">
        <nya-container title="视频转GIF">
            <div class="inputbtn">
                <nya-input
                    ref="fileInput"
                    v-model="n"
                    class="upfile"
                    type="file"
                    accept=".mp4, .ogg, .webm"
                    label="请选择要转换的视频文件"
                    placeholder="点击这里上传文件"
                    @change="handleChange"
                />
                <button
                    type="button"
                    class="nya-btn"
                    :disabled="loading || !file"
                    @click="convert"
                >
                    {{ loading ? '转换中' : '开始转换' }}
                </button>
            </div>
            <div v-if="progress" class="progress">
                <div class="nya-subtitle">
                    进度
                </div>
                {{ progress }}
            </div>
            <div v-if="videoUrl" class="videoUrl">
                <div class="nya-subtitle">
                    预览
                </div>
                <video :src="videoUrl" controls preload></video>
            </div>
        </nya-container>

        <nya-container v-if="results" title="转换成功">
            <a :href="results" target="_blank" rel="noopener noreferrer">
                <img :src="results" alt="gif">
            </a>
        </nya-container>

        <nya-container title="说明">
            <ul class="nya-list">
                <li>全部转换均在浏览器内进行，不会消耗设备流量</li>
                <li>如果转换时间过长请使用其他浏览器尝试，推荐使用Chrome</li>
            </ul>
        </nya-container>
    </div>
</template>

<script>
import GIF from 'gif.js';

/**
 * `accept` 只是文件选择框的过滤条件，拖拽、改扩展名都能绕过。
 * 真正的校验放在换文件与开始转换两处：类型不对就直接拦，
 * 不要让浏览器把一个读不了的视频丢给 `createVideo` 去 `onerror`。
 */
const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/ogg'];
const VIDEO_EXTENSION = /\.(mp4|webm|ogg)$/i;

export default {
    name: 'Video2gif',
    head() {
        return this.$store.state.currentTool.head;
    },
    data() {
        return {
            n: null,
            results: '',
            videoUrl: '',
            file: null,
            progress: null,
            videoWidth: 800,
            loading: false
        };
    },
    methods: {
        reset() {
            this.loading = false;
            // selectFile(null) 会连同文件名标签、结果、进度一起复位
            this.selectFile(null);
        },
        /**
         * 换片 / 清空都走这里：旧的 objectURL 要显式释放，
         * 上一次的结果与进度也必须一起清掉，否则选第二段视频时
         * 上面还挂着上一张 GIF，用户分不清哪个是新的。
         */
        selectFile(file) {
            if (this.videoUrl) URL.revokeObjectURL(this.videoUrl);
            this.file = file;
            this.videoUrl = file ? URL.createObjectURL(file) : '';
            if (!file) this.n = null;
            this.results = '';
            this.progress = null;
        },
        handleChange(e) {
            const input = e.target;
            const files = input.files;
            if (!files || !files.length) {
                this.selectFile(null);
                return false;
            }
            const file = files[0];
            if (
                !VIDEO_MIME_TYPES.includes(file.type) &&
                !VIDEO_EXTENSION.test(file.name)
            ) {
                this.$noty.error('请选择 mp4 / webm / ogg 格式的视频文件');
                this.selectFile(null);
                // 清掉原生 input 的值，否则再次选同一个文件不会触发 change
                input.value = '';
                return false;
            }
            this.selectFile(file);
            return true;
        },
        async convert() {
            // 按钮本身在没选文件时是禁用的，这里再兜一次：
            // 键盘回车、脚本触发、以及「选了文件又被清空」都会走到这里。
            if (this.loading) return;
            if (!this.file || !this.videoUrl) {
                this.$noty.error('请先选择要转换的视频文件');
                return;
            }
            this.loading = true;
            this.results = '';
            try {
                const video = await this.createVideo(this.videoUrl);
                const time = video.duration;
                let flag = true;
                if (time > 30) {
                    flag = confirm(
                        '当前视频长度超过 30 秒，继续转换可能会让电脑很卡，是否继续'
                    );
                }
                if (!flag) {
                    this.reset();
                    return;
                }
                const blob = await this.encodeGIF(video);
                this.results = URL.createObjectURL(blob);
            } catch (error) {
                // 读不了（编码不支持/文件损坏）也要把按钮放回来，
                // 以前只置 true 不置 false，失败后按钮永远停在「转换中」。
                this.progress = null;
                this.$noty.error('视频读取或转换失败，请换一个视频或改用 Chrome 重试');
            } finally {
                this.loading = false;
            }
        },
        createVideo(url) {
            const video = document.createElement('video');
            video.crossOrigin = 'anonymous';
            video.muted = true;
            video.src = url;
            video.width = this.videoWidth;
            this.progress = `Loading video..`;
            return new Promise((resolve, reject) => {
                video.onerror = reject;
                video.addEventListener('loadeddata', () => resolve(video));
            });
        },
        async encodeGIF(video) {
            this.progress = 'Converting..';
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            let width = (canvas.width =
                this.videoWidth > video.videoWidth
                    ? video.videoWidth
                    : this.videoWidth);
            const widthRatio = width / video.videoWidth;
            let height = (canvas.height = widthRatio * video.videoHeight);
            if (width / 500 > 1) {
                height = height / (width / 500);
                width = 500;
            }
            const gif = new GIF({
                width,
                height,
                workers: 4,
                workerScript: '/free-tools/js/gif.worker.js'
            });
            return new Promise((resolve, reject) => {
                let lastTime = video.currentTime;
                let lastPixels;
                const capture = () => {
                    ctx.drawImage(video, 0, 0, width, height);
                    const pixels = ctx.getImageData(0, 0, width, height);
                    const duration = video.currentTime - lastTime;
                    this.progress = `Reading Video ${((video.currentTime /
                        video.duration) *
                        100) |
                        0}%..`;
                    if (!lastPixels || !isSameFrame(lastPixels, pixels)) {
                        lastPixels = pixels;
                        lastTime = video.currentTime;
                        gif.addFrame(canvas, {
                            copy: true,
                            delay: duration * 1000
                        });
                    }
                    if (!video.ended) {
                        requestAnimationFrame(capture);
                    } else {
                        gif.render();
                    }
                };
                requestAnimationFrame(capture);
                gif.on('finished', blob => {
                    resolve(blob);
                });
                gif.on('progress', p => {
                    this.progress = `Converting ${(p * 100) | 0}%..`;
                });
                video.play();
                video.onerror = reject;
            });
        }
    }
};
function isSameFrame(a, b) {
    if (a.data.length !== b.data.length) {
        return false;
    }
    const max = a.data.length;
    for (let i = 0; i < max; i++) {
        if (a.data[i] !== b.data[i]) {
            return false;
        }
    }
    return true;
}
</script>

<style lang="scss">
.video2gif {
    img {
        max-width: 100%;
    }
    .videoUrl {
        margin-top: 15px;
        video {
            max-width: 100%;
        }
    }
    .progress {
        margin-top: 15px;
    }
    /*
     * 全局 .nya-btn[disabled] 只有 opacity .8，和可点状态几乎看不出差别。
     * 这里的禁用态要表达「先选文件」，必须肉眼可见。
     */
    .nya-btn[disabled='disabled'] {
        opacity: 0.45;
        cursor: not-allowed;
        pointer-events: none;
    }
}
</style>
