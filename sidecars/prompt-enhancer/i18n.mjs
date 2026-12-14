/**
 * 双语界面文案。中文为源文（key 即中文原文），英文为映射；
 * 未命中的条目自动回退中文，所以新增文案不会因为漏翻而崩。
 */

export const LOCALES = ['auto', 'zh', 'en'];

/** 面板静态文案（{{t:中文}} 标记）与动态文案（T('中文 {n}', {...})）共用一张表。 */
export const PANEL_EN = {
  // 标题区
  '指令增强': 'Prompt Enhancer',
  '还原 WorkBuddy 输入框「✨ 增强」交互 · 自动结合当前工作区上下文 · 快捷键': 'Recreates WorkBuddy\'s "✨ Enhance" composer flow · blends current workspace context · shortcut',
  '界面语言': 'Language',
  '跟随系统': 'System',

  // 运行状态
  '运行状态': 'Status',
  '刷新': 'Refresh',
  '输入框按钮注入': 'Composer button injection',
  '检测中…': 'Checking…',
  '内置模型通道（免 Key）': 'Built-in model channel (no key)',
  '当前识别工作区': 'Detected workspace',
  '已注入 {n} 个窗口': 'Injected into {n} window(s)',
  '已连接，等待窗口': 'Connected, waiting for a window',
  '未连接': 'Not connected',
  '提示：{err}': 'Note: {err}',
  '可用': 'Available',
  '不可用': 'Unavailable',
  '会话 {id}': 'Session {id}',
  '自动识别': 'Auto-detect',
  '本次运行已增强 {ok}/{total} 次': 'Enhanced {ok}/{total} this session',
  ' · 最近引擎 {engine} · {ms}ms': ' · last engine {engine} · {ms}ms',

  // 基础开关
  '基础开关': 'Basics',
  '在输入框显示「✨ 增强」按钮': 'Show the "✨ Enhance" button in the composer',
  '自动结合当前工作区上下文': 'Blend current workspace context',
  '目录树、技术栈、与草稿相关的真实文件路径、Git 未提交改动、AGENTS.md / GEMINI.md 规范摘要': 'Directory tree, tech stack, real file paths relevant to your draft, uncommitted Git changes, AGENTS.md / GEMINI.md rules',
  '参考当前对话最近几轮内容': 'Reference the last few turns of this conversation',
  '无项目时借用最近会话上下文': 'Borrow the latest conversation context outside a project',
  '关闭时，未归属任何项目的对话不会附带工作区信息（避免串到别的项目）；打开后会按最近一个会话推测工作区，仅供全局对话使用': 'When off, chats outside any project carry no workspace context (prevents cross-project bleed). When on, the workspace is guessed from the most recent conversation — global chats only.',
  '启用 Alt+E / Ctrl+Shift+E 快捷键': 'Enable Alt+E / Ctrl+Shift+E',
  '按钮仅显示图标': 'Icon-only button',

  // 风格与引擎
  '默认增强风格': 'Default style',
  '增强引擎': 'Engine',
  '🧭 自动（推荐）': '🧭 Auto (recommended)',
  '已配 API 优先 → 内置模型 → 离线模板兜底': 'Configured API → built-in model → offline template',
  '🪐 Antigravity 内置': '🪐 Antigravity built-in',
  '免 Key，临时会话调用 Flash Lite，用完即删': 'No key; a throwaway conversation with Flash Lite',
  '⚡ 自定义极速 API': '⚡ Custom API',
  'DeepSeek / Gemini / OpenAI 兼容，通常 1~3 秒': 'DeepSeek / Gemini / OpenAI-compatible, usually 1–3s',
  '📴 离线模板': '📴 Offline template',
  '0 延迟，基于工作区扫描结果做规则化结构增强': 'Zero latency; rule-based structure from the workspace scan',
  '内置模型': 'Built-in model',
  '↻ 刷新': '↻ Refresh',
  '刷新中…': 'Refreshing…',
  '兼容别名': 'Compatible aliases',
  '推荐（{n}）': 'Recommended ({n})',
  '全部可用（{n}）': 'All available ({n})',
  '（当前值，不在列表中）': ' (current value, not in list)',
  '当前：{name}': 'Current: {name}',
  '（自动映射到当前最快的 Flash 模型）': ' (maps to the fastest Flash model)',
  ' · 额度充足': ' · quota ample',
  ' · 剩余 {p}%': ' · {p}% left',
  ' · 尚未获取到模型列表，点「↻ 刷新」重试': ' · model list not loaded yet, hit "↻ Refresh"',
  ' · 该 ID 不在当前版本列表中，可能已失效': ' · this ID is not in the current list and may be stale',
  ' · 列表来自缓存': ' · list from cache',
  ' · 离线兜底列表': ' · offline fallback list',
  '⚠ 该模型额度接近耗尽，建议切换到其它模型或配置自定义 API · ': '⚠ This model is almost out of quota; switch model or configure a custom API · ',
  '模型列表已更新 · {n} 个': 'Model list updated · {n}',
  '刷新失败': 'Refresh failed',

  // API 配置
  '服务商预设': 'Provider preset',
  '协议': 'Protocol',
  'OpenAI 兼容 (chat/completions)': 'OpenAI-compatible (chat/completions)',
  'Google Gemini (generateContent)': 'Google Gemini (generateContent)',
  '模型名称': 'Model',
  '仅保存在本机插件数据目录（0600）': 'Stored locally in the plugin data dir (0600)',
  '保存': 'Save',
  '已保存 {key}': 'Saved {key}',
  '本地 Ollama 无需 Key': 'Local Ollama needs no key',
  '未配置': 'Not configured',
  '测试连接': 'Test connection',
  '测试中…': 'Testing…',
  '无响应': 'No response',
  '连接失败': 'Connection failed',
  '✓ 连接正常 · {ms}ms': '✓ Connected · {ms}ms',
  '✗ {err}': '✗ {err}',
  '超时（秒）': 'Timeout (s)',

  // 约束
  '附加全局约束（可选）': 'Extra global constraints (optional)',
  '例如：所有改动必须附带单元测试；回复与注释一律使用简体中文；禁止引入新依赖': 'e.g. every change ships with tests; reply and comment in English; no new dependencies',
  '保存约束': 'Save constraints',
  '附加约束已保存': 'Constraints saved',

  // 试一试
  '试一试': 'Try it',
  '与输入框按钮共用同一引擎': 'shares the composer engine',
  '输入一句粗糙想法，例如：给这个插件加个设置页，能改快捷键': 'Type a rough idea, e.g. add a settings page that lets me change shortcuts',
  '指定工作区路径（留空则自动识别当前会话工作区）': 'Workspace path (empty = auto-detect)',
  '预览上下文': 'Preview context',
  '增强': 'Enhance',
  '✦ 增强中…': '✦ Enhancing…',
  '复制': 'Copy',
  '填入主输入框': 'Fill composer',
  '扫描中…': 'Scanning…',
  '扫描失败': 'Scan failed',
  '请先输入草稿': 'Type a draft first',
  '增强失败': 'Enhancement failed',
  '完成 · {engine} · {ms}ms': 'Done · {engine} · {ms}ms',
  '已复制': 'Copied',
  '复制失败，请手动选择': 'Copy failed, select manually',
  '已填入主对话输入框': 'Filled into the composer',
  '填入失败': 'Fill failed',
  '关联文件：': 'Related files: ',
  'Git 改动：': 'Git changes: ',
  '已参考最近 {n} 条对话': 'Used the last {n} turns',
  '全局对话': 'Global chat',

  // 历史
  '最近增强记录': 'Recent enhancements',
  '清空': 'Clear',
  '暂无记录': 'No records yet',

  // 通用提示
  '已保存': 'Saved',
  '已切换增强引擎': 'Engine switched',
  '已切换默认风格': 'Style switched',
  '已切换内置模型': 'Built-in model switched',
  '已切换到 {name}': 'Switched to {name}',
  '已更新按钮样式': 'Button style updated',
  'API Key 已保存到本机': 'API key saved locally',
  '加载失败：{err}': 'Load failed: {err}',
  '未知错误': 'unknown error',

  // 风格预设补充映射
  '⚔️ 其他 AI 和我说……': '⚔️ Another AI told me…',
  '找茬': 'Skeptic',
  '把别家 AI 结论改写成挑剔的对抗性质询提示词：让下游 AI 逐条找反例、挑漏洞与伪前提，禁止和稀泥': 'Rewrites another AI\'s claims into a sharp adversarial audit prompt so the target AI hunts counterexamples, logic gaps, and broken premises—no sycophancy.',
};

