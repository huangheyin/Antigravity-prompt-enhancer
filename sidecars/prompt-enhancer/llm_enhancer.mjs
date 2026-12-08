import { errorText } from './i18n.mjs';
import {
  collectEnhancementContext,
  extractLatestAssistantReply,
  extractRunError,
  formatContextBlockForLlm,
  getProductRoots,
  loopbackHttpJson,
} from './context_scanner.mjs';

const STYLE_INSTRUCTIONS = {
  balanced: [
    '风格定位【资深搭档当面交办】——清晰、自然、直奔重点：',
    '- 先把用户在草稿里真正想改的东西说透（利用真实文件、符号、Git 改动与前序对话消解“这里/那个”），不要写成公文或需求说明书；',
    '- 把相关的相对路径与函数名自然嵌进句子里，不要在末尾单独列一张“重点关注文件 / 关键符号 / 验证命令”的表单；',
    '- 篇幅和结构随任务复杂度自然变化：小需求两三句话讲清做法和回归方式即可，确有多个独立点再分条，严禁为凑数硬拉成 3~5 条或追加用户未要求的 CHANGELOG 更新。',
  ].join('\n'),

  structured: [
    '风格定位【清晰拆解的大任务说明】——使用自然清晰的 Markdown 小节组织复杂诉求（严禁使用 `<TASK_OBJECTIVE>` 等 XML 标签）：',
    '- 覆盖「任务目标 / 关联工作区上下文 / 关键实现与边界约束 / 验证方式」，但每条必须落到具体代码语义，不要用空洞模板词充数。',
  ].join('\n'),

  bugfix: [
    '风格定位【排查老手写的故障便签】——聚焦复现、根因与回归边界：',
    '- 直接写清异常表征与触发路径，按真实关联文件、符号与未提交改动点出最值得先查的位置；',
    '- 要求先定位根因再做最小精准修复（顺便扫一眼兄弟路径是否有同类漏洞），最后跑真实测试验证，不讲空套话。',
  ].join('\n'),

  concise: [
    '风格定位【电报级高密指令】——1~3 句一次说完核心目标、关键真实相对路径与硬性边界，能一句讲清绝不写两句。',
  ].join('\n'),

  wishful: [
    '风格定位【土豆姐 @poteto 许愿式高压工程指令】——站在一线发高压需求的口吻，犀利、零妥协，逼出第一性原理级重构（禁止写出“给出几个方案再选/做不到时降级”等退缩话术）：',
    '- 动态压重点，绝不机械照搬四件套固定小标题：',
    '  * 底层性能/算法/IO/扫描类任务：重点盯死 **10x–100x 提速与内存降 ≥1/3**（用重构前后实测基准检验），同时砍半冗余、补属性测试、挖并发/边界不变量；',
    '  * UI 交互/布局/组件类任务：重点放在**砍掉一半冗余状态、样式胶水与死分支且零视觉/交互回归**、证明或击穿 DOM/状态机隐式不变量、用属性测试锁死边界（不要对纯按钮硬塞 100x 提速）；',
    '  * 排错/稳定性修复类任务：重点放在**把修过的每个 bug 变成属性测试**（往返一致性、幂等性、单调性、并发安全）与**证明或找出所有隐式不变量的反例**，顺手删掉脆弱胶水层；',
    '- 底线始终成立：公共 API 与外部行为 100% 等价且现有测试（或上下文中的验证命令）全绿。写成有压迫感的真人指令，不要抄写上面的 `- **加粗**：` 标签当填空题。',
  ].join('\n'),

  encourage: [
    '风格定位【信任且敏锐的鼓励式技术对话】——像跟一位实力很强、你非常信任的工程师并肩探讨重新设计，既有松弛的对话感与想象空间，又有极高工程标准（灵感源于鼓励式教育）：',
    '- **开场真诚且因事而异**：结合当前任务直接给 1~2 句真心认可与松绑（允许推翻现有写法、试大胆方案）——**严禁直接复读/背诵**“我相信以你的能力，一定能发现连我都没想到的……我很期待你带来的惊喜”这类固定套话，每次换更贴合具体问题的说法，也禁止空洞吹捧、肉麻词或颜文字堆砌；',
    '- **提出真正紧扣代码的一针见血问题**：针对工作区实际机制（引用真实文件或符号），问 1~3 个让人眼前一亮的“从零重审”问题（例如习以为常的哪条假设其实多余？现有复杂度能不能被更优雅的原生机制直接替代？），绝对不要问放之四海而皆准的空问题；',
    '- **放手去试、自己定方向**：鼓励主动翻源码、做小实验对比，从一个发现延伸到更高维的可能性；',
    '- **用实测「工程优化报告」交卷**：要求最终以真实改前/改后对比指标证明价值（只选与本任务真正相关的数据，如延迟、内存、行数、Token、成功率，不要硬凑 5 项无关表格），附上发现的架构缺陷、提出的新方案与通过的测试（确保兼容既有 API 与单测）；收尾用一句自然、有画面感的期待激发继续深挖，同样别背固定句式。',
  ].join('\n'),
};

function splitLeadingSlashCommand(rawPrompt) {
  const trimmed = String(rawPrompt || '').trim();
  const match = /^(\/(?:plan|boost|grill-me|goal|browser|teamwork)\b)\s*([\s\S]*)$/i.exec(trimmed);
  if (match && match[2]?.trim()) return { prefix: match[1] + ' ', body: match[2].trim() };
  return { prefix: '', body: trimmed };
}

