/* Aurora AI · 文档处理页
   上传、解析、AI 动作、问答全部走后端 /api/v1/documents。
   能力清单由服务端给出；未接入的动作直接不渲染，页面上出现的按钮就是能用的。 */

const $ = (sel) => document.querySelector(sel);

/* ---------------- 接口层 ---------------- */
const API_BASE = '/api/v1';
/* 与 src/api/backend.ts 的 TOKEN_KEY 保持一致；页面与站内同源，直接读 localStorage */
const TOKEN_KEY = 'boundary_chat_token';

const Api = {
  token() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  },

  async request(path, { method = 'GET', json, form, raw = false, retryOnPassword = true } = {}) {
    const headers = {};
    const token = Api.token();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (json) headers['Content-Type'] = 'application/json';

    let res;
    try {
      res = await fetch(API_BASE + path, {
        method,
        headers,
        body: form || (json ? JSON.stringify(json) : undefined),
      });
    } catch {
      throw new Error('网络异常，无法连接服务，请检查网络后重试');
    }

    if (!res.ok) {
      let message = `请求失败（HTTP ${res.status}）`;
      try {
        const body = await res.json();
        if (body && body.message) message = body.message;
      } catch {
        /* 非 JSON 错误体，保留默认文案 */
      }
      /*
       * 428：服务端本会话里没有登录明文密码（进程重启 / 内存条目过期）。
       * 令牌仍然有效，补一次密码就能继续 —— 让外壳弹框，确认后原请求重试一次。
       */
      if (res.status === 428 && retryOnPassword) {
        const confirmed = await askShellForPassword();
        if (confirmed) {
          return Api.request(path, { method, json, form, raw, retryOnPassword: false });
        }
        throw new Error('需要确认登录密码后才能继续，请刷新页面重试');
      }
      if (res.status === 401) {
        message = '登录状态已失效，请重新登录后再试';
        // 会话过期：本地登录态一并作废，页面回到未登录态，入口交给外壳的登录页
        auth.loggedIn = false;
        auth.user = null;
        state.myDocs = [];
        renderAccount();
        renderMyDocs();
      }
      if (res.status === 402) message = `账户配额不足：${message}`;
      if (res.status === 413) message = '文件超过 30MB，请压缩或拆分后再上传';
      throw new Error(message);
    }

    if (raw) return res;
    if (res.status === 204) return null;
    return res.json();
  },

  capabilities() {
    return Api.request('/documents/capabilities');
  },
  upload(file) {
    const form = new FormData();
    form.append('file', file);
    return Api.request('/documents', { method: 'POST', form });
  },
  sample(format) {
    return Api.request('/documents/samples', { method: 'POST', json: { format } });
  },
  action(id, action, options) {
    return Api.request(`/documents/${id}/actions`, { method: 'POST', json: { action, options } });
  },
  chat(id, message, history, modelKey) {
    return Api.request(`/documents/${id}/chat`, {
      method: 'POST',
      json: { message, history, modelKey: modelKey || null },
    });
  },
  /** 对话模型目录是公开接口，未登录也能拿到，用于渲染模型切换列表 */
  chatModels() {
    return Api.request('/models?type=CHAT', { retryOnPassword: false });
  },
  exportFile(id, format) {
    return Api.request(`/documents/${id}/export?format=${encodeURIComponent(format)}`, { raw: true });
  },
  /** 把处理结果写回源文件同格式：Word 改原文档段落、PDF 转回 PDF、Excel 成表 */
  exportSource(id, text, suffix) {
    return Api.request(`/documents/${id}/export`, {
      method: 'POST',
      json: { text, suffix },
      raw: true,
    });
  },
  /** 动作产出的文件已经存在附件库里，下载走统一的鉴权路由 */
  fileContent(fileId) {
    return Api.request(`/files/${fileId}/content`, { raw: true });
  },
  /** 处理历史：列表只返回摘要，正文按需再取 */
  historyList(params) {
    const query = new URLSearchParams();
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value !== null && value !== undefined && value !== '') query.set(key, value);
    });
    const qs = query.toString();
    return Api.request(`/documents/history${qs ? `?${qs}` : ''}`);
  },
  historyDetail(historyId) {
    return Api.request(`/documents/history/${historyId}`);
  },
  historyRemove(historyId) {
    return Api.request(`/documents/history/${historyId}`, { method: 'DELETE' });
  },
  historyClear() {
    return Api.request('/documents/history', { method: 'DELETE' });
  },
  list() {
    return Api.request('/documents');
  },
  detail(id) {
    return Api.request(`/documents/${id}`);
  },
  remove(id) {
    return Api.request(`/documents/${id}`, { method: 'DELETE' });
  },
};

/* ---------------- 账号：与站内外壳联通 ----------------
   页面跑在 iframe 里，拿不到站内的 pinia，登录态与「个人中心 / 登录」
   两个动作都交给外壳：
     - 外壳 → 页面：{ source:'aurora-shell', type:'auth', loggedIn, user }
     - 页面 → 外壳：{ source:'doc-tools', type:'ready' | 'need-login' | 'open-user-center' }
   直接打开（非嵌入）时退化成整页跳转。 */
const SHELL_SOURCE = 'aurora-shell';
const PAGE_SOURCE = 'doc-tools';
const EMBEDDED = window.self !== window.top;

const auth = {
  /** 是否已收到外壳下发的登录态（未收到时按未登录处理，不做乐观放行） */
  bridged: false,
  loggedIn: false,
  /** { id, username, nickname, avatarUrl } */
  user: null,
};

function postToShell(type) {
  if (!EMBEDDED) return;
  try {
    window.parent.postMessage({ source: PAGE_SOURCE, type }, window.location.origin);
  } catch {
    /* 父窗口不同源（被别的站点嵌入）时静默失败 */
  }
}

/**
 * 请外壳补一次登录密码。
 *
 * 服务端的登录明文密码只存在内存里，后端重启后就没了；此时需要以用户本人身份
 * 登录 New API 的接口会返回 **428**。外壳用统一弹窗收一次密码，确认后回消息，
 * 我们把原请求重试一次即可 —— 不需要退出登录，也不会多问第二次。
 *
 * @returns {Promise<boolean>} 用户确认成功为 true；取消 / 超时 / 非嵌入为 false
 */
let passwordRequest = null;

function askShellForPassword() {
  if (!EMBEDDED) return Promise.resolve(false);
  if (passwordRequest) return passwordRequest.promise;

  let settle;
  const promise = new Promise((resolve) => {
    settle = resolve;
  });
  const finish = (ok) => {
    clearTimeout(timer);
    passwordRequest = null;
    settle(ok);
  };
  const timer = setTimeout(() => finish(false), 60000);
  passwordRequest = { promise, finish };
  postToShell('need-password');
  return promise;
}

/** 外壳确认完密码后回消息（ok=false 表示用户取消） */
function resolvePasswordRequest(ok) {
  if (passwordRequest) passwordRequest.finish(!!ok);
}

/** 上传 / 示例 / 工具 / 提问都要求登录；未登录时把用户送回统一登录页 */
function ensureLogin() {
  if (auth.loggedIn) return true;
  toast('请先登录后再使用文档处理');
  postToShell('need-login');
  if (!EMBEDDED) {
    location.href = `/login?redirect=${encodeURIComponent('/doc-processing')}`;
  }
  return false;
}

function openAccount() {
  if (!auth.loggedIn) {
    ensureLogin();
    return;
  }
  if (EMBEDDED) postToShell('open-user-center');
  else location.href = '/user-center';
}

/**
 * 直接打开本页（非嵌入、或外壳没来得及通信）时，退回读站内缓存的会话。
 * 与 `src/stores/auth.ts` 的 CACHED_SESSION_KEY 一致；同源同浏览器，取到的一定是当前账号。
 */
function readLocalSession() {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const raw = localStorage.getItem('boundary_chat_session');
    if (!token || !raw) return null;
    const cached = JSON.parse(raw);
    if (!cached || cached.token !== token || !cached.user) return null;
    return cached.user;
  } catch {
    return null;
  }
}