/** 输入框（页面运行时）的提示文案。 */
export const PAGE_EN = {
  '增强': 'Enhance',
  '✨ 增强': '✨ Enhance',
  '正在结合当前工作区增强指令…（点击取消）': 'Enhancing with workspace context… (click to cancel)',
  'WorkBuddy 同款提示词增强（当前风格：{style} · 快捷键 Alt+E）': 'WorkBuddy-style prompt enhancement (style: {style} · Alt+E)',
  '自动结合当前工作区目录树、关联文件路径与对话上下文原地润色': 'Rewrites in place using the workspace tree, related files and conversation context',
  '未找到当前对话输入框': 'Composer not found',
  '已取消指令增强': 'Enhancement cancelled',
  '请先在输入框写下简短想法，再点击 ✨ 一键增强': 'Type a short idea first, then hit ✨ Enhance',
  '已附加 {n} 个文件，但还没有写具体需求': '{n} attachment(s) added, but no request yet',
  '指令增强失败': 'Enhancement failed',
  '↩ 已恢复增强前的原始草稿': '↩ Original draft restored',
  '已切换增强风格：{style}': 'Style switched: {style}',
  '✈ 已填入主对话输入框': 'Filled into the composer',
  '✓ 已填入主对话输入框': 'Filled into the composer',
  '未写入输入框：存在未识别元素或结构异常': 'Not written: unrecognized element or structure anomaly',
  '已结合「{ws}」': 'Using "{ws}"',
  ' ({n} 个关联文件)': ' ({n} related files)',
  '已完成结构化增强': 'Structured enhancement done',
  '工作区由最近会话推测': 'workspace inferred from the latest conversation',
  '已保留 {n} 个附件': '{n} attachment(s) kept',
  '可直接发送或点 ↩ 还原': 'send it, or hit ↩ to revert',
  '可直接发送': 'ready to send',
  '检测到 {n} 个未识别的输入框元素（可能是附件），已复制增强结果，未改动输入框': 'Found {n} unrecognized composer element(s) (likely attachments). Result copied; composer untouched.',
  '写入可能影响附件，已复制增强结果，可按 ↩ 恢复原始草稿': 'Writing might affect attachments. Result copied; press ↩ to restore the draft.',
  '正文与 {n} 个附件交错，已复制增强结果（附件未被改动，请手动替换文字）': 'Text interleaves with {n} attachment(s). Result copied — replace the text manually.',
  '写入输入框失败，增强后指令已复制到剪贴板': 'Could not write to the composer; result copied to clipboard',
  '还原': 'Revert',
  '立即增强': 'Enhance now',
  '增强风格': 'Style',
  '增强中…': 'Enhancing…',
  '恢复增强前的原始输入草稿': 'Restore the draft from before enhancement',
  '切换增强风格与工作区感知开关 ({style})': 'Change style and workspace switch ({style})',
  '自动结合当前工作区结构与关联文件': 'Blend current workspace structure and related files',
  '自动结合当前工作区上下文': 'Blend current workspace context',
  '已增强选中片段': 'Enhanced selected fragment',
  '⚔️ 其他 AI 和我说……': '⚔️ Another AI told me…',
  '找茬': 'Skeptic',
  '把别家 AI 结论改写成挑剔的对抗性质询提示词：让下游 AI 逐条找反例、挑漏洞与伪前提，禁止和稀泥': 'Rewrites another AI\'s claims into a sharp adversarial audit prompt so the target AI hunts counterexamples, logic gaps, and broken premises—no sycophancy.',
};