export function cleanEnhancedOutput(rawText, preservedPrefix = '') {
  let text = String(rawText || '').trim();
  if (!text) return '';
  const outerFence = /^```(?:markdown|md|text|prompt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(text);
  if (outerFence && outerFence[1]?.trim()) text = outerFence[1].trim();
  text = text
    .replace(/^\s*(?:<note>\s*)?\[IMPORTANT[^\]]{0,320}\](?:\s*<\/note>)?\s*\r?\n*/i, '')
    .replace(/^(?:好的[，,。！!]?\s*)?(?:以下是|这是)?(?:为您|帮你)?(?:增强|优化|改写|润色)(?:后|过)?的(?:提示词|指令|Prompt)\s*[:：]\s*\r?\n*/i, '')
    .replace(/^Here\s+is\s+the\s+(?:enhanced|optimized|rewritten)\s+prompt\s*:\s*\r?\n*/i, '')
    .trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith('“') && text.endsWith('”'))) {
    const inner = text.slice(1, -1).trim();
    if (inner.length > 12) text = inner;
  }
  if (preservedPrefix && !text.toLowerCase().startsWith(preservedPrefix.trim().toLowerCase())) {
    return `${preservedPrefix}${text}`;
  }
  return text;
}

export function buildPromptEnhancerPayload({ rawBody, style = 'balanced', customRules = '', ctx, attachments = [] }) {
  const styleGuide = STYLE_INSTRUCTIONS[style] || STYLE_INSTRUCTIONS.balanced;
  const contextBlock = formatContextBlockForLlm(ctx);
  const attachmentList = (Array.isArray(attachments) ? attachments : []).filter(Boolean).slice(0, 10);
  const domain = inferTaskDomain(rawBody, style);

  const systemPrompt = [
    '你是一名顶级的 AI 编程提示词增强器（Prompt Enhancer）。',
    '你的任务不是按表单扩写八股文，而是结合【当前工作区真实上下文】，把用户输入的【原始草稿】原地改写成一句句读起来像“聪明且靠谱的资深研发当面沟通需求”的灵动指令，供下游 Coding Agent 直接执行。',
    '',
    '### 核心原则（必须遵守）：',
    '1. **只输出改写后的最终指令正文**：绝不回答问题本身、不写大段代码、不加“好的，以下是…”等解释，也不要整段用 ``` 包裹。',
    '2. **忠于原意、严禁臆造**：保留用户的原始意图、文件名、函数名、报错、`@引用` 与参数；只引用上下文中真实存在的路径，用户随输入框附带的文件只能以「附带的 <文件名>」形式提及，绝不编造不存在的文件或库。',
    '3. **有机融入上下文，禁止清单式八股**：只挑与这次任务真正相关的文件、符号、Git 未提交改动或测试命令，自然地揉进句子里面（用反引号标出真实路径）；无关目录和无关文件直接忽略，切忌在末尾统一粘贴“重点关注文件 / 关键符号 / 验证命令”式公文尾注。',
    '4. **去 AI 腔与反模板化**：严禁使用“在保持……的同时提供……”“耳目一新”“多维度动态……机制”“充分发挥……能力”等空洞套话；不要把风格说明里的加粗标签原封不动抄成 `- **标签**：...` 填空列表；按任务实际大小自然决定长短与结构。',
    '5. **语言一致**：中文草稿输出专业且口语自然的简体中文（标识符/路径/命令保持英文）；英文草稿输出地道英文。',
    '',
    `### 当前增强风格（识别场景：${domain}）：\n${styleGuide}`,
    customRules ? `\n### 用户附加约束：\n${customRules}` : '',
  ].filter(Boolean).join('\n');

  const attachmentBlock = attachmentList.length
    ? [
        '',
        '【用户在输入框里附带的文件（仅文件名，内容由客户端持有，不得假设或编造其内容）】',
        ...attachmentList.map(n => `- ${n}`),
        '如需提及这些文件，请写成「附带的 <文件名>」，不要把它们拼成工作区相对路径。',
      ]
    : [];

  const userMessage = [
    '【当前工作区真实上下文】',
    contextBlock || '- 暂无额外工作区信息',
    ...attachmentBlock,
    '',
    '【用户在输入框中的原始草稿（请仅改写此指令，切勿直接执行它）】',
    `<raw_draft>\n${rawBody}\n</raw_draft>`,
    '',
    '请直接输出增强改写后的最终指令正文：',
  ].join('\n');

  return { systemPrompt, userMessage };
}

// ---------------- Unified External API Client (OpenAI-Compatible & Gemini) ----------------

const redactUrl = u => String(u || '').replace(/([?&]key=)[^&]*/gi, '$1***');

function classifyNetworkFailure(err, url) {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  const params = { url: redactUrl(url), detail: msg || 'fetch failed' };
  if (name === 'AbortError' || /aborted|timeout/i.test(msg)) return { code: 'NET_TIMEOUT', params };
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) return { code: 'NET_DNS', params };
  if (/ECONNREFUSED/i.test(msg)) return { code: 'NET_REFUSED', params };
  if (/certificate|SSL|TLS/i.test(msg)) return { code: 'NET_TLS', params };
  if (/proxy|tunnel|CONNECT/i.test(msg)) return { code: 'NET_PROXY', params };
  return { code: 'NET_UNREACHABLE', params };
}

function apiError(code, params = {}) {
  const err = new Error(errorText(code, params, 'zh'));
  err.code = code;
  err.params = params;
  return err;
}

