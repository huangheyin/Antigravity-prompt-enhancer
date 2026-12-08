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
    '采用 WorkBuddy 标准均衡风格：',
    '1. 消除口语化废话与模糊歧义，把核心任务诉求改写得清晰、具体、可直接执行；',
    '2. 若工作区上下文中存在与诉求直接相关的真实文件路径、符号或技术栈约束，自然地将其融入指令（反引号标出真实相对路径），不要生硬堆砌无关目录，也不要擅自追加用户未要求的文档或 CHANGELOG 更新；',
    '3. 篇幅适中（1 个清晰主旨段 + 3~5 条关键执行要点），避免冗长八股文。',
  ].join('\n'),

  structured: [
    '采用深度结构化研发指令风格，使用标准 Markdown 小节标题或加粗条目组织输出（严禁使用 `<TASK_OBJECTIVE>` 等 XML 标签包裹）：',
    '- **任务目标**：一句话明确核心交付结果；',
    '- **关联上下文与定位**：列出涉及的工作区真实文件相对路径、关键符号与技术栈背景；',
    '- **实施要求与边界约束**：分点说明核心逻辑、兼容性/安全边界及代码规范要求；',
    '- **验证标准**：说明完成后如何自测验证。',
  ].join('\n'),

  bugfix: [
    '采用排错与缺陷修复专项风格：',
    '1. 明确需要排查的异常现象、触发条件与问题表征；',
    '2. 结合工作区真实相关文件、符号与 Git 变更文件指出优先检查的代码位置与调用链；',
    '3. 要求先复现并定位根因，再实施最小化精准修复，同步排查兄弟路径是否存在同类隐患，避免破坏现有行为，并补充必要的回归测试或验证。',
  ].join('\n'),

  concise: [
    '采用极简高信息密度风格：',
    '控制在 1~3 句紧凑的专业技术指令内，直奔主题并点名关键真实文件路径与核心约束，不写任何多余铺垫或分节标题。',
  ].join('\n'),

  wishful: [
    '采用土豆姐（@poteto）「你的提示词应该有点妄想」高张力许愿式风格——直接把普通诉求升级为不留退路的工程极限指令，彻底逼出编码代理的第一性原理重构能力：',
    '1. **直接下令，绝不讨价还价**：用高主导权、直截了当的祈使句下达硬性要求；禁止写成“给出多个方案再选风险最低的”、“做不到时降低预期/留退路”等妥协或汇报式措辞。',
    '2. **按任务场景动态加权四大核心杠杆（拒绝机械硬塞无关项）**：',
    '   - **底层算法 / 检索 / IO / 数据流任务**：重点拉满 **10x–100x 数量级提速** 与 **内存/开销降低 ≥1/3**（用重构前后的实测基准数据验证），并同步删半冗余代码、转属性测试、挖并发与边界不变量；',
    '   - **UI 交互 / 布局 / 组件任务**：重心压在 **砍掉一半冗余状态、样式胶水与死分支且零视觉/交互回归**、**梳理状态机/DOM 生命周期隐式不变量（证明或找出反例）** 与 **交互边界转属性测试**，不要对纯界面按钮硬塞“快 100 倍 / 省 1/3 内存”；',
    '   - **排错 / 稳定性修复任务**：重点聚焦 **根因彻底清除**、**把修过的每个 Bug 变成属性测试（Property-Based Tests）**（往返一致性、幂等性、单调性、边界穷举）、**找出所有隐式不变量并形式化证明或构造反例**，顺手删掉脆弱冗余层。',
    '3. **零破坏硬底线 + 锚定真实项目**：所有删改必须保证公共 API、数据契约与外部行为 **100% 等价且现有测试全绿**；若上下文给出了项目测试命令（如 `npm test`）或真实文件/符号，直接点名要求用它验证；篇幅紧凑犀利（1 句强主旨 + 3~5 条硬约束），不要写成八股文。',
  ].join('\n'),

  encourage: [
    '采用「鼓励式探索」风格（灵感来自《论鼓励式教育在软件工程中的应用》）：以充分信任、期待惊喜的语气放手让编码代理自主探索，同时要求成果必须真实落地、可量化验证：',
    '1. **充分信任，放手探索**：用真诚温暖但不肉麻的第二人称语气表达信任与期待（例如“我相信以你的能力，一定能发现连我都没想到的思路”“推翻原有设计也没关系，我很期待你带来的惊喜”），明确允许天马行空的尝试；鼓励语控制在 1~2 句，禁止空洞吹捧、颜文字/表情堆砌与客套废话。',
    '2. **从零重新设计的开放式追问**：用 2~4 个紧扣用户诉求与真实工作区文件的开放式问题引导第一性原理思考——如果从零设计会怎么做？哪些习以为常的技术限制其实可以突破？哪些复杂实现可以被更优雅的原生能力替代？是否有机会让核心体验发生质的飞跃？不得泛泛而谈。',
    '3. **自主研究、实验与举一反三**：鼓励主动查阅相关源码、文档与开源实现，用小实验验证假设；不要被现有架构、历史待办与常规做法束缚，从一个发现延伸出更多可能性，由代理自主判断最值得投入的方向，以真实体验与工程收益衡量价值。',
    '4. **成果必须可量化交付**：要求最终交付一份「工程优化报告」，用改造前后实测对比说明与任务相关的收益指标（如耗时、内存、代码行数、Token 消耗、成功率），并列出发现的架构缺陷、提出的新方案与测试通过情况；底线是公共 API 与现有行为兼容、现有测试全部通过。若上下文给出项目测试命令或真实文件/符号，直接点名。',
    '5. **正向收尾、持续激发**：结尾用一句肯定式期待鼓励继续深挖（如“完成后别急着停——说不定还有更令人惊喜的优化空间”）。整体篇幅紧凑：1 段信任期待式开场 + 开放式追问 + 3~5 条探索与交付要点。',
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
    .replace(/^\s*\[IMPORTANT[^\]]{0,320}\]\s*\r?\n*/i, '')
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
    '你是一名顶级的 AI 编程提示词增强器（Prompt Enhancer，对标 WorkBuddy 输入框提示词增强引擎）。',
    '你的唯一职责是：结合给定的【当前工作区真实上下文】，将用户在对话框中输入的【原始草稿】原地改写为清晰、准确、无歧义的高质量指令，供下游 Coding Agent 直接执行。',
    '',
    '### 铁律（必须严格遵守）：',
    '1. **只输出改写后的最终指令正文**：严禁回答用户问题本身，严禁编写大段实现代码，严禁输出“好的，这是优化后的提示词：”等任何前后缀解释，也不要用 ```markdown 代码块包裹整段输出。',
    '2. **忠于原意，严禁臆造**：保留用户原始诉求中的核心意图、文件名、函数名、报错信息、`@引用` 与参数；只可引用【当前工作区真实上下文】中确实存在的文件路径，绝不编造不存在的文件名或第三方库。用户随输入框附带的文件只能以「附带的 <文件名>」形式提及，不得当作工作区相对路径引用。',
    '3. **语言一致**：若原始草稿为中文则输出专业简体中文（代码标识符、文件路径、命令行、技术专有名词保持英文原样）；若原始草稿为英文则输出英文。',
    '4. **精准融合上下文**：当用户使用“这个项目”、“刚才改的地方”、“加个按钮”等简略表述时，利用工作区目录、高相关文件路径/符号、Git 变更与前序对话摘要将其具体化；与诉求无关的文件一概忽略。',
    '5. **禁止复述与说教**：不要在输出里重复上述任何规则、不要解释你打算怎么写、不要以“根据指令要求”“基于当前工作区”开头做说明，直接给出最终指令正文即可。',
    '',
    `### 当前增强风格要求（识别场景：${domain}）：\n${styleGuide}`,
    customRules ? `\n### 用户附加全局约束：\n${customRules}` : '',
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