/* ---------------- 工具配置 ---------------- */
const TOOLS = {
  PDF: {
    basic: [
      { key: 'extract', label: '提取内容', icon: 'ic-file', color: '#2563eb' },
      // 有渲染引擎时走保真转换（pdf2word），没有时降级为文本重排（toWord）。见 resolveAction()
      { key: 'toWord', label: '转 Word', icon: 'ic-file', color: '#2563eb' },
      { key: 'toImage', label: '转图片', icon: 'ic-image', color: '#f97316' },
      { key: 'merge', label: 'PDF 合并', icon: 'ic-merge', color: '#16a34a' },
      { key: 'split', label: 'PDF 分割', icon: 'ic-split', color: '#8b5cf6' },
      { key: 'encrypt', label: 'PDF 加密', icon: 'ic-lock', color: '#0891b2' },
      { key: 'addWatermark', label: '添加水印', icon: 'ic-drop', color: '#f59e0b' },
    ],
    ai: [
      { key: 'summary', label: '总结', icon: 'ic-sparkle', color: '#dc2626' },
      { key: 'grammar', label: '语法检查与改写建议', icon: 'ic-pen', color: '#2563eb' },
      { key: 'abstract', label: '摘要生成', icon: 'ic-file', color: '#16a34a' },
      { key: 'qa', label: 'AI 问答', icon: 'ic-chat', color: '#8b5cf6' },
      { key: 'translate', label: '多语言翻译', icon: 'ic-translate', color: '#f97316' },
      { key: 'polish', label: '自定义 AI 润色/改写', icon: 'ic-brush', color: '#f59e0b' },
      { key: 'mindmap', label: '转思维导图', icon: 'ic-mindmap', color: '#16a34a' },
    ],
  },
  Word: {
    basic: [
      { key: 'extract', label: '提取内容', icon: 'ic-file', color: '#2563eb' },
      { key: 'toWord', label: '导出 Word', icon: 'ic-download', color: '#2563eb' },
      { key: 'wordImage', label: '转图片', icon: 'ic-image', color: '#f97316' },
      { key: 'word2pdf', label: '转 PDF', icon: 'ic-file', color: '#dc2626' },
    ],
    ai: null, // 与 PDF 共用
  },
  Excel: {
    basic: [
      { key: 'extract', label: '提取内容', icon: 'ic-file', color: '#2563eb' },
      { key: 'excelImage', label: '转图片', icon: 'ic-image', color: '#f97316' },
    ],
    ai: [
      { key: 'qa', label: 'AI 问答', icon: 'ic-chat', color: '#8b5cf6' },
      { key: 'formula', label: '公式计算', icon: 'ic-chart', color: '#2563eb' },
      { key: 'clean', label: '数据清洗', icon: 'ic-brush', color: '#ec4899' },
      { key: 'format', label: '格式化数据', icon: 'ic-table', color: '#8b5cf6' },
    ],
  },
  TXT: {
    basic: [
      { key: 'extract', label: '提取内容', icon: 'ic-file', color: '#2563eb' },
      { key: 'text2word', label: '转为 Word', icon: 'ic-file', color: '#16a34a' },
      { key: 'text2pdf', label: '转为 PDF', icon: 'ic-file', color: '#f97316' },
      { key: 'markdown', label: 'Markdown 格式化', icon: 'ic-drop', color: '#ec4899' },
      { key: 'encoding', label: '编码转换', icon: 'ic-translate', color: '#8b5cf6' },
    ],
    ai: null,
  },
};

const DEFAULT_AI = TOOLS.PDF.ai;

/* 后端未接入时仍按已知清单乐观放行，拿到 capabilities 后再收敛 */
const KNOWN_ACTIONS = new Set([
  'extract', 'summary', 'abstract', 'grammar', 'translate', 'polish',
  'mindmap', 'formula', 'clean', 'format', 'markdown', 'toWord', 'text2word', 'qa',
  'toImage', 'merge', 'split', 'encrypt', 'addWatermark', 'text2pdf', 'encoding',
  'doc2pdf', 'doc2image', 'sheet2image', 'pdf2word',
]);

/**
 * 页面工具 key → 后端 action key。
 *
 * <p>页面上的 key 是给「标签页 × 工具位」用的：Word 标签页的「转图片」和 Excel 标签页的
 * 「转图片」是两个按钮、两个 key，但后端只需要区分源格式就够了。映射放在这里，后端就不必
 * 为一个按钮造一个 action。</p>
 */
const ACTION_ALIASES = {
  word2pdf: 'doc2pdf',
  wordImage: 'doc2image',
  excelImage: 'sheet2image',
  pdf2word: 'pdf2word',
};

/** 工具 key 对应的后端动作；没有别名时就是它自己。 */
function actionKeyOf(toolKey) {
  return ACTION_ALIASES[toolKey] || toolKey;
}

/**
 * 按当前环境挑真正要跑的动作。
 *
 * <p>只有一处需要这种判断：PDF 标签页的「转 Word」。装了渲染引擎时应该走 {@code pdf2word}
 * 保住版式；没装时退回 {@code toWord}（提取文本再重排），至少还能给出可用文件。两个动作
 * 共用一个按钮，页面不必让用户自己选。</p>
 */
function resolveAction(toolKey) {
  if (toolKey === 'toWord' && state.format === 'PDF' && state.rendererAvailable
      && state.actions.has('pdf2word')) {
    return 'pdf2word';
  }
  return actionKeyOf(toolKey);
}

/**
 * 只对一种格式生效的动作。
 *
 * <p>后端按 key 分发，不区分来源格式；Word 标签页上的「文档合并」和 PDF 的「PDF 合并」
 * 是同一个 key，但后端只实现了 PDF 版本。这里按格式收敛，避免用户点了才看到报错。</p>
 */
const TOOL_FORMATS = {
  toImage: ['PDF'],
  merge: ['PDF'],
  split: ['PDF'],
  encrypt: ['PDF'],
  addWatermark: ['PDF'],
  text2pdf: ['TXT'],
  encoding: ['TXT'],
  doc2pdf: ['Word'],
  doc2image: ['Word'],
  sheet2image: ['Excel'],
  pdf2word: ['PDF'],
};

/* ---------------- 状态 ---------------- */
const state = {
  doc: null,          // 后端返回的 DocumentResponse
  format: 'PDF',      // 当前展示的格式标签
  busy: false,
  result: null,       // { label, text, fileFormat, fileName, truncated }
  chat: [],           // [{ role, content }]
  chatModels: [],     // 目录里可见的 CHAT 模型（GET /models?type=CHAT）
  modelKey: '',       // 选中的模型 key；空串表示用站点默认模型
  actions: new Set(KNOWN_ACTIONS),
  rendererAvailable: true,     // 由 capabilities 校正；false 时渲染类工具置灰
  renderingActions: new Set(['doc2pdf', 'doc2image', 'sheet2image', 'pdf2word']),
  maxBytes: 30 * 1024 * 1024,
  myDocs: [],         // 当前账号下的文档（GET /documents）
};

/* ---------------- 工具函数 ---------------- */
function fmtSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtFromName(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return 'PDF';
  if (['doc', 'docx'].includes(ext)) return 'Word';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'Excel';
  if (['txt', 'md'].includes(ext)) return 'TXT';
  return null;
}

function badgeClass(fmt) {
  return { PDF: 'fmt-pdf', Word: 'fmt-word', Excel: 'fmt-excel', TXT: 'fmt-txt' }[fmt] || 'fmt-txt';
}

function badgeText(fmt) {
  return { PDF: 'PDF', Word: 'DOC', Excel: 'XLS', TXT: 'TXT' }[fmt] || 'FILE';
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-show'), 2600);
}

function maxMb() {
  return Math.round(state.maxBytes / 1024 / 1024);
}

function fmtTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------------- 账号渲染 ---------------- */
function displayName() {
  const user = auth.user;
  return (user && (user.nickname || user.username)) || '未登录';
}

/** 头像占位：中文取末字，英文取首字母 */
function initials(name) {
  const text = String(name || '').trim();
  if (!text) return '·';
  return /[\u4e00-\u9fa5]/.test(text) ? text.slice(-1) : text.charAt(0).toUpperCase();
}

function paintAvatar(el, { loggedIn, name, avatarUrl }) {
  if (!loggedIn) {
    el.innerHTML = '<svg><use href="#ic-user"/></svg>';
    return;
  }
  if (avatarUrl) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = avatarUrl;
    img.addEventListener('error', () => { el.textContent = initials(name); });
    el.replaceChildren(img);
    return;
  }
  el.textContent = initials(name);
}