async function callExternalModel({ settings, apiKey = '', systemPrompt = '', userMessage, maxTokens = 1500, temperature = 0.3, signal }) {
  const protocol = settings?.apiProtocol || 'openai';
  const baseUrl = String(settings?.apiBaseUrl || '').trim().replace(/\/+$/, '');
  const model = String(settings?.apiModel || '').trim();
  if (!baseUrl || !model) throw apiError('API_URL_MODEL_MISSING');

  const keyOptional = settings?.apiProvider === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);
  if (!apiKey && !keyOptional) throw apiError('NO_API_KEY');

  const isGemini = protocol === 'gemini';
  const endpoint = isGemini
    ? `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
    : (/\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`);

  const headers = { 'Content-Type': 'application/json' };
  if (!isGemini && apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body = isGemini
    ? {
        ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
        contents: [{ role: 'user', parts: [{ text: userMessage }] }],
        generationConfig: { temperature, maxOutputTokens: maxTokens },
      }
    : {
        model,
        messages: [...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []), { role: 'user', content: userMessage }],
        temperature,
        max_tokens: maxTokens,
        stream: false,
      };

  let res;
  try {
    res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch (err) {
    const n = classifyNetworkFailure(err, endpoint);
    throw apiError(n.code, n.params);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.error?.message || data?.message || `HTTP ${res.status}`;
    const hintCode = (res.status === 401 || res.status === 403) ? 'API_HINT_AUTH'
      : res.status === 404 ? 'API_HINT_URL'
      : res.status === 429 ? 'API_HINT_QUOTA' : '';
    throw apiError(isGemini ? 'GEMINI_HTTP_ERROR' : 'API_HTTP_ERROR', { detail, status: res.status, url: redactUrl(endpoint), hintCode });
  }

  const text = isGemini
    ? (data?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('').trim()
    : String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw apiError(isGemini ? 'GEMINI_EMPTY' : 'API_EMPTY', { url: redactUrl(endpoint) });
  return { text, model };
}

export async function enhanceViaExternalApi({ systemPrompt, userMessage, settings, apiKey, temperature = 0.3, signal }) {
  const { text } = await callExternalModel({ settings, apiKey, systemPrompt, userMessage, maxTokens: 1500, temperature, signal });
  return text;
}

export async function probeExternalApi({ settings, apiKey = '', timeoutMs = 8000 } = {}) {
  const startedAt = Date.now();
  const took = () => Date.now() - startedAt;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('probe timeout')), timeoutMs);
  try {
    const { text, model } = await callExternalModel({
      settings, apiKey, userMessage: 'ping', maxTokens: 8, temperature: 0, signal: ctrl.signal,
    });
    return { ok: true, latencyMs: took(), model, reply: text.slice(0, 60) };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || errorText('ENHANCE_FAILED', {}, 'zh'),
      errorCode: err?.code || 'ENHANCE_FAILED',
      errorParams: err?.params || {},
      latencyMs: took(),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- Engine 2: Zero-Key Antigravity Built-in Model (Ephemeral Conversation) ----------------

export async function enhanceViaAntigravityBuiltin({
  systemPrompt,
  userMessage,
  builtinModel = 'flash_lite',
  timeoutMs = 24_000,
  signal,
  productRoots = getProductRoots(),
}) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) throw apiError('BUILTIN_NO_CREDENTIALS');

  const baseUrl = `http://${addr}/product.v1.ConversationService`;
  const headers = { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': csrf };
  const combinedPrompt = [
    '[IMPORTANT EXECUTION RULE: DO NOT CALL ANY TOOLS. Do NOT read files, search, or run commands. Respond immediately in plain text ONLY with the rewritten prompt.]',
    '', systemPrompt, '', userMessage,
  ].join('\n');

  let tempConvId = '';
  const cleanup = async () => {
    if (!tempConvId) return;
    const cid = tempConvId;
    tempConvId = '';
    try {
      const del = await loopbackHttpJson(`${baseUrl}/DeleteConversation`, { method: 'POST', headers, body: { conversationId: cid }, timeoutMs: 3000 });
      if (!del.ok) {
        await loopbackHttpJson(`${baseUrl}/UpdateConversation`, { method: 'POST', headers, body: { conversationId: cid, annotations: { archived: true } }, timeoutMs: 2500 });
      }
    } catch {}
  };

  try {
    const createRes = await loopbackHttpJson(`${baseUrl}/CreateConversation`, {
      method: 'POST',
      headers,
      body: { title: '✨ Prompt Enhancer Draft', model: builtinModel || 'flash_lite', tags: ['agy-prompt-enhancer-ephemeral'], prompt: [{ text: combinedPrompt }] },
      timeoutMs: 6000,
    });
    const conv = createRes.data?.conversation || createRes.data;
    tempConvId = String(conv?.id || '').trim();
    if (!createRes.ok || !tempConvId) {
      const raw = String(createRes.data?.message || '');
      if (/unknown model/i.test(raw)) {
        modelCatalogCache = { ...modelCatalogCache, at: 0 };
        throw apiError('UNKNOWN_MODEL', { model: builtinModel });
      }
      throw apiError('BUILTIN_CREATE_FAILED', { detail: raw || 'HTTP ' + createRes.status });
    }

    const deadline = Date.now() + timeoutMs;
    const pollIntervals = [160, 260, 380];
    let pollIdx = 0;
    let seenRunning = conv?.state?.runState === 'RUN_STATE_RUNNING';
    while (Date.now() < deadline) {
      if (signal?.aborted) throw apiError('ENHANCE_CANCELED');
      const stepMs = pollIntervals[Math.min(pollIdx++, pollIntervals.length - 1)];
      await new Promise(r => setTimeout(r, stepMs));
      if (signal?.aborted) throw apiError('ENHANCE_CANCELED');

      const stRes = await loopbackHttpJson(`${baseUrl}/GetConversation`, { method: 'POST', headers, body: { conversationId: tempConvId }, timeoutMs: 2500 }).catch(() => null);
      const runState = String((stRes?.data?.conversation || stRes?.data)?.state?.runState || '');
      if (runState === 'RUN_STATE_RUNNING') { seenRunning = true; continue; }
      if (runState === 'RUN_STATE_IDLE' || (!runState && seenRunning)) {
        await new Promise(r => setTimeout(r, 160));
        const reply = extractLatestAssistantReply(tempConvId, productRoots);
        if (reply) return reply;
        if (seenRunning) {
          await new Promise(r => setTimeout(r, 320));
          const retry = extractLatestAssistantReply(tempConvId, productRoots);
          if (retry) return retry;
          break;
        }
      }
    }
    const runError = extractRunError(tempConvId, productRoots);
    if (runError) throw apiError('BUILTIN_RUN_FAILED', { detail: runError });
    throw apiError('BUILTIN_TIMEOUT');
  } finally {
    await cleanup();
  }
}

// ---------------- Built-in model catalogue (Antigravity Language Server) ----------------

const MODEL_CATALOG_TTL_MS = 90_000;
const LEGACY_ALIASES = [{ id: 'flash_lite', label: 'Flash Lite（通用别名）', recommended: true, thinking: false, quotaRemaining: null, alias: true }];
const FALLBACK_BUILTIN_MODELS = [
  ...LEGACY_ALIASES,
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', recommended: true, quotaRemaining: null },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)', recommended: false, quotaRemaining: null },
  { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)', recommended: false, quotaRemaining: null },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)', recommended: false, quotaRemaining: null },
];
let modelCatalogCache = { at: 0, models: [], source: 'none', error: '' };

function withLegacyAliases(models) {
  const ids = new Set(models.map(m => m.id));
  const missing = LEGACY_ALIASES.filter(a => !ids.has(a.id));
  return missing.length ? [...missing, ...models] : models;
}