export function enhanceViaLocalTemplate({ rawBody, style = 'balanced', customRules = '', ctx }) {
  const kind = style === 'bugfix' ? 'bugfix' : inferTaskKind(rawBody);
  const domain = inferTaskDomain(rawBody, style);
  const en = !/[\u4e00-\u9fa5]/.test(rawBody) && /[a-zA-Z]{2,}/.test(rawBody);
  const lang = en ? 'en' : 'zh';
  const cleanGoal = rawBody.replace(/[。！!.]+$/, '');
  const wsZh = ctx?.hasWorkspace ? `当前工作区 \`${ctx.workspaceLabel}\`${ctx.techStack ? `（${ctx.techStack}）` : ''}` : '';
  const wsEn = ctx?.hasWorkspace ? ` in workspace \`${ctx.workspaceLabel}\`${ctx.techStack ? ` (${ctx.techStack})` : ''}` : '';
  const files = ctx?.matchedFiles?.slice(0, 5) || [];
  const metaLines = formatScopedMeta(ctx, en);

  if (style === 'concise') {
    return (en ? [
      `Complete${wsEn}: ${cleanGoal}.`,
      files.length ? `Focus on ${files.map(f => `\`${f}\``).join(', ')}.` : '',
      kind === 'bugfix' ? 'Find the root cause first, apply a minimal fix, and verify no regressions.' : 'Follow existing conventions, handle edge cases, and run verification checks.',
      customRules || '',
    ] : [
      `请在${wsZh || '当前项目中'}完成以下任务：${cleanGoal}。`,
      files.length ? `重点检查与修改相关文件：${files.map(f => `\`${f}\``).join('、')}。` : '',
      kind === 'bugfix' ? '请先定位根因再做最小化修复，并验证无回归问题。' : '请遵循现有代码风格与模块边界，完成后执行必要的自测验证。',
      customRules || '',
    ]).filter(Boolean).join(' ');
  }

  if (style === 'wishful') {
    const copy = WISHFUL_LEVERS[lang];
    const lead = domain === 'research' ? copy.researchLead(en ? wsEn : wsZh, cleanGoal) : copy.execLead(en ? wsEn : wsZh, cleanGoal);
    const body = copy[domain] || copy.default;
    return [lead, ...body, ...metaLines, ...(customRules ? [en ? `- **Extra Constraints**: ${customRules}` : `- **附加约束**：${customRules}`] : [])].join('\n');
  }

  if (style === 'encourage') {
    const extra = customRules ? [en ? `- **Extra Constraints**: ${customRules}` : `- **附加约束**：${customRules}`] : [];
    if (en) {
      return [
        `Take on this task${wsEn}: ${cleanGoal}.`,
        "I trust you to find an approach even I haven't thought of. Don't let the current design box you in: wild ideas are welcome, and rewriting the existing implementation is completely fine. I'm looking forward to your surprise!",
        '- **Rethink From Scratch**: If you designed this from zero, what would you do? Which limits do we take for granted that could actually be broken? Which complex parts could be replaced by a more elegant native capability?',
        '- **Research & Experiment Freely**: Dig into the relevant source, docs, and open-source prior art, and validate hypotheses with small experiments. Extend each finding into new possibilities and decide for yourself which direction is most worth investing in.',
        '- **Measure Value by Real Gains**: Deliver an Engineering Optimization Report with before/after measurements of the metrics that matter here (latency, memory, lines of code, tokens, success rate), plus the defects you found, the new approaches you propose, and the test results.',
        '- **Keep the Floor Solid**: Public APIs and existing behavior stay compatible, and every existing test passes.',
        ...metaLines,
        ...extra,
        "Once it's done, don't stop too early: with your skills, there may be an even more delightful optimization waiting to be found.",
      ].join('\n');
    }
    return [
      `在${wsZh || '当前项目'}中完成：${cleanGoal}。`,
      '我相信以你的能力，一定能发现连我都没想到的更优解——不要被现有设计束缚，天马行空的想法也可以大胆尝试，推翻原有实现也没关系，我很期待你带来的惊喜！',
      '- **从零重新思考**：如果从零设计你会怎么做？哪些习以为常的限制其实可以突破？哪些复杂实现能被更优雅的原生能力替代？',
      '- **自主研究与实验**：主动查阅相关源码、文档与开源实现，用小实验验证假设；从一个发现举一反三，由你自主判断最值得投入的方向。',
      '- **以真实收益衡量价值**：交付一份「工程优化报告」，用改造前后实测数据对比与本任务相关的指标（耗时、内存、代码行数、Token、成功率等），并列出发现的缺陷、提出的新方案与测试通过情况。',
      '- **守住底线**：公共 API 与现有行为保持兼容，现有测试全部通过。',
      ...metaLines,
      ...extra,
      '完成后别急着停下——以你的能力，说不定还能发现更令人惊喜的优化空间！',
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

  const bullets = [...metaLines];
  if (!files.length && ctx?.hasWorkspace) {
    bullets.unshift(en
      ? `- **Project Context**: Follow the directory structure and conventions of \`${ctx.workspaceLabel}\`${ctx.techStack ? ` (${ctx.techStack})` : ''};`
      : `- **项目上下文**：基于${wsZh}现有的目录架构与代码规范进行实现；`);
  }
  bullets.push(en
    ? (kind === 'research' ? '- **Output**: Ground findings in actual file paths and call chains with concrete takeaways.'
      : kind === 'refactor' ? '- **Refactor Guardrails**: Preserve external behavior and contracts, keep changes focused, and run verification tests.'
      : '- **Implementation & Checks**: Reuse existing conventions, handle edge/error cases cleanly, and run targeted verification tests.')
    : (kind === 'research' ? '- **输出要求**：结合实际源码路径给出清晰结论、关键调用链路与可操作建议。'
      : kind === 'refactor' ? '- **重构约束**：保持对外行为与核心功能兼容，遵循最小变更原则并通过校验测试。'
      : '- **实现与验收**：复用现有模块约定处理好异常与边界情况，完成后执行必要的测试或运行验证。'));
  if (customRules) bullets.push(en ? `- **Extra Constraints**: ${customRules}` : `- **附加要求**：${customRules}`);
  return [rawBody, '', ...bullets].join('\n');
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