function renderAccount() {
  const loggedIn = auth.loggedIn;
  const name = displayName();
  const card = $('#accountCard');
  card.classList.toggle('is-online', loggedIn);

  paintAvatar($('#accountAvatar'), { loggedIn, name, avatarUrl: loggedIn ? auth.user.avatarUrl : '' });
  $('#accountName').textContent = name;
  $('#accountSub').textContent = loggedIn
    ? (state.myDocs.length ? `账号内 ${state.myDocs.length} 份文档` : '文档与记录保存在账号下')
    : '登录后可上传与保存文档';
  $('#accountAction').textContent = loggedIn ? '个人中心' : '登录';

  const topAvatar = $('#topbarAvatar');
  if (topAvatar) {
    topAvatar.title = loggedIn ? `${name} · 个人中心` : '登录 / 注册';
    paintAvatar(topAvatar, { loggedIn, name, avatarUrl: loggedIn ? auth.user.avatarUrl : '' });
  }

  $('#authBanner').hidden = loggedIn;
}

/* ---------------- 我的文档 ---------------- */
function renderMyDocs() {
  const card = $('#myDocsCard');
  const wrap = $('#myDocsList');
  card.hidden = !auth.loggedIn;
  wrap.innerHTML = '';

  if (!state.myDocs.length) {
    const empty = document.createElement('p');
    empty.className = 'doc-empty';
    empty.textContent = '还没有文档，上传或选择示例后会出现在这里';
    wrap.appendChild(empty);
    return;
  }

  state.myDocs.slice(0, 8).forEach((doc) => {
    const item = document.createElement('div');
    item.className = 'doc-item';
    item.classList.toggle('is-active', !!state.doc && state.doc.id === doc.id);
    item.innerHTML = `
      <span class="fmt-badge ${badgeClass(doc.format)}">${badgeText(doc.format)}</span>
      <div class="doc-item__main">
        <p class="doc-item__name"></p>
        <p class="doc-item__meta"></p>
      </div>
      <button type="button" class="doc-item__del" title="删除这份文档">
        <svg><use href="#ic-trash"/></svg>
      </button>`;
    // 文件名来自用户上传，必须用 textContent 写入
    item.querySelector('.doc-item__name').textContent = doc.name;
    item.querySelector('.doc-item__meta').textContent =
      `${doc.charCount.toLocaleString('zh-CN')} 字 · ${fmtTime(doc.createdAt)}`;

    item.addEventListener('click', (e) => {
      if (e.target.closest('.doc-item__del')) return;
      void openDoc(doc);
    });
    item.querySelector('.doc-item__del').addEventListener('click', (e) => {
      e.stopPropagation();
      void removeDoc(doc);
    });
    wrap.appendChild(item);
  });
}

async function loadMyDocs() {
  if (!auth.loggedIn) {
    state.myDocs = [];
    renderMyDocs();
    renderAccount();
    return;
  }
  try {
    const list = await Api.list();
    state.myDocs = Array.isArray(list) ? list : [];
  } catch {
    // 列表拿不到不影响单篇处理，静默降级
    state.myDocs = [];
  }
  renderMyDocs();
  renderAccount();
}

async function openDoc(item) {
  if (state.busy) return;
  try {
    const doc = await Api.detail(item.id);
    setDoc(doc);
    toast(`已打开「${doc.name}」`);
  } catch (error) {
    toast(error.message);
  }
}

async function removeDoc(item) {
  try {
    await Api.remove(item.id);
    state.myDocs = state.myDocs.filter((doc) => doc.id !== item.id);
    if (state.doc && state.doc.id === item.id) clearDoc();
    renderMyDocs();
    renderAccount();
    toast(`已删除「${item.name}」`);
  } catch (error) {
    toast(error.message);
  }
}

/** 收到外壳下发的登录态：切换账号时先清掉上一位用户的文档与结果 */
function applyAuth(loggedIn, user) {
  const wasLoggedIn = auth.loggedIn;
  auth.bridged = true;
  auth.loggedIn = !!loggedIn;
  auth.user = auth.loggedIn ? user : null;

  renderAccount();
  if (auth.loggedIn) {
    void loadMyDocs();
  } else {
    state.myDocs = [];
    if (wasLoggedIn) clearDoc();
    renderMyDocs();
  }
}


/* ---------------- 渲染工具 ---------------- */
function isAvailable(tool) {
  if (tool.key === 'qa') return true; // 问答是真实能力，只是入口在下方
  const action = resolveAction(tool.key);
  if (!state.actions.has(action)) return false;
  // 动作已实现但本机没装渲染引擎：按「不可用」处理，点击给明确原因而不是 400
  if (state.renderingActions.has(action) && !state.rendererAvailable) return false;
  const only = TOOL_FORMATS[action];
  // 格式不匹配时仍算「已接入」，只是不能在这个标签页用——渲染时按当前格式判断
  return !only || only.includes(state.format);
}

function renderTools() {
  const cfg = TOOLS[state.format] || TOOLS.PDF;
  const basic = cfg.basic || [];
  const ai = cfg.ai || DEFAULT_AI;

  // 不可用的工具直接不渲染：页面上有按钮就等于能点，留一个灰按钮只会让人反复试。
  // 返回渲染出来的数量，好让外层把空掉的整组一起收起来。
  const build = (list, target) => {
    target.innerHTML = '';
    let shown = 0;
    list.forEach((tool) => {
      if (!isAvailable(tool)) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.key = tool.key;
      btn.innerHTML = `
        <svg style="color:${tool.color}"><use href="#${tool.icon}"/></svg>
        <span>${tool.label}</span>`;
      btn.addEventListener('click', () => onToolClick(tool, true));
      target.appendChild(btn);
      shown += 1;
    });
    return shown;
  };

  const basicShown = build(basic, $('#basicTools'));
  const aiShown = build(ai, $('#aiTools'));

  // 整组没有可用的工具时把标题也收掉，避免留下一个空框
  toggleGroup('#basicTools', basicShown);
  toggleGroup('#aiTools', aiShown);
  renderRendererNote();
}

/** Hides the surrounding tool group when nothing inside it survived the filter. */
function toggleGroup(selector, shown) {
  const chips = document.querySelector(selector);
  const group = chips && chips.closest('.tool-group');
  if (group) group.hidden = shown === 0;
}

/**
 * 渲染类工具在没装引擎的机器上会被过滤掉，页面上就少了 4 个按钮且没有任何解释。
 * 这不是「功能没做」，而是「这台机器没配」——留一行说明，否则运维会以为上线漏了功能。
 */
function renderRendererNote() {
  const host = $('#basicTools');
  if (!host) return;
  const group = host.closest('.tool-group');
  if (!group) return;

  let note = group.querySelector('.tool-group-hint');
  const missing = [...state.renderingActions].some((action) => !state.rendererAvailable
    && state.actions.has(action));
  if (!missing) {
    if (note) note.remove();
    return;
  }
  if (!note) {
    note = document.createElement('p');
    note.className = 'tool-group-hint';
    group.appendChild(note);
  }
  note.textContent = '本机未部署文档渲染引擎，Word / Excel 的版式转换暂不可用';
}

/* ---------------- 文档状态 ---------------- */
function setDoc(doc) {
  state.doc = doc;
  state.format = doc.format;
  state.result = null;
  renderTools();
  renderResultEmpty();
  syncUI();
  resetChat();
  renderMyDocs();
  // 「仅当前文档」的范围跟着换了文档，历史列表要重新拉
  if (historyView.open) {
    historyView.activeId = null;
    void loadHistory();
  }
}

function clearDoc() {
  state.doc = null;
  state.result = null;
  renderResultEmpty();
  syncUI();
  resetChat();
  renderMyDocs();
  if (historyView.open) {
    historyView.activeId = null;
    void loadHistory();
  }
}