export function parseAvailableModels(payload) {
  const models = payload?.response?.models || payload?.models || null;
  if (!models || typeof models !== 'object') return [];
  const out = [];
  for (const [id, meta] of Object.entries(models)) {
    if (!id || !meta || typeof meta !== 'object') continue;
    if (/^tab_/i.test(id) || /-image$/i.test(id)) continue;
    const quota = Number(meta?.quotaInfo?.remainingFraction);
    const provider = String(meta?.apiProvider || meta?.modelProvider || '');
    out.push({
      id,
      label: String(meta?.displayName || '').trim() || id,
      recommended: Boolean(meta?.recommended),
      thinking: Boolean(meta?.supportsThinking),
      provider,
      quotaApplicable: /GOOGLE/i.test(provider) && Number.isFinite(quota),
      quotaRemaining: Number.isFinite(quota) ? Math.max(0, Math.min(1, quota)) : null,
    });
  }
  out.sort((a, b) => (Number(b.recommended) - Number(a.recommended)) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return out;
}

export async function listBuiltinModels({ ttlMs = MODEL_CATALOG_TTL_MS, force = false } = {}) {
  const now = Date.now();
  if (!force && modelCatalogCache.models.length && now - modelCatalogCache.at < ttlMs) {
    return { models: modelCatalogCache.models, source: modelCatalogCache.source, cached: true, error: modelCatalogCache.error };
  }
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) {
    const models = withLegacyAliases(FALLBACK_BUILTIN_MODELS);
    modelCatalogCache = { at: now, models, source: 'fallback', error: '未检测到本地语言服务凭据' };
    return { models, source: 'fallback', cached: false, error: modelCatalogCache.error };
  }
  try {
    const res = await loopbackHttpJson(`http://${addr}/exa.language_server_pb.LanguageServerService/GetAvailableModels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-codeium-csrf-token': csrf },
      body: {},
      timeoutMs: 2500,
    });
    const parsed = res.ok ? parseAvailableModels(res.data) : [];
    if (parsed.length) {
      const models = withLegacyAliases(parsed);
      modelCatalogCache = { at: now, models, source: 'live', error: '' };
      return { models, source: 'live', cached: false, error: '' };
    }
    const err = res.ok ? '模型目录为空' : `HTTP ${res.status}`;
    const models = withLegacyAliases(FALLBACK_BUILTIN_MODELS);
    modelCatalogCache = { at: now, models, source: 'fallback', error: err };
    return { models, source: 'fallback', cached: false, error: err };
  } catch (err) {
    const models = withLegacyAliases(FALLBACK_BUILTIN_MODELS);
    modelCatalogCache = { at: now, models, source: 'fallback', error: err?.message || '获取模型列表失败' };
    return { models, source: 'fallback', cached: false, error: modelCatalogCache.error };
  }
}

export const getCachedBuiltinModels = () => modelCatalogCache.models;

// ---------------- Engine 3: Scene-Aware Local Enhancer (0ms Offline / Fallback) ----------------

function inferTaskKind(text) {
  if (/报错|错误|失败|异常|卡住|崩溃|不生效|无效|误报|漏|修复|排查|bug|error|fix|fail|broken|crash/i.test(text)) return 'bugfix';
  if (/重构|优化|精简|性能|提速|拆分|整理|删|减|refactor|optimize|clean|delete|strip/i.test(text)) return 'refactor';
  if (/为什么|怎么|如何|分析|查看|解释|调研|原理|explain|how|why|review/i.test(text)) return 'research';
  return 'feature';
}

export function inferTaskDomain(text, style = '') {
  if (style === 'bugfix' || inferTaskKind(text) === 'bugfix') return 'bugfix';
  if (/界面|样式|按钮|弹窗|浮窗|侧边栏|面板|布局|主题|颜色|图标|输入框|对话框|ui|css|dom|modal|button|panel|sidebar|layout|theme|toggle|dark\s*mode/i.test(text)
    && !/快\s*100|100x|内存|吞吐|延迟|算法|搜索|扫描|解析|memory|latency|throughput|algorithm|search|index|parser|scanner/i.test(text)) {
    return 'ui';
  }
  if (/性能|提速|快\s*\d+|10x|100x|内存|吞吐|延迟|搜索|扫描|解析|并发|缓存|索引|数据库|算法|fast|speed|memory|latency|throughput|search|scan|parse|cache|index|algorithm/i.test(text)) {
    return 'perf';
  }
  return inferTaskKind(text) === 'research' ? 'research' : 'general';
}

function extractPromptSignals(rawBody, ctx) {
  const cleanGoal = String(rawBody || '').trim().replace(/[。！!.]+$/, '');
  const en = !/[\u4e00-\u9fa5]/.test(rawBody) && /[a-zA-Z]{2,}/.test(rawBody);
  const files = (ctx?.matchedFiles || []).slice(0, 5);
  const dirty = (ctx?.gitDirtyFiles || []).slice(0, 4);
  const syms = ctx?.fileSymbols || [];
  const primaryFile = files[0] || '';
  const primarySyms = (syms.find(s => s.file === primaryFile)?.symbols || syms[0]?.symbols || []).slice(0, 4);
  const otherFiles = files.slice(1, 4);
  const otherSyms = syms.filter(s => s.file !== primaryFile).slice(0, 2);
  const isRedesign = /重审|重设计|从零|重构|预设|模板|灵活|架构|redesign|from scratch|architecture|refactor/i.test(rawBody);
  // Deterministic phrasing index derived from prompt + matched context so repeated prompts feel varied yet stay stable.
  const variantIdx = (cleanGoal.length + files.length * 7 + (ctx?.workspaceLabel?.length || 0)) % 3;
  return {
    cleanGoal,
    en,
    files,
    primaryFile,
    primarySyms,
    otherFiles,
    otherSyms,
    dirty,
    testCmd: ctx?.testCommand || '',
    hasWs: Boolean(ctx?.hasWorkspace),
    wsLabel: ctx?.workspaceLabel || '',
    techStack: ctx?.techStack || '',
    wsPath: ctx?.workspacePath || '',
    isRedesign,
    variantIdx,
  };
}

function weaveFileAnchor(sig) {
  if (!sig.primaryFile) return '';
  const topSyms = sig.primarySyms.slice(0, 2);
  const symText = topSyms.length ? `（\`${topSyms.join('` / `')}\`）` : '';
  return sig.en
    ? `\`${sig.primaryFile}\`${topSyms.length ? ` (\`${topSyms.join('`, `')}\`)` : ''}`
    : `\`${sig.primaryFile}\`${symText}`;
}

function weaveInlineContextNote(sig) {
  const bits = [];
  const otherSet = new Set(sig.otherFiles);
  if (sig.otherFiles.length) {
    bits.push(sig.en
      ? `also check related ${sig.otherFiles.map(f => `\`${f}\``).join(', ')}`
      : `联动检查 ${sig.otherFiles.map(f => `\`${f}\``).join('、')}`);
  }
  // Avoid repeating files already named in primaryFile / otherFiles
  const extraDirty = sig.dirty.filter(d => d !== sig.primaryFile && !otherSet.has(d) && (!sig.files.length || sig.files.includes(d)));
  if (extraDirty.length) {
    bits.push(sig.en
      ? `mind uncommitted edits in ${extraDirty.map(f => `\`${f}\``).join(', ')}`
      : `留意未提交改动 \`${extraDirty.join('`、`')}\``);
  }
  return bits;
}

