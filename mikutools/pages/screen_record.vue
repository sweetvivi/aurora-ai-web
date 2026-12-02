<template>
    <div class="screen_record">
        <nya-container title="屏幕录制">
            <div v-if="environmentError" class="record-alert" role="alert">
                <i class="eva eva-alert-triangle-outline"></i>
                <div>
                    <strong>当前环境无法开始屏幕录制</strong>
                    <p>{{ environmentError }}</p>
                    <p v-if="secureUrl" class="record-alert__actions">
                        <a :href="secureUrl">{{ secureUrl }}</a>
                        <span>首次使用请先</span>
                        <a :href="certificateUrl">安装 HTTPS 根证书</a>
                        <span>，安装后重新打开安全地址。</span>
                    </p>
                </div>
            </div>
            <nya-select v-model="aspectRatio" fullwidth :items="aspectRatioList" label="选择长宽比" />
            <nya-select v-model="frameRate" fullwidth :items="frameRateList" label="选择帧率" />
            <nya-select v-model="resolutions" fullwidth :items="resolutionsList" label="选择分辨率" />
            <nya-select v-model="cursor" fullwidth :items="cursorList" label="是否显示光标" />
            <button
                type="button"
                class="nya-btn"
                :disabled="!canRecord && !mediaStream"
                @click="recorde"
            >
                {{ mediaStream ? '停 止' : '开 始' }}
            </button>
        </nya-container>
        <nya-container v-show="mediaStream" title="实时预览">
            <video ref="video" style="width:100%" autoplay></video>
        </nya-container>
        <nya-container v-show="previewUrl && !mediaStream" title="预览">
            <video ref="preview" :src="previewUrl" style="width:100%" loop controls autoplay></video>
        </nya-container>
        <nya-container title="说明">
            <ul class="nya-list">
                <li>选项设置不生效？Chrome 了解一下！</li>
                <li>
                    无法使用？
                    <a
                        href="https://developer.mozilla.org/zh-CN/docs/Web/API/MediaDevices/getDisplayMedia"
                        target="_blank"
                        rel="noopener noreferrer"
                    >点击</a>查询兼容性
                </li>
                <li>是的，不支持录制系统/麦克风音频。</li>
                <li>使用开源版本部署时请启用 SSL</li>
            </ul>
        </nya-container>
    </div>
</template>