function syncUI() {
  const doc = state.doc;
  const has = !!doc;

  document.querySelectorAll('.format-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.fmt === state.format);
  });

  const dz = $('#dropzone');
  dz.classList.toggle('is-filled', has);
  dz.classList.toggle('is-busy', !!dz.dataset.busy);
  dz.querySelector('.dz-empty').hidden = has;
  dz.querySelector('.dz-filled').hidden = !has;
  if (has) {
    $('#dzFileName').textContent = doc.name;
    $('#dzFileName').title = doc.name;
    $('#dzFileSize').textContent = `${fmtSize(doc.sizeBytes)} · ${doc.pageCount ? doc.pageCount + ' 页 · ' : ''}${doc.charCount.toLocaleString('zh-CN')} 字`;
  }

  $('#statusDot').classList.toggle('is-ok', has);
  $('#statusName').textContent = has ? doc.name : '暂无上传文档，请先上传。';
  $('#statusName').title = has ? doc.name : '';
  $('#statusMeta').textContent = has
    ? `${fmtSize(doc.sizeBytes)} · ${doc.format} · ${doc.charCount.toLocaleString('zh-CN')} 字`
    : '支持 PDF / DOC / DOCX / XLS / XLSX / TXT';
  const pill = $('#statusPill');
  pill.textContent = has ? '已解析' : '待上传';
  pill.className = has ? 'pill pill-ok' : 'pill pill-idle';

  $('#uploadedPill').hidden = !has;

  $('#fileSlot').querySelector('.slot-empty').hidden = has;
  const slotFile = $('#fileSlot').querySelector('.slot-file');
  slotFile.hidden = !has;
  if (has) {
    $('#slotIcon').innerHTML = `<span class="fmt-badge ${badgeClass(doc.format)}">${badgeText(doc.format)}</span>`;
    $('#slotName').textContent = doc.name;
    $('#slotName').title = doc.name;
    $('#slotSize').textContent = `${fmtSize(doc.sizeBytes)} · ${doc.charCount.toLocaleString('zh-CN')} 字`;
  }

  $('#chatInput').disabled = !has || state.busy;
  $('#sendBtn').disabled = !has || state.busy;
  const chatState = $('#chatState');
  chatState.textContent = has ? '可以提问' : '等待上传';
  chatState.className = has ? 'pill pill-ok' : 'pill pill-plain';
}

/* ---------------- 处理结果 ---------------- */
function renderResultEmpty() {
  $('#resultBody').innerHTML = `
    <div class="result-empty">
      <span class="result-empty-icon"><svg><use href="#ic-mindmap"/></svg></span>
      <p class="result-empty-title">处理结果会显示在这里</p>
      <p class="result-empty-sub">先上传文档，再选择上方的任意工具</p>
    </div>`;
  $('#copyBtn').disabled = true;
  $('#downloadBtn').disabled = true;
  $('#donePill').hidden = true;
}

function renderResultLoading(label) {
  $('#resultBody').innerHTML = `
    <div class="result-loading">
      <div class="spinner"></div>
      <p>正在处理：${label}…</p>
      <p class="result-loading-hint">AI 类动作通常需要 5-30 秒，请勿关闭页面</p>
      <div class="progress"><span id="bar"></span></div>
    </div>`;
  const bar = $('#bar');
  requestAnimationFrame(() => { bar.style.width = '100%'; });
  $('#copyBtn').disabled = true;
  $('#downloadBtn').disabled = true;
  $('#donePill').hidden = true;
}

function renderResultError(message) {
  $('#resultBody').innerHTML = `
    <div class="result-error">
      <p class="result-error-title">处理没有完成</p>
      <p class="result-error-sub" id="resultErrorText"></p>
    </div>`;
  $('#resultErrorText').textContent = message;
  $('#copyBtn').disabled = true;
  $('#downloadBtn').disabled = true;
  $('#donePill').hidden = true;
}

function renderResult(result) {
  state.result = result;
  const docLabel = result.documentName || (state.doc ? state.doc.name : '');
  const when = result.when || new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const tags = [
    `<span class="tag">${escapeHtml(result.label)}</span>`,
    `<span>${escapeHtml(docLabel)}</span>`,
    `<span>·</span>`,
    `<span>${escapeHtml(when)}</span>`,
  ];
  if (result.fromHistory) tags.push('<span class="tag tag-history">历史记录</span>');
  if (result.truncated) tags.push('<span class="tag tag-warn">仅基于节选</span>');
  if (result.fileFormat) tags.push(`<span class="tag tag-file">.${escapeHtml(result.fileFormat)}</span>`);

  $('#resultBody').innerHTML = `
    <div class="result-doc">
      <div class="result-meta">${tags.join('')}</div>
      <div class="result-text" id="resultText"></div>
    </div>`;
  // 纯文本写入，避免模型输出里的尖括号被当成 HTML
  $('#resultText').textContent = result.text;
  $('#copyBtn').disabled = !result.text;
  // 历史里指向的产物可能已被清理，此时没有可下载的内容
  $('#downloadBtn').disabled = !result.fileId && !result.fileFormat && !result.text;
  // 文字类结果会写回源文件同格式，先让用户知道下载的是哪种文件
  const sourceExt = state.doc && state.doc.extension ? state.doc.extension.toUpperCase() : '';
  $('#downloadBtn').title = result.text && !result.fileId && sourceExt
    ? `按源文件格式（${sourceExt}）保存`
    : '下载';
  $('#donePill').hidden = !!result.fromHistory;
}

/** 文件名由用户提供，拼进 innerHTML 前必须转义 */
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

/* ---------------- 上传 ---------------- */
const dropzone = $('#dropzone');
const fileInput = $('#fileInput');

function setUploading(busy, label) {
  dropzone.dataset.busy = busy ? '1' : '';
  if (busy) {
    dzPressedState(label || '正在上传并解析…');
  } else {
    syncUI();
  }
}

function dzPressedState(label) {
  const dz = $('#dropzone');
  dz.classList.add('is-busy');
  dz.querySelector('.dz-empty').hidden = true;
  const filled = dz.querySelector('.dz-filled');
  filled.hidden = false;
  $('#dzFileName').textContent = label;
  $('#dzFileSize').textContent = '请不要关闭页面';
  $('#resetFile').hidden = true;
}

async function handleFile(file) {
  if (!file) return;
  if (!ensureLogin()) return;
  if (state.busy) {
    toast('正在处理中，请稍候');
    return;
  }
  const fmt = fmtFromName(file.name);
  if (!fmt) {
    toast('请上传 PDF / Word / Excel / TXT 文档');
    return;
  }
  if (file.size > state.maxBytes) {
    toast(`文件大小不能超过 ${maxMb()}MB`);
    return;
  }

  state.busy = true;
  setUploading(true, `上传中：${file.name}`);
  try {
    const doc = await Api.upload(file);
    setDoc(doc);
    void loadMyDocs();
    toast(`已解析「${doc.name}」：${doc.charCount.toLocaleString('zh-CN')} 字`);
  } catch (error) {
    clearDoc();
    toast(error.message);
    renderResultError(error.message);
  } finally {
    state.busy = false;
    $('#resetFile').hidden = false;
    setUploading(false);
    fileInput.value = '';
  }
}

dropzone.addEventListener('click', (e) => {
  if (e.target.closest('#resetFile')) return;
  if (state.busy) return;
  fileInput.click();
});

dropzone.addEventListener('keydown', (e) => {
  if (state.busy) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

['dragenter', 'dragover'].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add('is-drag');
  })
);

['dragleave', 'drop'].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-drag');
  })
);

dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) handleFile(file);
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) handleFile(file);
});

$('#resetFile').addEventListener('click', (e) => {
  e.stopPropagation();
  fileInput.value = '';
  clearDoc();
  toast('已清空当前文档');
});

/* 示例文档：走后端内置样例，AI 动作与问答都能直接用 */
$('#exampleGrid').addEventListener('click', async (e) => {
  const item = e.target.closest('.example-item');
  if (!item || state.busy) return;
  if (!ensureLogin()) return;
  const format = item.dataset.fmt;
  state.busy = true;
  toast(`正在载入示例：${item.dataset.name}`);
  try {
    const doc = await Api.sample(format);
    setDoc(doc);
    void loadMyDocs();
    toast(`示例已就绪：${doc.name}`);
  } catch (error) {
    toast(error.message);
  } finally {
    state.busy = false;
    syncUI();
  }
});

/* 格式 Tab：只切换展示的能力列表，处理始终针对当前文档 */
$('#formatTabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.format-tab');
  if (!tab) return;
  state.format = tab.dataset.fmt;
  renderTools();
  syncUI();
});

/* ---------------- 参数弹窗 ----------------
   合并、分割、加密、水印、转图片都需要参数。用原生 <dialog> 而不是自己搭浮层：
   焦点循环、Esc 关闭、背景 inert 都是浏览器实现的，少写一堆状态。 */
const dialogEl = $('#toolDialog');
let dialogResolve = null;
let dialogValidate = null;

function closeToolDialog(result) {
  if (!dialogResolve) return;
  const resolve = dialogResolve;
  dialogResolve = null;
  dialogValidate = null;
  if (dialogEl.open) dialogEl.close();
  resolve(result);
}

function showDialogError(message) {
  let node = $('#toolDialogError');
  if (!node) {
    node = document.createElement('p');
    node.id = 'toolDialogError';
    node.className = 'tool-field__error';
    $('#toolDialogBody').appendChild(node);
  }
  node.textContent = message;
}