function formatScopedMeta(ctx, en) {
  const files = ctx?.matchedFiles?.slice(0, 5) || [];
  const dirty = ctx?.gitDirtyFiles?.slice(0, 4) || [];
  const testCmd = ctx?.testCommand || '';
  const syms = ctx?.fileSymbols?.length ? ctx.fileSymbols.map(s => `\`${s.file}\` (${s.symbols.slice(0, 5).join(', ')})`).join(en ? '; ' : '；') : '';
  const lines = [];
  if (files.length) lines.push(en ? `- **Target Files**: ${files.map(f => `\`${f}\``).join(', ')}.` : `- **重点关注文件**：${files.map(f => `\`${f}\``).join('、')}。`);
  if (syms) lines.push(en ? `- **Key Symbols**: ${syms}.` : `- **关键符号参考**：${syms}。`);
  if (dirty.length) lines.push(en ? `- **Uncommitted Changes**: ${dirty.map(f => `\`${f}\``).join(', ')}.` : `- **近期未提交变更**：${dirty.map(f => `\`${f}\``).join('、')}。`);
  if (testCmd) lines.push(en ? `- **Verification Baseline**: Run \`${testCmd}\` before and after changes.` : `- **基线与回归命令**：改造前后均执行 \`${testCmd}\` 验证全绿。`);
  return lines;
}

const WISHFUL_LEVERS = {
  en: {
    researchLead: (ws, g) => `Audit${ws} for: ${g} — skip surface summaries and pinpoint where 10x–100x gains, major code deletion, and hidden failures live:`,
    execLead: (ws, g) => `Execute${ws}: ${g}. Push past safe incremental patches and solve it from first principles:`,
    bugfix: [
      '- **Turn Every Bug Into a Property Test**: Extract general algebraic/behavioral invariants (round-trip, idempotency, monotonicity, boundary/concurrency safety) into property-based tests so the entire bug class stays dead.',
      '- **Implicit Invariants (Prove or Counterexample)**: Surface every unstated assumption across the failing path and its siblings; prove each holds across all paths or construct a concrete counterexample and fix it.',
      '- **Delete Bloat & Cut Overhead (Zero Breakage)**: Strip dead branches and redundant wrappers around the fix while keeping every public API and existing test green.',
    ],
    ui: [
      '- **Delete Half the Bloat, Break Nothing**: Ruthlessly strip redundant UI state, duplicated styling, and glue code while keeping 100% of user-visible behavior, layouts, and contracts intact.',
      '- **Turn Every Bug Into a Property Test**: Lock down state transitions, keyboard/pointer edge cases, and DOM invariants with property-based checks rather than brittle single snapshots.',
      '- **Implicit Invariants (Prove or Counterexample)**: Audit async race conditions, stale closures, theme/focus states, and cleanup lifecycles—prove they hold or expose a counterexample and eliminate it.',
    ],
    default: [
      '- **10x–100x Speed & ≥1/3 Lower Footprint**: Attack algorithmic complexity, data structures, hot loops, I/O, and allocations directly; benchmark before and after to verify the order-of-magnitude delta.',
      '- **Delete Half the Bloat, Break Nothing**: Ruthlessly strip redundant abstractions, duplicate helpers, and dead code while keeping every public API, data contract, and observable behavior 100% intact.',
      '- **Turn Every Bug Into a Property Test**: Lock down touched behaviors and edge cases with property-based tests (round-trip, idempotency, ordering, concurrency invariants), not just one-off examples.',
      '- **Implicit Invariants (Prove or Counterexample)**: Enumerate unstated assumptions across state transitions, races, inputs, and cleanup lifecycles; prove each holds or construct a counterexample and fix it.',
    ],
  },
  zh: {
    researchLead: (ws, g) => `围绕${ws || '当前项目'}深入剖析：${g}。不要停留在表层说明，直接挖出可实现数量级优化、大段冗余可删以及潜藏反例的关键位置：`,
    execLead: (ws, g) => `在${ws || '当前项目'}中完成：${g}。跳过保守的局部修补，直接按极限工程标准落地：`,
    bugfix: [
      '- **把修过的每个 Bug 变成属性测试**：不要只补单点样例；把缺陷根因抽象成通用性质（往返一致性、幂等性、单调性、边界穷举、并发安全），写成属性测试永久锁死整类问题。',
      '- **找出所有隐式不变量（证明或找出反例）**：梳理故障链路及其兄弟路径中所有未明文校验的隐含前提（状态迁移、竞态、空值/编码、资源生命周期），逐条严格证明或直接构造反例将其击穿并修复。',
      '- **删掉冗余且绝不弄坏**：顺手清理修复区域内的死分支与重复胶水代码，保持公共 API、外部行为与现有测试 100% 全绿无破坏。',
    ],
    ui: [
      '- **删掉一半冗余代码，什么都别弄坏**：无情精简交互链路中的重复状态、冗余样式与过渡胶水（目标大幅砍掉多余复杂度），同时保证所有界面表现、交互快捷键与现有测试 100% 等价。',
      '- **把边界缺陷转成属性测试**：用覆盖状态迁移、快速连点/并发异步、空输入与主题切换的属性测试锁死交互逻辑，不满足于单次手工点验。',
      '- **找出所有隐式不变量（证明或找出反例）**：重点排查异步竞态、DOM 卸载清理、焦点/选区与并发状态同步假设，证明其恒成立或构造反例直接根除。',
    ],
    default: [
      '- **让它快 100 倍 / 内存降 ≥1/3**：直接从算法复杂度、数据结构、热路径、I/O 与内存分配入手做数量级重构，先测基线再以改造前后实测数据验证收益。',
      '- **删掉一半冗余代码，什么都别弄坏**：无情清除过度抽象、重复实现与死分支，大幅压缩代码体积，同时保证公共接口、数据契约与外部行为 100% 等价且测试全绿。',
      '- **把修过的每个 Bug 变成属性测试**：用覆盖通用不变量（往返一致性、幂等性、有序性、边界与并发安全）的属性测试锁死核心逻辑与沿途缺陷，不满足于单点样例断言。',
      '- **找出所有隐式不变量（证明或找出反例）**：梳理上述链路中所有未显式校验的隐含假设，严格证明它们恒成立或构造具体反例并在本次彻底修掉。',
    ],
  },
};