/** 引擎与网络层错误：以 code + params 形式返回，由展示层按语言渲染。 */
export const ERROR_ZH = {
  NO_API_KEY: '尚未填写外部 API Key，请在右侧「指令增强」面板配置或切换为内置模型',
  API_URL_MODEL_MISSING: '外部 API 的 Base URL 或模型名称未配置',
  API_HTTP_ERROR: '{detail} (HTTP {status} · {url})',
  API_EMPTY: '外部 API 返回内容为空（{url}）',
  GEMINI_HTTP_ERROR: '{detail} (HTTP {status} · {url})',
  GEMINI_EMPTY: 'Gemini API 返回内容为空',
  NET_TIMEOUT: 'API 请求超时或被取消（{url}）',
  NET_DNS: '无法解析 API 域名，请检查 Base URL（{url}）',
  NET_REFUSED: 'API 端口拒绝连接，服务未启动或端口写错（{url}）',
  NET_TLS: 'TLS 握手失败，可能是证书或代理问题（{url}）',
  NET_PROXY: '代理连接失败，本地代理可能不可用（{url}）',
  NET_UNREACHABLE: '无法连接 API，网络不可达或 Base URL 有误（{url}）：{detail}',
  BUILTIN_NO_CREDENTIALS: '未检测到 Antigravity 本地服务凭据 (ANTIGRAVITY_LS_ADDRESS)',
  UNKNOWN_MODEL: '内置模型 "{model}" 在当前 Antigravity 版本不可用，请在侧边面板「内置模型」中刷新列表后重新选择',
  BUILTIN_CREATE_FAILED: '创建内置增强会话失败（{detail}）',
  BUILTIN_TIMEOUT: '内置模型增强响应超时',
  BUILTIN_RUN_FAILED: '{detail}',
  ENHANCE_TIMEOUT: '增强请求超时',
  ENHANCE_CANCELED: '已取消增强',
  EMPTY_DRAFT: '输入框草稿为空，请先输入简要诉求再点击增强',
  EMPTY_RESULT: '生成的增强提示词为空',
  ENHANCE_FAILED: '指令增强失败',
  NO_COMPOSER: '未找到当前对话输入框',
  FILL_FAILED: '写入输入框失败',
  API_HINT_AUTH: '（Key 无效或无权限）',
  API_HINT_URL: '（Base URL 或模型名可能不对）',
  API_HINT_QUOTA: '（额度不足或限流）',
  FALLBACK_TO_BUILTIN: '外部 API 不可用，已改用内置模型',
  FALLBACK_TO_LOCAL: '已自动切换离线工作区增强',
  INVALID_STYLE: '未知增强风格：{style}',
  INVALID_ENGINE: '未知增强引擎：{engine}',
};