function clearDialogError() {
  const node = $('#toolDialogError');
  if (node) node.remove();
}

function readDialogValues() {
  const values = {};
  document.querySelectorAll('#toolDialogBody [data-field]').forEach((wrap) => {
    const name = wrap.dataset.field;
    if (wrap.dataset.type === 'docs') {
      const picked = [...wrap.querySelectorAll('input[type="checkbox"]:checked')]
        .filter((input) => !input.dataset.locked)
        .map((input) => input.value);
      values[name] = picked.join(',');
      return;
    }
    const control = wrap.querySelector('input, select');
    values[name] = control ? control.value : '';
  });
  return values;
}

function buildField(field) {
  const wrap = document.createElement('div');
  wrap.className = 'tool-field';
  wrap.dataset.field = field.name;
  wrap.dataset.type = field.type;

  if (field.label) {
    const label = document.createElement('label');
    label.textContent = field.label;
    if (field.type !== 'docs') label.htmlFor = `tf-${field.name}`;
    wrap.appendChild(label);
  }

  if (field.type === 'docs') {
    wrap.appendChild(buildDocPicker(field));
  } else if (field.type === 'select') {
    const select = document.createElement('select');
    select.id = `tf-${field.name}`;
    (field.options || []).forEach((option) => {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      if (option.value === field.value) node.selected = true;
      select.appendChild(node);
    });
    wrap.appendChild(select);
  } else {
    const input = document.createElement('input');
    input.type = field.type === 'password' ? 'password' : 'text';
    input.id = `tf-${field.name}`;
    if (field.value != null) input.value = field.value;
    if (field.placeholder) input.placeholder = field.placeholder;
    if (field.type === 'password') input.autocomplete = 'new-password';
    wrap.appendChild(input);
  }

  if (field.hint) {
    const hint = document.createElement('p');
    hint.className = 'tool-field__hint';
    hint.textContent = field.hint;
    wrap.appendChild(hint);
  }
  return wrap;
}

/** 当前文档固定在第一行且不可取消，其余 PDF 可勾选 */
function buildDocPicker(field) {
  const picker = document.createElement('div');
  picker.className = 'tool-picker';

  if (field.locked) {
    const row = document.createElement('label');
    row.className = 'tool-picker__item is-locked';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    box.disabled = true;
    box.dataset.locked = '1';
    const name = document.createElement('span');
    name.className = 'tool-picker__name';
    name.textContent = field.locked.name;
    const meta = document.createElement('span');
    meta.className = 'tool-picker__meta';
    meta.textContent = '当前文档';
    row.append(box, name, meta);
    picker.appendChild(row);
  }

  if (!field.docs || field.docs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'tool-picker__empty';
    empty.textContent = '账号下还没有其它 PDF';
    picker.appendChild(empty);
    return picker;
  }

  field.docs.forEach((doc) => {
    const row = document.createElement('label');
    row.className = 'tool-picker__item';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = String(doc.id);
    const name = document.createElement('span');
    name.className = 'tool-picker__name';
    name.textContent = doc.name;
    const meta = document.createElement('span');
    meta.className = 'tool-picker__meta';
    meta.textContent = doc.pageCount ? `${doc.pageCount} 页` : fmtSize(doc.sizeBytes);
    row.append(box, name, meta);
    picker.appendChild(row);
  });
  return picker;
}

function openToolDialog({ title, desc, fields, validate, okText }) {
  $('#toolDialogTitle').textContent = title;
  $('#toolDialogDesc').textContent = desc || '';
  $('#toolDialogDesc').hidden = !desc;
  $('#toolDialogOk').textContent = okText || '开始处理';
  $('#toolDialogBody').innerHTML = '';
  clearDialogError();
  (fields || []).forEach((field) => $('#toolDialogBody').appendChild(buildField(field)));
  dialogValidate = validate || null;

  return new Promise((resolve) => {
    dialogResolve = resolve;
    if (!dialogEl.open) dialogEl.showModal();
    const first = $('#toolDialogBody').querySelector('input:not([data-locked]), select');
    if (first) first.focus();
  });
}

$('#toolForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!dialogResolve) return;
  const values = readDialogValues();
  const error = dialogValidate ? dialogValidate(values) : null;
  if (error) {
    showDialogError(error);
    return;
  }
  closeToolDialog(values);
});

$('#toolDialogCancel').addEventListener('click', () => closeToolDialog(null));
dialogEl.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeToolDialog(null);
});

/**
 * 收集一个动作的参数，返回 {@code null} 表示用户取消。
 *
 * <p>没有参数的动作直接返回默认值，不弹窗——多一次点击对这个页面没有任何价值。</p>
 */
async function collectOptions(tool) {
  const base = defaultOptions(tool.key);
  const doc = state.doc;

  if (tool.key === 'merge') {
    const others = state.myDocs.filter((item) => item.format === 'PDF' && item.id !== doc.id);
    const values = await openToolDialog({
      title: 'PDF 合并',
      desc: '当前文档排在第一份，勾选的 PDF 按列表顺序接在后面。',
      okText: '开始合并',
      fields: [{
        type: 'docs',
        name: 'documentIds',
        label: '选择要合并的文档',
        locked: doc,
        docs: others,
        hint: others.length
          ? '只列出 PDF；同一份文档重复选择会被忽略。'
          : '账号里还没有第二份 PDF，先上传或选择一个示例 PDF。',
      }],
      validate: (v) => (v.documentIds ? null : '至少再勾选一份 PDF 才能合并'),
    });
    return values && { ...base, documentIds: values.documentIds };
  }

  if (tool.key === 'split') {
    const values = await openToolDialog({
      title: 'PDF 分割',
      desc: '留空表示每页拆成一份；也可以写页码范围，按组拆分。结果统一打包成 zip。',
      okText: '开始分割',
      fields: [{
        type: 'text',
        name: 'ranges',
        label: '页码范围',
        placeholder: '例如 1-3,5（留空＝每页一份）',
        hint: '用逗号分隔多组；1-3 会拆成一份 3 页的 PDF。页码从 1 开始。',
      }],
      validate: (v) => (/^[\d\s,，;；~\-－—]*$/.test(v.ranges || '')
        ? null
        : '页码只能包含数字、逗号与连字符，例如 1-3,5'),
    });
    return values && { ...base, ranges: (values.ranges || '').trim() };
  }

  if (tool.key === 'encrypt') {
    const values = await openToolDialog({
      title: 'PDF 加密',
      desc: '用 AES-256 给文件加打开密码。密码只显示一次，忘记无法找回。',
      okText: '加密并下载',
      fields: [{
        type: 'password',
        name: 'password',
        label: '打开密码',
        placeholder: '至少 4 位',
        hint: '加密后仍允许打印与复制，禁止编辑。',
      }],
      validate: (v) => ((v.password || '').length >= 4 ? null : '密码至少 4 位'),
    });
    return values && { ...base, password: values.password };
  }

  if (tool.key === 'addWatermark') {
    const values = await openToolDialog({
      title: '添加水印',
      desc: '水印会以 45° 斜向叠加在每一页的内容之上，不改变原文字层。',
      okText: '添加水印',
      fields: [{
        type: 'text',
        name: 'text',
        label: '水印文字',
        value: '内部资料',
        placeholder: '例如：内部资料 / 机密 / 公司名',
        hint: '文字过长时会自动缩小字号以适配页面。',
      }],
      validate: (v) => ((v.text || '').trim() ? null : '请填写水印文字'),
    });
    return values && { ...base, text: values.text };
  }

  if (tool.key === 'toImage') {
    const values = await openToolDialog({
      title: 'PDF 转图片',
      desc: '逐页渲染为 PNG，打包成 zip 下载。',
      okText: '开始转换',
      fields: [{
        type: 'select',
        name: 'dpi',
        label: '渲染精度',
        value: '150',
        options: [
          { value: '72', label: '72 DPI · 屏幕预览' },
          { value: '150', label: '150 DPI · 常规（推荐）' },
          { value: '300', label: '300 DPI · 印刷，体积大' },
        ],
        hint: '单次最多渲染 60 页，超出部分会跳过。',
      }],
    });
    return values && { ...base, dpi: values.dpi };
  }

  if (tool.key === 'encoding') {
    const values = await openToolDialog({
      title: '编码转换',
      desc: '页面读取时已自动识别 UTF-8 与 GBK，这里决定导出文件用哪种编码。',
      okText: '转换',
      fields: [{
        type: 'select',
        name: 'target',
        label: '目标编码',
        value: 'GBK',
        options: [
          { value: 'GBK', label: 'GBK · 旧版 Windows 软件' },
          { value: 'UTF-8', label: 'UTF-8 · 现代系统与网页' },
        ],
        hint: '内容是同一份文字，只是存盘时的代码页不同。',
      }],
    });
    return values && { ...base, target: values.target };
  }

  if (tool.key === 'word2pdf') {
    return base; // 无参数：直接按原版式转，弹窗只会多一次点击
  }

  if (tool.key === 'wordImage' || tool.key === 'excelImage') {
    const isExcel = tool.key === 'excelImage';
    const values = await openToolDialog({
      title: isExcel ? 'Excel 转图片' : 'Word 转图片',
      desc: isExcel
        ? '按打印版式逐页渲染成 PNG，打包成 zip。表格边框与字体由渲染引擎还原。'
        : '按原版式逐页渲染成 PNG，打包成 zip。字体、段落与表格位置都会保留。',
      okText: '开始转换',
      fields: [{
        type: 'select',
        name: 'dpi',
        label: '渲染精度',
        value: '150',
        options: [
          { value: '72', label: '72 DPI · 屏幕预览，体积小' },
          { value: '150', label: '150 DPI · 常规（推荐）' },
          { value: '300', label: '300 DPI · 印刷，体积大' },
        ],
        hint: '多页会逐页导出，统一放在一个 zip 里。',
      }],
    });
    return values && { ...base, dpi: values.dpi };
  }

  if (tool.key === 'pdf2word') {
    return base; // 版式说明在结果里给出，不需要事先选参数
  }

  return base;
}