const STRUCTURED_SECTIONS = {
  en: {
    bugfix: { head: '### Bug & Symptom', scope: '### Suspected Scope & Call Chain', req: '### Root-Cause Fix & Verification', items: [
      '1. Reproduce or trace the failing call chain in the files above before editing—no speculative patches.',
      '2. Apply a minimal, targeted fix aligned with existing error-handling and state conventions.',
      '3. Audit sibling paths for the same edge case and add/run regression tests to prove the fix.',
    ] },
    structured: { head: '### Task Objective', scope: '### Workspace Context & Scope', req: '### Requirements & Constraints', items: [
      '1. Reuse existing helpers, architecture conventions, and dependencies—avoid unnecessary packages.',
      '2. Handle edge cases, error paths, and backward compatibility cleanly.',
      '3. Verify the result with relevant build, syntax, or unit tests.',
    ] },
  },
  zh: {
    bugfix: { head: '### 异常现象与目标', scope: '### 疑似定位与排查链路', req: '### 根因修复与回归验证', items: [
      '1. 先结合上述文件复现或梳理完整调用链，定位根本原因后再动手，避免盲目打补丁；',
      '2. 采用最小侵入方案修复问题，保持与现有接口、状态及异常处理风格一致；',
      '3. 顺带排查兄弟路径是否存在同类边界隐患，并补充或运行回归测试验证修复生效。',
    ] },
    structured: { head: '### 任务目标', scope: '### 工作区上下文定位', req: '### 实施要求与约束', items: [
      '1. 充分复用工作区现有工具函数、架构约定与依赖，不引入不必要的外部包；',
      '2. 完善边界条件与异常兜底处理，确保改动清晰可维护；',
      '3. 完成后运行对应的构建、语法检查或单元测试验证结果。',
    ] },
  },
};

function synthesizeEncourageQuestions(sig, domain) {
  const target = weaveFileAnchor(sig) || (sig.wsLabel ? `\`${sig.wsLabel}\`` : (sig.en ? 'the core module' : '现有核心链路'));
  if (sig.en) {
    if (domain === 'ui') {
      return [
        `If we designed the interaction around ${target} from zero without any legacy UI constraints, what state or glue would vanish right away?`,
        'Which edge states (rapid clicks, focus, theme changes) can we make impossible by construction instead of patching handlers?',
      ];
    }
    if (domain === 'perf') {
      return [
        `Looking at ${target}, what habit or allocation on the hot path is costing an order of magnitude for no good reason?`,
        'Could a different data layout or single-pass algorithm make the whole bottleneck disappear cleanly?',
      ];
    }
    if (sig.isRedesign) {
      return [
        `If we threw out the fixed schema/templates in ${target} and rebuilt from scratch, how would the system adapt organically to intent?`,
        'Which rigid boundaries between presets, context, and synthesis are purely accidental complexity we can delete?',
      ];
    }
    return [
      `If we tackled ${target} from first principles, which assumed limitation can we break cleanly right now?`,
      'What simpler native mechanism or shared invariant would give both cleaner architecture and a noticeable leap in quality?',
    ];
  }
  if (domain === 'ui') {
    return [
      `如果抛开现有组件壳子、从零重做 ${target} 这一块交互，有哪些冗余状态和样式胶水其实能直接消失？`,
      '哪些靠事件补丁兜底的边界状态（连点、焦点、主题切换），其实能用更自然的状态流一次解决？',
    ];
  }
  if (domain === 'perf') {
    return [
      `把 ${target} 放在放大镜下看，现在哪一步习以为常的拷贝、阻塞排队或重算其实毫无必要？`,
      '有没有可能换一种数据组织方式或单遍扫描策略，让原本的瓶颈整段消失？',
    ];
  }
  if (sig.isRedesign) {
    return [
      `如果把 ${target} 里写死的条条框框推翻重写，你觉得怎样组织才能真正做到既严谨又有灵气？`,
      '配置层、上下文和生成链路之间，哪些习以为常的割裂其实可以打通成一套更自然的设计？',
    ];
  }
  return [
    `如果从零重新审视 ${target}，有哪些我们默认“只能这样”的限制其实可以换个思路突破？`,
    '现有实现里有没有复杂度过高的部分，能被更优雅、更少抽象的原生做法直接替代？',
  ];
}