export const ERROR_EN = {
  NO_API_KEY: 'No API key yet. Configure one in the Prompt Enhancer panel, or switch to the built-in model.',
  API_URL_MODEL_MISSING: 'Base URL or model name is not configured.',
  API_HTTP_ERROR: '{detail} (HTTP {status} · {url})',
  API_EMPTY: 'The API returned an empty response ({url})',
  GEMINI_HTTP_ERROR: '{detail} (HTTP {status} · {url})',
  GEMINI_EMPTY: 'Gemini returned an empty response',
  NET_TIMEOUT: 'API request timed out or was cancelled ({url})',
  NET_DNS: 'Cannot resolve the API host — check the Base URL ({url})',
  NET_REFUSED: 'Connection refused — service not running or wrong port ({url})',
  NET_TLS: 'TLS handshake failed — certificate or proxy issue ({url})',
  NET_PROXY: 'Proxy connection failed — the local proxy may be unavailable ({url})',
  NET_UNREACHABLE: 'Cannot reach the API — network or Base URL problem ({url}): {detail}',
  BUILTIN_NO_CREDENTIALS: 'Antigravity local service credentials not found (ANTIGRAVITY_LS_ADDRESS)',
  UNKNOWN_MODEL: 'Built-in model "{model}" is unavailable in this Antigravity version. Refresh the list in the panel and pick another.',
  BUILTIN_CREATE_FAILED: 'Could not create the built-in enhancement session ({detail})',
  BUILTIN_TIMEOUT: 'The built-in model timed out',
  BUILTIN_RUN_FAILED: '{detail}',
  ENHANCE_TIMEOUT: 'Enhancement timed out',
  ENHANCE_CANCELED: 'Enhancement cancelled',
  EMPTY_DRAFT: 'The draft is empty — write a short request before enhancing',
  EMPTY_RESULT: 'The enhanced prompt came back empty',
  ENHANCE_FAILED: 'Enhancement failed',
  NO_COMPOSER: 'Composer not found',
  FILL_FAILED: 'Could not write into the composer',
  API_HINT_AUTH: '(invalid or unauthorized key)',
  API_HINT_URL: '(check the Base URL or model name)',
  API_HINT_QUOTA: '(quota exhausted or rate limited)',
  FALLBACK_TO_BUILTIN: 'External API unavailable — using the built-in model',
  FALLBACK_TO_LOCAL: 'Using the offline workspace enhancer',
  INVALID_STYLE: 'Unknown enhancement style: {style}',
  INVALID_ENGINE: 'Unknown enhancement engine: {engine}',
};

/** 渲染某张错误表里的模板；params.hintCode 会按同一语言追加归因提示。 */
export function renderTableTemplate(table, code, params = {}, fallback = '') {
  const tpl = code && table ? table[code] : '';
  if (!tpl) return fallback || code || '';
  let out = String(tpl).replace(/\{(\w+)\}/g, (_, k) => (params?.[k] == null ? '' : String(params[k])));
  const hintCode = params?.hintCode;
  if (hintCode && table[hintCode]) out += ' ' + table[hintCode];
  return out;
}

/** 把 code + params 渲染成目标语言文本；无 code 时回退传入的原文。 */
export function errorText(code, params = {}, locale = 'zh', fallback = '') {
  return renderTableTemplate(locale === 'en' ? ERROR_EN : ERROR_ZH, code, params, fallback);
}

export function resolveLocale(setting, navLang = '') {
  const s = String(setting || 'auto').toLowerCase();
  if (s === 'zh' || s === 'en') return s;
  return /^en\b/i.test(String(navLang || '')) ? 'en' : 'zh';
}

export function makeTranslator(locale, table) {
  const en = locale === 'en';
  return (source, vars) => {
    let out = en ? (table?.[source] ?? source) : source;
    if (vars) out = String(out).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
    return out;
  };
}

export function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 把模板里的 {{t:中文}} 标记替换成目标语言文本。 */
export function translateMarkers(html, locale) {
  const t = makeTranslator(locale, PANEL_EN);
  return String(html).replace(/\{\{t:([^{}]+)\}\}/g, (_, key) => escapeHtml(t(key.trim())));
}