/* ---------------- 执行动作 ---------------- */
async function onToolClick(tool, available) {
  if (!ensureLogin()) return;
  if (!state.doc) {
    toast('请先上传或选择一个示例文档');
    return;
  }
  if (!available) {
    const action = resolveAction(tool.key);
    const only = TOOL_FORMATS[action];
    if (state.renderingActions.has(action) && !state.rendererAvailable) {
      toast('服务端没有部署文档渲染引擎，这类转换暂不可用');
    } else if (only) {
      toast(`「${tool.label}」只支持 ${only.join(' / ')} 文档`);
    } else {
      toast(`「${tool.label}」暂未接入后端`);
    }
    return;
  }
  if (state.busy) return;

  if (tool.key === 'qa') {
    $('#chatInput').focus();
    toast('在下方「文档对话」里提问，回答只引用文档内容');
    document.querySelector('.chat-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  if (state.doc.format !== state.format) {
    toast(`当前文档是 ${state.doc.format}，请切回 ${state.doc.format} 标签再处理`);
    state.format = state.doc.format;
    renderTools();
    syncUI();
    return;
  }

  // 参数在发起请求之前收齐：合并、分割、加密这些没有参数就没法执行
  let options;
  try {
    options = await collectOptions(tool);
  } catch (error) {
    toast(error.message);
    return;
  }
  if (!options) return; // 取消

  state.busy = true;
  document.querySelectorAll('.chip').forEach((c) => c.classList.remove('is-busy'));
  const btn = document.querySelector(`.chip[data-key="${tool.key}"]`);
  if (btn) btn.classList.add('is-busy');
  renderResultLoading(tool.label);
  syncUI();

  try {
    const result = await Api.action(state.doc.id, resolveAction(tool.key), options);
    renderResult({
      label: result.label || tool.label,
      text: result.text || '',
      fileFormat: result.fileFormat,
      fileName: result.fileName,
      fileId: result.fileId,
      truncated: result.truncated,
    });
    toast(`「${tool.label}」处理完成`);
    // 刚跑完的动作应该立刻出现在历史里，面板开着就顺手刷一下
    if (historyView.open) void loadHistory();
  } catch (error) {
    renderResultError(error.message);
    toast(error.message);
  } finally {
    state.busy = false;
    document.querySelectorAll('.chip').forEach((c) => c.classList.remove('is-busy'));
    syncUI();
  }
}

/* 页面上没有参数选择器，先用后端默认值；需要时在这里加一行设置即可切换 */
function defaultOptions(action) {
  const options = {};
  if (action === 'summary') options.style = 'quick';
  if (action === 'abstract') options.style = 'standard';
  if (action === 'translate') options.language = '英文';
  if (action === 'polish') options.instruction = '语言更简洁，去掉冗余修饰，保持专业语气';
  return options;
}

/* ---------------- 复制 / 下载 ---------------- */
$('#copyBtn').addEventListener('click', async () => {
  if (!state.result) return;
  try {
    await navigator.clipboard.writeText(state.result.text);
    toast('已复制到剪贴板');
  } catch {
    toast('当前浏览器不支持自动复制');
  }
});

$('#downloadBtn').addEventListener('click', async () => {
  if (!state.result) return;
  const result = state.result;
  try {
    if (result.fileId) {
      // 动作产出的文件已经落在附件库，直接按 id 取字节；文件名以后端建议的为准
      const res = await Api.fileContent(result.fileId);
      const blob = await res.blob();
      saveBlob(blob, result.fileName || `导出.${result.fileFormat || 'bin'}`);
      toast('已开始下载');
      return;
    }
    // 历史记录里的导出类结果没有 fileId，导出需要原文档仍在
    const docId = result.documentId || (state.doc ? state.doc.id : null);
    // 文字类结果写回源文件同格式（Word 改段落、PDF 转回 PDF、Excel 成表）；
    // 后端不支持该格式时退回纯文本，别让下载按钮变成死路。
    if (result.text && docId && !result.fileFormat) {
      try {
        const res = await Api.exportSource(docId, result.text, result.label);
        const blob = await res.blob();
        const ext = (state.doc && state.doc.extension) || 'txt';
        saveBlob(blob, fileNameFrom(res, `${result.label}-结果.${ext}`));
        toast('已按原格式下载');
        return;
      } catch (error) {
        console.warn('[doc-tools] 原格式导出失败，回落为纯文本：', error.message);
      }
    }
    if (result.fileFormat && docId) {
      const res = await Api.exportFile(docId, result.fileFormat);
      const blob = await res.blob();
      saveBlob(blob, result.fileName || `导出.${result.fileFormat}`);
      toast('已开始下载');
      return;
    }
    if (result.fileFormat) {
      toast('原文档已被删除，这份文件无法重新导出');
      return;
    }
    const blob = new Blob([result.text], { type: 'text/plain;charset=utf-8' });
    saveBlob(blob, `${result.label}-结果.txt`);
    toast('已开始下载');
  } catch (error) {
    toast(error.message);
  }
});

function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** 后端在 Content-Disposition 里给了带中文的文件名，优先用它 */
function fileNameFrom(response, fallback) {
  const header = response.headers.get('content-disposition') || '';
  const utf8 = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch (error) {
      console.warn('[doc-tools] 文件名解码失败：', error.message);
    }
  }
  const plain = header.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : fallback;
}

/* ---------------- 处理历史 ----------------
   历史是「结果快照」，不是可重放的任务。点一条只把当时存下的正文 / 附件 id
   重新显示到结果卡片，不重新调用动作——模型换了、字体换了都不该改变旧结果。 */
const historyView = {
  open: false,
  items: [],
  page: 0,
  size: 20,
  total: 0,
  loading: false,
  scope: 'current',   // current = 仅当前文档，all = 全部
  keyword: '',
  activeId: null,
  requestId: 0,       // 搜索有竞态：只认最后一次发出的请求
};

function historyQuery(appendPage) {
  const params = {
    scope: historyView.scope,
    keyword: historyView.keyword,
    page: appendPage ? historyView.page : 0,
    size: historyView.size,
  };
  // 「仅当前文档」但还没上传文档时，退化成全部，免得列表永远是空的
  if (historyView.scope === 'current' && state.doc) {
    params.documentId = state.doc.id;
  }
  return params;
}

function renderHistoryState(kind, message) {
  const list = $('#historyList');
  if (kind === 'loading') {
    list.innerHTML = '<div class="history-loading">正在读取处理历史…</div>';
    return;
  }
  if (kind === 'error') {
    list.innerHTML = '<div class="history-empty history-load-error"></div>';
    list.firstElementChild.textContent = message;
    return;
  }
  list.innerHTML = `<div class="history-empty">${escapeHtml(message)}</div>`;
}