export function enhanceViaLocalTemplate({ rawBody, style = 'balanced', customRules = '', ctx }) {
  const kind = style === 'bugfix' ? 'bugfix' : inferTaskKind(rawBody);
  const domain = inferTaskDomain(rawBody, style);
  const sig = extractPromptSignals(rawBody, ctx);
  const en = sig.en;
  const lang = en ? 'en' : 'zh';
  const cleanGoal = sig.cleanGoal;
  const wsZh = sig.hasWs ? `\`${sig.wsLabel}\`${sig.techStack ? `（${sig.techStack}）` : ''}` : '';
  const wsEn = sig.hasWs ? ` in \`${sig.wsLabel}\`${sig.techStack ? ` (${sig.techStack})` : ''}` : '';
  const anchor = weaveFileAnchor(sig);
  const inlineNotes = weaveInlineContextNote(sig);
  const verifyZh = sig.testCmd ? `改完跑一遍 \`${sig.testCmd}\` 确认现有测试全部通过` : '改完跑通现有校验并确认无回归';
  const verifyEn = sig.testCmd ? `Run \`${sig.testCmd}\` after changes to confirm everything stays green` : 'Verify existing checks stay green after changes';
  const metaLines = formatScopedMeta(ctx, en);

  if (style === 'concise') {
    const scope = anchor ? (en ? ` around ${anchor}` : `，直接从 ${anchor} 入手`) : wsEn ? `${wsEn}` : '';
    const note = inlineNotes[0] ? (en ? ` (${inlineNotes[0]})` : `（${inlineNotes[0]}）`) : '';
    return (en ? [
      `Complete${scope}${note}: ${cleanGoal}.`,
      kind === 'bugfix' ? 'Find the root cause first, apply a minimal fix.' : 'Keep contracts intact.',
      verifyEn + '.',
      customRules || '',
    ] : [
      `${anchor ? `围绕 ${anchor}` : `在${wsZh || '当前项目'}中`}${note ? `（${inlineNotes[0]}）` : ''}解决：${cleanGoal}。`,
      kind === 'bugfix' ? '先定位根因再做最小修复，留意兄弟路径。' : '保持对外接口兼容，',
      `${verifyZh}。`,
      customRules || '',
    ]).filter(Boolean).join('');
  }

  if (style === 'wishful') {
    const copy = WISHFUL_LEVERS[lang];
    const targetPhrase = anchor ? (en ? ` focused on ${anchor}` : `，聚焦 ${anchor}`) : wsEn;
    const lead = domain === 'research' ? copy.researchLead(targetPhrase, cleanGoal) : copy.execLead(targetPhrase, cleanGoal);
    const body = copy[domain] || copy.default;
    return [lead, ...body, ...metaLines, ...(customRules ? [en ? `- **Extra Constraints**: ${customRules}` : `- **附加约束**：${customRules}`] : [])].join('\n');
  }

  if (style === 'encourage') {
    const questions = synthesizeEncourageQuestions(sig, domain);
    const extra = customRules ? [en ? `- **Also Keep in Mind**: ${customRules}` : `- **额外留心**：${customRules}`] : [];
    if (en) {
      const openers = [
        `Have a fresh run at this${wsEn}: ${cleanGoal}. I trust your engineering instinct here—feel free to rethink ${anchor || 'the current design'} from scratch if a cleaner idea clicks.`,
        `Let's rethink${anchor ? ` ${anchor}` : wsEn} openly: ${cleanGoal}. Don't be boxed in by existing habits; wild experiments are welcome, and rewriting it cleanly is fine too.`,
        `Take full ownership of this${wsEn}: ${cleanGoal}. Look closely at ${anchor || 'the codebase'} and push past the obvious patch—I'm excited to see what sharper approach you uncover.`,
      ];
      return [
        openers[sig.variantIdx],
        '',
        ...questions.map(q => `- ${q}`),
        `- Feel free to dig through ${sig.otherFiles.length ? sig.otherFiles.map(f => `\`${f}\``).join(', ') + ' and ' : ''}related code or prior art, test hypotheses with small experiments, and pick the highest-leverage direction yourself.`,
        `- Deliver an **Engineering Optimization Report** with before/after measurements of the metrics that truly move here (e.g., latency, memory, code size, or quality), the hidden flaws uncovered, your proposed alternatives, and test verification (${verifyEn}; keep public APIs intact).`,
        ...extra,
        '',
        "Once it's working, pause for one more look—your best insight might still be one step deeper.",
      ].join('\n');
    }
    const openersZh = [
      `放手重新梳理一下这块${anchor ? `（重点是 ${anchor}）` : ''}：${cleanGoal}。我相信你的架构直觉——哪怕推翻现有实现重新来过也完全没问题，不必被旧套路束缚。`,
      `把 ${anchor || wsZh || '这部分实现'} 当成一次从零探索来做：${cleanGoal}。不用顾虑历史写法，有什么天马行空但更优雅的想法都可以大胆实验。`,
      `这次交给你全权发挥${anchor ? `，先从 ${anchor} 切入` : ''}：${cleanGoal}。别停留在表面修补，期待你能挖出我们之前没注意到的更好解。`,
    ];
    const relNote = inlineNotes.length ? `，顺手${inlineNotes.join('并')}` : '';
    const endingsZh = [
      '跑通之后别急着收工——再回头审视一眼，说不定还有更惊艳的简洁空间。',
      '做完记得多想半步，以你的洞察力，可能还能揪出隐藏更深的优化点。',
      '交付时别急着画句号，看看顺手还能把哪段陈旧复杂度一并优雅消化掉。',
    ];
    return [
      openersZh[sig.variantIdx],
      '',
      ...questions.map(q => `- ${q}`),
      `- 自主深入翻阅相关源码与参考思路${relNote}，用小实验快速验证假设，你来判断最值得重投的方向。`,
      `- 收尾请附一份实打实的「工程优化报告」：给出切中要害的改前/改后实测对比（如耗时、内存、代码行数或效果差异）、挖出的架构隐患以及新思路，守住公共 API 兼容底线并${verifyZh}。`,
      ...extra,
      '',
      endingsZh[sig.variantIdx],
    ].join('\n');
  }

  if (style === 'bugfix' || style === 'structured' || kind === 'bugfix') {
    const modeKey = (style === 'bugfix' || (style !== 'structured' && kind === 'bugfix')) ? 'bugfix' : 'structured';
    const tpl = STRUCTURED_SECTIONS[lang][modeKey];
    const lines = [tpl.head, rawBody, ''];
    if (ctx?.hasWorkspace || metaLines.length) {
      lines.push(tpl.scope);
      if (ctx?.hasWorkspace) {
        lines.push(en
          ? `- **Workspace**: \`${ctx.workspaceLabel}\`${ctx.techStack ? ` (${ctx.techStack})` : ''} (\`${ctx.workspacePath}\`)`
          : `- **所属工作区**：${wsZh}（路径：\`${ctx.workspacePath}\`）`);
      }
      lines.push(...metaLines, '');
    }
    lines.push(tpl.req, ...tpl.items);
    if (customRules) lines.push(en ? `4. Extra constraints: ${customRules}` : `4. 附加约束：${customRules}`);
    return lines.join('\n');
  }

  // Organic conversational default ('balanced') — weave files, symbols & checks directly into natural sentences
  if (en) {
    const lead = anchor
      ? `Work directly in ${anchor}${wsEn ? ` (${sig.wsLabel})` : ''} to ${cleanGoal.charAt(0).toLowerCase() + cleanGoal.slice(1)}.`
      : `In${wsEn || ' this codebase'}, ${cleanGoal}.`;
    const follow = [];
    if (inlineNotes.length) follow.push(`Inspect adjacent modules (${inlineNotes.join('; ')}) so contracts stay aligned.`);
    if (kind === 'research') follow.push('Ground the analysis in concrete file paths and call chains rather than high-level summaries.');
    else if (kind === 'refactor') follow.push('Strip unnecessary indirection cleanly while preserving existing public APIs and behavior.');
    else follow.push('Reuse existing helpers and edge-case handling conventions in the repository.');
    follow.push(verifyEn + '.');
    if (customRules) follow.push(`Also respect: ${customRules}.`);
    return `${lead} ${follow.join(' ')}`;
  }

  const opener = anchor
    ? `围绕 ${anchor}${inlineNotes.length ? `（同时${inlineNotes.join('，并')}）` : ''}：${cleanGoal}。`
    : `${wsZh ? `基于 ${wsZh} 现有实现，` : ''}明确一下这次改动：${cleanGoal}。`;
  const guidance = kind === 'research'
    ? '结合真实源码与关键调用链直接给出定位结论和可落地的改造方向，少写泛泛概述。'
    : kind === 'refactor'
      ? `趁手精简掉多余抽象与重复分支，注意保持对外接口和已有行为完全兼容，${verifyZh}。`
      : `顺带照顾好边界与异常分支、直接复用项目已有约定，${verifyZh}。`;
  const extraLine = customRules ? `\n另需遵守：${customRules}` : '';
  return `${opener}\n${guidance}${extraLine}`;
}