<script>
export default {
    name: 'ScreenRecord',
    head() {
        return this.$store.state.currentTool.head;
    },
    data() {
        return {
            // prop
            aspectRatio: 'default',
            aspectRatioList: {
                default: '默认',
                '1.77': '16:9',
                '1.33': '4:3',
                '2.35': '21:9',
                '1.4': '14:10',
                '1.9': '19:10'
            },
            frameRate: 'default',
            frameRateList: {
                default: '默认',
                '60': '60',
                '30': '30',
                '25': '25',
                '15': '15',
                '5': '5'
            },
            resolutions: 'default',
            resolutionsList: {
                default: '默认',
                'fit-screen': '屏幕尺寸',
                '4K': '4k',
                '1080p': '1080p',
                '720p': '720p'
            },
            cursor: 'default',
            cursorList: {
                default: '默认',
                always: '是',
                never: '否'
            },
            // data
            mediaRecorder: null,
            mediaStream: null,
            environmentError: '',
            canRecord: false,
            secureUrl: '',
            certificateUrl: '',
            recordeBlods: [],
            previewUrl: ''
        };
    },
    watch: {
        mediaStream: {
            handler() {
                const video = this.$refs.video || {};
                video.srcObject = this.mediaStream;
            },
            immediate: true
        }
    },
    mounted() {
        this.checkRecordingSupport();
    },
    beforeDestroy() {
        if (this.mediaRecorder) {
            this.mediaRecorder.onstop = null;
        }
        this.stop();
        if (this.previewUrl) {
            URL.revokeObjectURL(this.previewUrl);
        }
    },
    methods: {
        recorde() {
            if (this.mediaStream) {
                this.stop();
            } else {
                this.start();
            }
        },
        async start() {
            this.mediaRecorder = null;
            this.mediaStream = null;
            this.recordeBlods = [];
            if (!this.checkRecordingSupport()) {
                this.showError('无法开始屏幕录制', this.environmentError);
                return;
            }
            try {
                const displayMediaOptions = this.getDisplayMediaOptions();

                this.mediaStream = await navigator.mediaDevices.getDisplayMedia(
                    displayMediaOptions
                );
                this.mediaStream.oninactive = function() {
                    this.stop();
                }.bind(this);
                this.mediaRecorder = new MediaRecorder(this.mediaStream);
                this.mediaRecorder.ondataavailable = this.handleDataAvailable;
                this.mediaRecorder.onstop = this.createPreviewVideo;
                this.mediaRecorder.start();
            } catch (e) {
                if (this.mediaStream) {
                    this.mediaStream.getTracks().forEach(track => track.stop());
                    this.mediaStream = null;
                }
                this.showError(
                    (e && e.name) || '无法开始屏幕录制',
                    (e && e.message) ||
                        '浏览器拒绝了屏幕捕获请求，请检查屏幕录制权限后重试。'
                );
            }
        },
        stop() {
            const mediaRecorder = this.mediaRecorder;
            if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                mediaRecorder.stop();
            }
            this.mediaRecorder = null;

            const mediaStream = this.mediaStream;
            if (mediaStream) {
                mediaStream.getTracks().forEach(track => track.stop());
                mediaStream.oninactive = null;
                this.mediaStream = null;
            }
        },
        checkRecordingSupport() {
            this.environmentError = '';
            this.canRecord = false;
            this.secureUrl = '';
            if (!window.isSecureContext) {
                this.environmentError = `屏幕录制只能在 HTTPS 或 localhost 下使用。当前地址 ${
                    window.location.origin
                } 不是安全上下文，浏览器不会提供屏幕捕获能力。`;
                this.secureUrl = `https://${window.location.hostname}:14173/free-tools/`;
                this.certificateUrl = `http://${window.location.hostname}:14174/hub-test-ca.crt`;
                return false;
            }
            if (
                !navigator.mediaDevices ||
                typeof navigator.mediaDevices.getDisplayMedia !== 'function'
            ) {
                this.environmentError =
                    '当前浏览器不支持屏幕捕获，请使用最新版 Chrome、Edge 或 Firefox。';
                return false;
            }
            if (typeof MediaRecorder === 'undefined') {
                this.environmentError =
                    '当前浏览器不支持 MediaRecorder，无法保存录制内容。';
                return false;
            }
            this.canRecord = true;
            return true;
        },
        showError(title, text) {
            this.$modal.show('dialog', {
                title,
                text
            });
        },
        handleDataAvailable(event) {
            if (event.data.size > 0) {
                this.recordeBlods.push(event.data);
            }
        },
        createPreviewVideo() {
            if (!this.recordeBlods.length) {
                return;
            }
            const mimeType =
                (this.mediaRecorder && this.mediaRecorder.mimeType) ||
                'video/webm';
            const blob = new Blob(this.recordeBlods, {
                type: mimeType
            });
            this.recordeBlods = [];
            if (this.previewUrl) {
                URL.revokeObjectURL(this.previewUrl);
            }
            this.previewUrl = URL.createObjectURL(blob);
        },
        getDisplayMediaOptions() {
            let videoConstraints = {};

            if (this.aspectRatio !== 'default') {
                videoConstraints.aspectRatio = this.aspectRatio;
            }

            if (this.frameRate !== 'default') {
                videoConstraints.frameRate = this.frameRate;
            }

            if (this.cursor !== 'default') {
                videoConstraints.cursor = this.cursor;
            }

            if (this.resolutions !== 'default') {
                if (this.resolutions === 'fit-screen') {
                    videoConstraints.width = screen.width;
                    videoConstraints.height = screen.height;
                }
                if (this.resolutions === '4K') {
                    videoConstraints.width = 3840;
                    videoConstraints.height = 2160;
                }
                if (this.resolutions === '1080p') {
                    videoConstraints.width = 1920;
                    videoConstraints.height = 1080;
                }
                if (this.resolutions === '720p') {
                    videoConstraints.width = 1280;
                    videoConstraints.height = 720;
                }
            }

            return {
                video: videoConstraints,
                audio: false
            };
        }
    }
};
</script>

<style lang="scss">
.screen_record {
    .nya-select {
        margin-bottom: 15px;
    }
    .record-alert {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        margin-bottom: 18px;
        padding: 12px 14px;
        border: 1px solid rgba($color: #f79817, $alpha: 0.38);
        border-radius: 8px;
        background-color: rgba($color: #f79817, $alpha: 0.08);
        color: var(--t1);
        line-height: 1.55;
        i {
            flex: none;
            margin-top: 2px;
            color: #d57b00;
            font-size: 20px;
        }
        strong {
            display: block;
            margin-bottom: 3px;
            font-size: 15px;
        }
        p {
            margin: 0;
            font-size: 14px;
        }
        .record-alert__actions {
            margin-top: 8px;
            word-break: break-all;

            a {
                color: #006fba;
                font-weight: 600;
                text-decoration: underline;
                text-underline-offset: 2px;
            }

            span {
                color: var(--t2);
            }
        }
    }
    .nya-btn:disabled {
        cursor: not-allowed;
        opacity: 0.48;
    }
}
</style>