function historyItemHtml(item) {
  const failed = item.status === 'FAILED';
  const bits = [`<span>${escapeHtml(fmtTime(item.createdAt))}</span>`];
  if (failed) {
    bits.push('<span class="history-item__error">失败</span>');
  } else {
    if (item.charCount > 0) bits.push(`<span>${item.charCount.toLocaleString('zh-CN')} 字</span>`);
    if (item.fileFormat) bits.push(`<span>.${escapeHtml(item.fileFormat)}</span>`);
    if (item.truncated) bits.push('<span>仅基于节选</span>');
  }
  if (item.durationMs) bits.push(`<span>${(item.durationMs / 1000).toFixed(1)}s</span>`);

  return `
    <div class="history-item${historyView.activeId === item.id ? ' is-active' : ''}"
         role="button" tabindex="0" data-history-id="${item.id}">
      <div class="history-item__body">
        <div class="history-item__top">
          <span class="history-item__label${failed ? ' is-failed' : ''}">${escapeHtml(item.label || item.action)}</span>
          <span class="history-item__doc">${escapeHtml(item.documentName)}</span>
        </div>
        <div class="history-item__meta">${bits.join('')}</div>
      </div>
      <button class="history-item__del" type="button" data-history-del="${item.id}" aria-label="删除这条历史">
        <svg><use href="#ic-trash"/></svg>
      </button>
    </div>`;
}

function renderHistoryList() {
  const list = $('#historyList');
  $('#historyCount').textContent = historyView.total > 0 ? `共 ${historyView.total} 条` : '';
  $('#historyMoreWrap').hidden = historyView.items.length >= historyView.total;

  if (!historyView.items.length) {
    renderHistoryState('empty', historyView.keyword
      ? `没有匹配「${historyView.keyword}」的历史`
      : (historyView.scope === 'current'
        ? '这份文档还没有处理记录，跑一个工具试试'
        : '还没有任何处理记录'));
    return;
  }
  list.innerHTML = historyView.items.map(historyItemHtml).join('');
}

async function loadHistory({ append = false } = {}) {
  if (!ensureLogin()) return;
  if (historyView.loading) return;

  historyView.loading = true;
  const ticket = ++historyView.requestId;
  if (!append) historyView.page = 0;
  if (!append) renderHistoryState('loading');

  try {
    const data = await Api.historyList(historyQuery(append));
    // 搜索时先发的请求可能后到，晚到的结果必须丢掉
    if (ticket !== historyView.requestId) return;

    const items = Array.isArray(data.items) ? data.items : [];
    historyView.items = append ? historyView.items.concat(items) : items;
    historyView.total = data.total ?? historyView.items.length;
    historyView.page = (data.page ?? historyView.page) + 1;
    renderHistoryList();
  } catch (error) {
    if (ticket !== historyView.requestId) return;
    renderHistoryState('error', error.message);
  } finally {
    if (ticket === historyView.requestId) historyView.loading = false;
  }
}

function openHistory(open) {
  historyView.open = open;
  const card = $('#historyCard');
  card.hidden = !open;
  $('#historyBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    // 打开面板时按当前文档刷新一次，保证看到的是刚跑完的动作
    void loadHistory();
  }
}

async function openHistoryItem(historyId) {
  if (!ensureLogin()) return;
  historyView.activeId = historyId;
  document.querySelectorAll('.history-item').forEach((el) => {
    el.classList.toggle('is-active', Number(el.dataset.historyId) === historyId);
  });

  try {
    const detail = await Api.historyDetail(historyId);
    if (detail.status === 'FAILED') {
      renderResultError(detail.errorMessage || '这次处理没有完成');
      toast('这条历史是一次失败的记录');
      return;
    }
    renderResult({
      label: detail.label || detail.action,
      text: detail.text || '',
      fileFormat: detail.fileFormat,
      fileName: detail.fileName,
      fileId: detail.fileId,
      truncated: detail.truncated,
      // 回看时用快照里的时间与文档名，而不是「现在」和「当前文档」
      when: fmtTime(detail.createdAt),
      documentName: detail.documentName,
      documentId: detail.documentId,
      fromHistory: true,
    });
    $('#resultBody').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    toast('已载入历史结果');
  } catch (error) {
    toast(error.message);
  }
}

async function removeHistoryItem(historyId) {
  if (!ensureLogin()) return;
  try {
    await Api.historyRemove(historyId);
    historyView.items = historyView.items.filter((item) => item.id !== historyId);
    historyView.total = Math.max(0, historyView.total - 1);
    if (historyView.activeId === historyId) {
      historyView.activeId = null;
      renderResultEmpty();
    }
    renderHistoryList();
    toast('已删除这条历史');
  } catch (error) {
    toast(error.message);
  }
}

$('#historyBtn').addEventListener('click', () => openHistory(!historyView.open));
$('#historyClose').addEventListener('click', () => openHistory(false));

$('#historyScope').addEventListener('change', (event) => {
  historyView.scope = event.currentTarget.value;
  void loadHistory();
});

let historySearchTimer;
$('#historySearch').addEventListener('input', (event) => {
  historyView.keyword = event.currentTarget.value.trim();
  clearTimeout(historySearchTimer);
  // 输入时不打请求，停手 300ms 再查
  historySearchTimer = setTimeout(() => void loadHistory(), 300);
});

$('#historyMore').addEventListener('click', () => void loadHistory({ append: true }));

$('#historyClear').addEventListener('click', async () => {
  if (!ensureLogin()) return;
  if (!historyView.total) {
    toast('当前没有可清空的历史');
    return;
  }
  if (!window.confirm(`清空全部 ${historyView.total} 条处理历史？\n\n只删除历史记录，文档与已生成的文件不受影响。`)) return;
  try {
    await Api.historyClear();
    historyView.items = [];
    historyView.total = 0;
    historyView.activeId = null;
    renderHistoryList();
    toast('处理历史已清空');
  } catch (error) {
    toast(error.message);
  }
});

$('#historyList').addEventListener('click', (event) => {
  const del = event.target.closest('[data-history-del]');
  if (del) {
    event.stopPropagation();
    void removeHistoryItem(Number(del.dataset.historyDel));
    return;
  }
  const row = event.target.closest('[data-history-id]');
  if (row) void openHistoryItem(Number(row.dataset.historyId));
});

$('#historyList').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const row = event.target.closest('[data-history-id]');
  if (!row) return;
  event.preventDefault();
  void openHistoryItem(Number(row.dataset.historyId));
});

/* ---------------- 文档对话 ---------------- */
function resetChat() {
  state.chat = [];
  $('#chatBody').innerHTML = state.doc
    ? '<div class="chat-empty"><p>文档已就绪，试试问「这份文档的核心结论是什么？」</p></div>'
    : '<div class="chat-empty"><p>上传文档后，可以直接问「这份文档的核心结论是什么？」</p></div>';
}

function appendMessage(role, text) {
  const empty = $('#chatBody').querySelector('.chat-empty');
  if (empty) empty.remove();

  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  wrap.appendChild(bubble);
  $('#chatBody').appendChild(wrap);
  $('#chatBody').scrollTop = $('#chatBody').scrollHeight;
  return bubble;
}

/* ---------------- 对话模型切换 ---------------- */
const MODEL_STORE_KEY = 'doc_tools_chat_model';

function selectedModel() {
  return state.chatModels.find((model) => model.modelKey === state.modelKey) || null;
}

function renderModelTrigger() {
  const chosen = selectedModel();
  $('#modelTriggerLabel').textContent = chosen ? chosen.modelName || chosen.modelKey : '站点默认模型';
  $('#modelTrigger').disabled = state.chatModels.length === 0;
  $('#modelHint').textContent = state.chatModels.length
    ? `切换后对下一条提问生效 · ${state.chatModels.length} 个可选`
    : '暂无可用模型';
}

function modelMenuItem({ key, name, desc, meta, active }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `model-item${active ? ' is-active' : ''}`;
  btn.dataset.key = key;
  btn.setAttribute('role', 'option');
  btn.setAttribute('aria-selected', active ? 'true' : 'false');

  const body = document.createElement('span');
  body.className = 'model-item__body';
  const title = document.createElement('span');
  title.className = 'model-item__name';
  title.textContent = name;
  body.appendChild(title);
  if (desc) {
    const sub = document.createElement('span');
    sub.className = 'model-item__desc';
    sub.textContent = desc;
    body.appendChild(sub);
  }
  if (meta) {
    const metaRow = document.createElement('span');
    metaRow.className = 'model-item__meta';
    metaRow.textContent = meta;
    body.appendChild(metaRow);
  }
  btn.appendChild(body);

  const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  check.setAttribute('class', 'model-item__check');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#ic-check');
  check.appendChild(use);
  btn.appendChild(check);
  return btn;
}