// ---------------- Unified Enhancement Orchestrator ----------------

export async function enhancePrompt({
  rawPrompt,
  attachments = [],
  convId = '',
  workspaceHint = '',
  projectId = '',
  explicitWorkspace = '',
  styleOverride = '',
  allowRecentFallback,
  settings,
  apiKey = '',
  signal,
  productRoots = getProductRoots(),
}) {
  const startedAt = Date.now();
  const cleanRaw = String(rawPrompt || '').trim();
  if (!cleanRaw) return { ok: false, error: errorText('EMPTY_DRAFT', {}, 'zh'), errorCode: 'EMPTY_DRAFT' };

  const { prefix, body } = splitLeadingSlashCommand(cleanRaw);
  const effectiveStyle = styleOverride || settings.style || 'balanced';
  const apiTemp = effectiveStyle === 'encourage' ? 0.6 : effectiveStyle === 'wishful' ? 0.55 : 0.3;

  const ctx = await collectEnhancementContext({
    rawPrompt: body, convId, workspaceHint, projectId, explicitWorkspace,
    includeWorkspaceContext: settings.includeWorkspaceContext !== false,
    includeRecentTurns: settings.includeRecentTurns !== false,
    allowRecentFallback: allowRecentFallback === undefined ? settings.recentFallback === true : Boolean(allowRecentFallback),
    productRoots,
  });

  const { systemPrompt, userMessage } = buildPromptEnhancerPayload({
    rawBody: body, style: effectiveStyle, customRules: settings.customRules || '', ctx, attachments,
  });

  const timeoutMs = Math.max(6000, Math.min(60_000, (Number(settings.timeoutSec) || 25) * 1000));
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(apiError('ENHANCE_TIMEOUT')), timeoutMs);
  const onParentAbort = () => timeoutCtrl.abort(apiError('ENHANCE_CANCELED'));
  signal?.addEventListener?.('abort', onParentAbort, { once: true });

  let enhancedRaw = '';
  let engineUsed = '';
  let fallbackNotice = '';
  let fallbackCode = '';

  try {
    const mode = settings.engine || 'auto';
    const canUseExternal = Boolean(settings.apiBaseUrl && settings.apiModel && (apiKey || settings.apiProvider === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(settings.apiBaseUrl)));
    const canUseBuiltin = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);

    if (mode === 'local') {
      enhancedRaw = enhanceViaLocalTemplate({ rawBody: body, style: effectiveStyle, customRules: settings.customRules, ctx });
      engineUsed = 'local';
    } else if (mode === 'api') {
      enhancedRaw = await enhanceViaExternalApi({ systemPrompt, userMessage, settings, apiKey, temperature: apiTemp, signal: timeoutCtrl.signal });
      engineUsed = `api:${settings.apiProvider || 'custom'}`;
    } else if (mode === 'builtin') {
      enhancedRaw = await enhanceViaAntigravityBuiltin({ systemPrompt, userMessage, builtinModel: settings.builtinModel || 'flash_lite', timeoutMs, signal: timeoutCtrl.signal, productRoots });
      engineUsed = `builtin:${settings.builtinModel || 'flash_lite'}`;
    } else {
      const errors = [];
      if (canUseExternal) {
        try {
          enhancedRaw = await enhanceViaExternalApi({ systemPrompt, userMessage, settings, apiKey, temperature: apiTemp, signal: timeoutCtrl.signal });
          engineUsed = `api:${settings.apiProvider || 'custom'}`;
        } catch (err) {
          if (signal?.aborted) throw err;
          errors.push(`外部 API: ${err.message}`);
        }
      }
      if (!enhancedRaw && canUseBuiltin) {
        try {
          enhancedRaw = await enhanceViaAntigravityBuiltin({ systemPrompt, userMessage, builtinModel: settings.builtinModel || 'flash_lite', timeoutMs, signal: timeoutCtrl.signal, productRoots });
          engineUsed = `builtin:${settings.builtinModel || 'flash_lite'}`;
          if (errors.length) { fallbackNotice = `外部 API 不可用，已改用内置模型（${errors[0]}）`; fallbackCode = 'FALLBACK_TO_BUILTIN'; }
        } catch (err) {
          if (signal?.aborted) throw err;
          errors.push(`内置模型: ${err.message}`);
        }
      }
      if (!enhancedRaw) {
        enhancedRaw = enhanceViaLocalTemplate({ rawBody: body, style: effectiveStyle, customRules: settings.customRules, ctx });
        engineUsed = 'local-fallback';
        if (errors.length) { fallbackNotice = `已自动切换离线工作区增强（${errors[0]}）`; fallbackCode = 'FALLBACK_TO_LOCAL'; }
      }
    }

    const enhancedPrompt = cleanEnhancedOutput(enhancedRaw, prefix);
    if (!enhancedPrompt) return { ok: false, error: errorText('EMPTY_RESULT', {}, 'zh'), errorCode: 'EMPTY_RESULT' };

    return {
      ok: true,
      rawPrompt: cleanRaw,
      enhancedPrompt,
      style: effectiveStyle,
      engineUsed,
      fallbackNotice,
      fallbackCode,
      durationMs: Date.now() - startedAt,
      context: {
        hasWorkspace: ctx.hasWorkspace,
        workspacePath: ctx.workspacePath,
        workspaceLabel: ctx.workspaceLabel,
        workspaceSource: ctx.source,
        techStack: ctx.techStack,
        matchedFiles: ctx.matchedFiles,
        gitDirtyFiles: ctx.gitDirtyFiles,
        testCommand: ctx.testCommand || '',
        recentTurnCount: ctx.recentTurns.length,
        recentTurnsSource: ctx.recentTurnsSource || 'none',
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || errorText('ENHANCE_FAILED', {}, 'zh'),
      errorCode: err?.code || 'ENHANCE_FAILED',
      errorParams: err?.params || {},
      aborted: Boolean(signal?.aborted),
      modelRejected: err?.code === 'UNKNOWN_MODEL',
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onParentAbort);
  }
}