function renderModelMenu() {
  const menu = $('#modelMenu');
  menu.innerHTML = '';

  menu.appendChild(modelMenuItem({
    key: '',
    name: '站点默认模型',
    desc: '跟随站点配置，不指定具体版本',
    meta: null,
    active: !state.modelKey,
  }));

  state.chatModels.forEach((model) => {
    const metaParts = [];
    if (model.company) metaParts.push(model.company);
    if (typeof model.consumePoints === 'number') metaParts.push(`${model.consumePoints} 积分/次`);
    if (model.contextWindow) metaParts.push(`上下文 ${Math.round(model.contextWindow / 1000)}K`);
    menu.appendChild(modelMenuItem({
      key: model.modelKey,
      name: model.modelName || model.modelKey,
      desc: model.description || '',
      meta: metaParts.join(' · '),
      active: model.modelKey === state.modelKey,
    }));
  });
}

function openModelMenu(open) {
  const menu = $('#modelMenu');
  const trigger = $('#modelTrigger');
  const next = open === undefined ? menu.hidden : open;
  if (next) renderModelMenu();
  menu.hidden = !next;
  trigger.setAttribute('aria-expanded', next ? 'true' : 'false');
}

function pickModel(key) {
  state.modelKey = key || '';
  persistModelKey();
  renderModelTrigger();
  openModelMenu(false);
  const chosen = selectedModel();
  toast(chosen ? `已切换到 ${chosen.modelName || chosen.modelKey}` : '已切回站点默认模型');
}

function persistModelKey() {
  try {
    if (state.modelKey) localStorage.setItem(MODEL_STORE_KEY, state.modelKey);
    else localStorage.removeItem(MODEL_STORE_KEY);
  } catch {
    /* 隐私模式下写不了，只影响下次打开时记住选择 */
  }
}

async function loadChatModels() {
  try {
    const catalog = await Api.chatModels();
    state.chatModels = Array.isArray(catalog.models) ? catalog.models : [];
  } catch {
    // 目录拿不到不影响提问，后端仍会按站点默认模型处理
    state.chatModels = [];
  }
  let stored = '';
  try {
    stored = localStorage.getItem(MODEL_STORE_KEY) || '';
  } catch {
    stored = '';
  }
  state.modelKey = stored && state.chatModels.some((m) => m.modelKey === stored) ? stored : '';
  renderModelTrigger();
}

$('#modelTrigger').addEventListener('click', (event) => {
  event.stopPropagation();
  openModelMenu($('#modelMenu').hidden);
});

$('#modelMenu').addEventListener('click', (event) => {
  const item = event.target.closest('.model-item');
  if (!item) return;
  pickModel(item.dataset.key);
});

document.addEventListener('click', (event) => {
  if ($('#modelMenu').hidden) return;
  if (!event.target.closest('#modelPicker')) openModelMenu(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#modelMenu').hidden) {
    openModelMenu(false);
    $('#modelTrigger').focus();
  }
});

$('#chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const question = input.value.trim();
  if (!question || !state.doc || state.busy) return;
  if (!ensureLogin()) return;

  appendMessage('user', question);
  input.value = '';

  const bubble = appendMessage('assistant', '');
  bubble.classList.add('typing');
  bubble.innerHTML = '<i></i><i></i><i></i>';

  state.busy = true;
  syncUI();
  try {
    const reply = await Api.chat(state.doc.id, question, state.chat, state.modelKey);
    bubble.classList.remove('typing');
    bubble.textContent = reply.answer;
    const byline = document.createElement('span');
    byline.className = 'bubble-model';
    byline.textContent = `由 ${reply.modelName || reply.modelKey || '站点默认模型'} 回答`;
    bubble.appendChild(byline);
    state.chat.push({ role: 'user', content: question });
    state.chat.push({ role: 'assistant', content: reply.answer });
    if (reply.truncated) {
      toast('文档较长，回答仅基于节选内容');
    }
    // 选中的模型已下线时后端会回落到站点默认，这里把选择器同步成实际出答的模型
    if (reply.modelKey && state.modelKey && reply.modelKey !== state.modelKey) {
      state.modelKey = reply.modelKey;
      persistModelKey();
      renderModelTrigger();
      toast(`原模型不可用，已切换到 ${reply.modelName || reply.modelKey}`);
    }
  } catch (error) {
    bubble.classList.remove('typing');
    bubble.textContent = `回答失败：${error.message}`;
  } finally {
    state.busy = false;
    syncUI();
    $('#chatBody').scrollTop = $('#chatBody').scrollHeight;
  }
});

/* ---------------- 侧边栏 ---------------- */
$('#sidebarToggle').addEventListener('click', () => {
  if (window.matchMedia('(max-width: 900px)').matches) {
    document.body.classList.toggle('sidebar-open');
  } else {
    document.body.classList.toggle('sidebar-collapsed');
  }
});

/* ---------------- 账号入口 ---------------- */
$('#accountAction').addEventListener('click', openAccount);
$('#topbarAvatar').addEventListener('click', openAccount);
$('#authBannerBtn').addEventListener('click', openAccount);

/* 外壳下发的登录态：登录 / 退出 / 换账号都会重推一次 */
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  const data = event.data || {};
  if (data.source !== SHELL_SOURCE) return;
  if (data.type === 'auth') applyAuth(data.loggedIn, data.user);
  // 外壳补完登录密码：放行等待中的 428 请求，让它重试
  if (data.type === 'password') resolvePasswordRequest(data.ok);
});

/* ---------------- 初始化 ---------------- */
async function init() {
  $('#maxSizeText').textContent = maxMb();
  $('#maxSizeText2').textContent = maxMb();
  renderTools();
  renderResultEmpty();
  syncUI();
  resetChat();
  renderAccount();
  renderMyDocs();
  renderModelTrigger();
  loadChatModels();

  try {
    const caps = await Api.capabilities();
    if (Array.isArray(caps.actions)) {
      state.actions = new Set(caps.actions);
    }
    // 渲染引擎是「实现了但本机可能没部署」的一部分，只有后端知道
    if (typeof caps.rendererAvailable === 'boolean') {
      state.rendererAvailable = caps.rendererAvailable;
    }
    if (Array.isArray(caps.renderingActions) && caps.renderingActions.length) {
      state.renderingActions = new Set(caps.renderingActions);
    }
    if (caps.maxUploadBytes > 0) {
      state.maxBytes = caps.maxUploadBytes;
      $('#maxSizeText').textContent = maxMb();
      $('#maxSizeText2').textContent = maxMb();
    }
    renderTools();
  } catch {
    // 能力清单拿不到时保留乐观清单，具体错误在点按钮时才提示
  }
  syncUI();

  // 告诉外壳「脚本已就绪」，请它补发一次登录态（首帧 postMessage 可能早于监听注册）
  postToShell('ready');

  // 兜底：外壳迟迟没下发（直接打开本页 / 外壳版本较旧）时，用本地会话自证登录态
  setTimeout(() => {
    if (auth.bridged) return;
    const user = readLocalSession();
    applyAuth(!!user, user);
  }, 1200);
}

init();

/* ---------------- 视图切换：文档处理 / 使用文档 ---------------- */
const VIEW_CARDS = {
  workspace: ['upload', 'mydocs', 'status', 'notes'],
  docs: ['toc'],
};

function setView(view) {
  const workspace = document.getElementById('workspaceView');
  const docs = document.getElementById('docsView');
  if (!workspace || !docs) return;

  document.querySelectorAll('.side-nav-item').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === view);
  });

  document.querySelectorAll('[data-card]').forEach((card) => {
    card.hidden = !VIEW_CARDS[view].includes(card.dataset.card);
  });

  // 「我的文档」是否显示还取决于登录态，交回给渲染函数判定
  if (view === 'workspace') renderMyDocs();

  workspace.hidden = view !== 'workspace';
  docs.hidden = view !== 'docs';

  document.title = view === 'docs' ? '使用文档 · Aurora AI' : '文档处理 · Aurora AI';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('.side-nav-item').forEach((btn) => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});

// 文档页内的锚点：平滑滚动到对应小节
document.querySelectorAll('#docsView a[href^="#doc-"]').forEach((link) => {
  link.addEventListener('click', (e) => {
    const target = document.querySelector(link.getAttribute('href'));
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});
