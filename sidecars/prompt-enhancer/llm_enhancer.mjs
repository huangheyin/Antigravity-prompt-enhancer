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
    '2. 若工作区上下文中存在与诉求直接相关的真实文件路径或技术栈约束，自然地将其融入指令（使用反引号标出真实相对路径），不要生硬堆砌无关目录；',
    '3. 篇幅适中（一般为 1 个清晰主旨段 + 3~5 条关键执行要点），避免过度膨胀成冗长八股文。',
  ].join('\n'),

  structured: [
    '采用深度结构化研发指令风格，按以下精炼模块组织输出：',
    '- **任务目标**：一句话明确核心交付结果；',
    '- **关联上下文与定位**：列出涉及的工作区真实文件相对路径、模块与技术栈背景；',
    '- **实施要求与边界约束**：分点说明核心逻辑、兼容性/安全边界及代码规范要求；',
    '- **验证标准**：说明完成后如何自测验证。',
  ].join('\n'),

  bugfix: [
    '采用排错与缺陷修复专项风格：',
    '1. 明确需要排查的异常现象或问题表征；',
    '2. 结合工作区真实相关文件与 Git 变更文件指出优先检查的代码位置与调用链；',
    '3. 要求先定位根因再实施最小化精准修复，避免破坏现有行为，并补充必要的验证或回归检查。',
  ].join('\n'),

  concise: [
    '采用极简高信息密度风格：',
    '控制在 1~3 句紧凑的专业技术指令内，直奔主题并点名关键真实文件路径与核心约束，不写任何多余铺垫或分节标题。',
  ].join('\n'),

  wishful: [
    '采用「妄想许愿式」极限拉伸风格：把用户的普通诉求升级为一个看似过分、但必须可被工程验证的野心目标。',
    '1. **保留真实意图**：不得改变用户真正想解决的问题；大胆的是目标与方案，不是任务本身。',
    '2. **量化极限目标**：至少给出一个数量级指标，例如延迟/吞吐提升 10x~100x、内存或包体下降 1/3、重复代码减半、关键路径零回归、缺陷全部转为属性测试。按任务类型选择 1~2 个真正相关的拉升方向，不要机械照搬。必须写明指标定义、基线、测量方法与目标值；没有真实基线时，要求代理先测量，严禁编造现值或宣称已经达成。',
    '3. **零破坏硬约束**：明确列出不可破坏的公共 API、数据格式、用户可见行为与现有测试；允许删掉大段代码、替换架构或重写热点路径，但必须先证明行为等价，或给出迁移方案与回滚边界。',
    '4. **可证伪验收**：把修过的每个缺陷转成属性测试或回归用例；找出本次改动涉及的隐式不变量，要求形式化约束或给出反例；每个目标都要有可执行的验证命令或判据。',
    '5. **敢提结构性方案**：优先考虑能带来数量级收益的结构性改动，而不是只做局部微调；给出 2~3 个激进方案及取舍，再选风险最低者分阶段落地，并设置止损条件。',
    '6. **拒绝空想**：若目标在当前约束下不可达，要求代理用数据说明上限，并给出最接近的可行目标；不得用“尽力而为”替代量化结论。',
    '7. 输出仍需是一段可直接交给 Coding Agent 的指令正文，不要解释你正在使用什么风格，也不要把目标写成既成事实。',
  ].join('\n'),
};

function splitLeadingSlashCommand(rawPrompt) {
  const trimmed = String(rawPrompt || '').trim();
  const match = /^(\/(?:plan|boost|grill-me|goal|browser|teamwork)\b)\s*([\s\S]*)$/i.exec(trimmed);
  if (match && match[2]?.trim()) {
    return { prefix: match[1] + ' ', body: match[2].trim() };
  }
  return { prefix: '', body: trimmed };
}

export function cleanEnhancedOutput(rawText, preservedPrefix = '') {
  let text = String(rawText || '').trim();
  if (!text) return '';

  // Strip accidental outer single fenced code block if model wrapped the entire prompt
  const outerFence = /^```(?:markdown|md|text|prompt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(text);
  if (outerFence && outerFence[1]?.trim()) {
    text = outerFence[1].trim();
  }

  // 内置通道偶发把注入的执行规则行一起吐出来，清掉以免污染用户草稿
  text = text.replace(/^\s*\[IMPORTANT[^\]]{0,320}\]\s*\r?\n*/i, '');

  // Strip common conversational preambles
  text = text
    .replace(/^(?:好的[，,。！!]?\s*)?(?:以下是|这是)?(?:为您|帮你)?(?:增强|优化|改写|润色)(?:后|过)?的(?:提示词|指令|Prompt)\s*[:：]\s*\r?\n*/i, '')
    .replace(/^Here\s+is\s+the\s+(?:enhanced|optimized|rewritten)\s+prompt\s*:\s*\r?\n*/i, '')
    .trim();

  // Strip wrapping quotes if the entire multi-word text is quoted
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

  const systemPrompt = [
    '你是一名顶级的 AI 编程提示词增强器（Prompt Enhancer，对标 WorkBuddy 输入框提示词增强引擎）。',
    '你的唯一职责是：结合给定的【当前工作区真实上下文】，将用户在对话框中输入的【原始草稿】原地改写为清晰、准确、无歧义的高质量指令，供下游 Coding Agent 直接执行。',
    '',
    '### 铁律（必须严格遵守）：',
    '1. **只输出改写后的最终指令正文**：严禁回答用户问题本身，严禁编写大段实现代码，严禁输出“好的，这是优化后的提示词：”等任何前后缀解释，也不要用 ```markdown 代码块包裹整段输出。',
    '2. **忠于原意，严禁臆造**：保留用户原始诉求中的核心意图、文件名、函数名、报错信息、`@引用` 与参数；只可引用【当前工作区真实上下文】中确实存在的文件路径，绝不编造不存在的文件名或第三方库。用户随输入框附带的文件只能以「附带的 <文件名>」形式提及，不得当作工作区相对路径引用。',
    '3. **语言一致**：若原始草稿为中文则输出专业简体中文（代码标识符、文件路径、命令行、技术专有名词保持英文原样）；若原始草稿为英文则输出英文。',
    '4. **精准融合上下文**：当用户使用“这个项目”、“刚才改的地方”、“加个按钮”等简略表述时，利用工作区目录、高相关文件路径、Git 变更与前序对话摘要将其具体化；与诉求无关的文件一概忽略。',
    '5. **禁止复述与说教**：不要在输出里重复上述任何规则、不要解释你打算怎么写、不要以“根据指令要求”“基于当前工作区”开头做说明，直接给出最终指令正文即可。',
    '',
    `### 当前增强风格要求：\n${styleGuide}`,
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

// ---------------- Engine 1: External OpenAI-Compatible / Gemini Direct API ----------------

function redactUrl(u) {
  return String(u || '').replace(/([?&]key=)[^&]*/gi, '$1***');
}

/** 网络失败分类：返回稳定的 code + params，由展示层按语言渲染。 */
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

/** 构造带 code 的错误：message 仍是中文，便于日志与旧调用方；展示层可用 code 重新渲染。 */
function networkFailureError(err, url) {
  const n = classifyNetworkFailure(err, url);
  return apiError(n.code, n.params);
}

function apiError(code, params = {}) {
  const err = new Error(errorText(code, params, 'zh'));
  err.code = code;
  err.params = params;
  return err;
}

export async function enhanceViaExternalApi({
  systemPrompt,
  userMessage,
  settings,
  apiKey,
  signal,
}) {
  const protocol = settings.apiProtocol || 'openai';
  const baseUrl = String(settings.apiBaseUrl || '').trim().replace(/\/+$/, '');
  const model = String(settings.apiModel || '').trim();
  if (!baseUrl || !model) {
    throw apiError('API_URL_MODEL_MISSING');
  }
  if (!apiKey && settings.apiProvider !== 'ollama' && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl)) {
    throw apiError('NO_API_KEY');
  }

  if (protocol === 'gemini') {
    const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userMessage }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 1500 },
        }),
        signal,
      });
    } catch (err) {
      throw networkFailureError(err, endpoint);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw apiError('GEMINI_HTTP_ERROR', { detail: data?.error?.message || 'HTTP ' + res.status, status: res.status, url: redactUrl(endpoint) });
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map(p => p?.text || '').join('').trim();
    if (!text) throw apiError('GEMINI_EMPTY');
    return text;
  }

  // OpenAI-compatible Chat Completions
  const chatUrl = /\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let res;
  try {
    res = await fetch(chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
        temperature: 0.3,
        max_tokens: 1500,
        stream: false,
      }),
      signal,
    });
  } catch (err) {
    // 裸的 "fetch failed" 对用户没有信息量，补上地址与可能原因
    throw networkFailureError(err, chatUrl);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.error?.message || data?.message || `API 请求失败 (HTTP ${res.status})`;
    throw apiError('API_HTTP_ERROR', { detail, status: res.status, url: chatUrl });
  }
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw apiError('API_EMPTY', { url: chatUrl });
  return text;
}

/**
 * 面板「测试连接」：用最小请求验证 Base URL / 模型名 / Key 是否可用，返回耗时与可定位的错误。
 */
export async function probeExternalApi({ settings, apiKey = '', timeoutMs = 8000 } = {}) {
  const startedAt = Date.now();
  const protocol = settings?.apiProtocol || 'openai';
  const baseUrl = String(settings?.apiBaseUrl || '').trim().replace(/\/+$/, '');
  const model = String(settings?.apiModel || '').trim();
  const took = () => Date.now() - startedAt;

  if (!baseUrl || !model) {
    return { ok: false, error: errorText('API_URL_MODEL_MISSING', {}, 'zh'), errorCode: 'API_URL_MODEL_MISSING', latencyMs: took() };
  }
  const keyOptional = settings?.apiProvider === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);
  if (!apiKey && !keyOptional) {
    return { ok: false, error: errorText('NO_API_KEY', {}, 'zh'), errorCode: 'NO_API_KEY', latencyMs: took() };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('probe timeout')), timeoutMs);
  try {
    if (protocol === 'gemini') {
      const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      let res;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 8 },
          }),
          signal: ctrl.signal,
        });
      } catch (err) {
        const n = classifyNetworkFailure(err, endpoint);
        return { ok: false, error: errorText(n.code, n.params, 'zh'), errorCode: n.code, errorParams: n.params, latencyMs: took() };
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = data?.error?.message || 'HTTP ' + res.status;
        const ep = { detail, status: res.status, url: redactUrl(endpoint) };
        return { ok: false, error: errorText('GEMINI_HTTP_ERROR', ep, 'zh'), errorCode: 'GEMINI_HTTP_ERROR', errorParams: ep, latencyMs: took() };
      }
      const reply = (data?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('').trim();
      return { ok: true, latencyMs: took(), model, reply: reply.slice(0, 60) };
    }

    const chatUrl = /\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    let res;
    try {
      res = await fetch(chatUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 8,
          temperature: 0,
          stream: false,
        }),
        signal: ctrl.signal,
      });
    } catch (err) {
      const n = classifyNetworkFailure(err, chatUrl);
      return { ok: false, error: errorText(n.code, n.params, 'zh'), errorCode: n.code, errorParams: n.params, latencyMs: took() };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data?.error?.message || 'HTTP ' + res.status;
      const hintCode = res.status === 401 || res.status === 403 ? 'API_HINT_AUTH'
        : res.status === 404 ? 'API_HINT_URL'
        : res.status === 429 ? 'API_HINT_QUOTA' : '';
      const ep = { detail, status: res.status, url: chatUrl, hintCode };
      return { ok: false, error: errorText('API_HTTP_ERROR', ep, 'zh'), errorCode: 'API_HTTP_ERROR', errorParams: ep, latencyMs: took() };
    }
    const reply = String(data?.choices?.[0]?.message?.content || '').trim();
    return { ok: true, latencyMs: took(), model, reply: reply.slice(0, 60) };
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
  if (!addr || !csrf) {
    throw apiError('BUILTIN_NO_CREDENTIALS');
  }

  const baseUrl = `http://${addr}/product.v1.ConversationService`;
  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': csrf,
  };

  const combinedPrompt = [
    '[IMPORTANT EXECUTION RULE: DO NOT CALL ANY TOOLS. Do NOT read files, search, or run commands. Respond immediately in plain text ONLY with the rewritten prompt.]',
    '',
    systemPrompt,
    '',
    userMessage,
  ].join('\n');

  let tempConvId = '';
  const cleanup = async () => {
    if (!tempConvId) return;
    const cid = tempConvId;
    tempConvId = '';
    try {
      const del = await loopbackHttpJson(`${baseUrl}/DeleteConversation`, {
        method: 'POST',
        headers,
        body: { conversationId: cid },
        timeoutMs: 3000,
      });
      if (!del.ok) {
        await loopbackHttpJson(`${baseUrl}/UpdateConversation`, {
          method: 'POST',
          headers,
          body: { conversationId: cid, annotations: { archived: true } },
          timeoutMs: 2500,
        });
      }
    } catch {}
  };

  try {
    const createRes = await loopbackHttpJson(`${baseUrl}/CreateConversation`, {
      method: 'POST',
      headers,
      body: {
        title: '✨ Prompt Enhancer Draft',
        model: builtinModel || 'flash_lite',
        tags: ['agy-prompt-enhancer-ephemeral'],
        prompt: [{ text: combinedPrompt }],
      },
      timeoutMs: 6000,
    });

    const conv = createRes.data?.conversation || createRes.data;
    tempConvId = String(conv?.id || '').trim();
    if (!createRes.ok || !tempConvId) {
      const raw = String(createRes.data?.message || '');
      if (/unknown model/i.test(raw)) {
        const err = apiError('UNKNOWN_MODEL', { model: builtinModel });
        err.code = 'UNKNOWN_MODEL';
        // The server just told us the catalog drifted — drop the cache so the panel re-reads it.
        modelCatalogCache = { ...modelCatalogCache, at: 0 };
        throw err;
      }
      throw apiError('BUILTIN_CREATE_FAILED', { detail: raw || 'HTTP ' + createRes.status });
    }

    const deadline = Date.now() + timeoutMs;
    let seenRunning = conv?.state?.runState === 'RUN_STATE_RUNNING';

    while (Date.now() < deadline) {
      if (signal?.aborted) throw apiError('ENHANCE_CANCELED');
      await new Promise(r => setTimeout(r, 380));
      if (signal?.aborted) throw apiError('ENHANCE_CANCELED');

      const stRes = await loopbackHttpJson(`${baseUrl}/GetConversation`, {
        method: 'POST',
        headers,
        body: { conversationId: tempConvId },
        timeoutMs: 2500,
      }).catch(() => null);

      const curConv = stRes?.data?.conversation || stRes?.data;
      const runState = String(curConv?.state?.runState || '');
      if (runState === 'RUN_STATE_RUNNING') {
        seenRunning = true;
        continue;
      }

      if (runState === 'RUN_STATE_IDLE' || (!runState && seenRunning)) {
        // Allow SQLite WAL flush
        await new Promise(r => setTimeout(r, 160));
        const reply = extractLatestAssistantReply(tempConvId, productRoots);
        if (reply) return reply;
        if (seenRunning) {
          await new Promise(r => setTimeout(r, 320));
          const retryReply = extractLatestAssistantReply(tempConvId, productRoots);
          if (retryReply) return retryReply;
          break;
        }
      }
    }
    // The run finished without an assistant message; most likely the upstream call failed
    // (quota / rate limit). Report the real reason instead of blaming a timeout.
    const runError = extractRunError(tempConvId, productRoots);
    if (runError) {
      const err = apiError('BUILTIN_RUN_FAILED', { detail: runError });
      err.code = 'BUILTIN_RUN_FAILED';
      throw err;
    }
    throw apiError('BUILTIN_TIMEOUT');
  } finally {
    await cleanup();
  }
}

// ---------------- Built-in model catalogue (Antigravity Language Server) ----------------

const MODEL_CATALOG_TTL_MS = 90_000;

// Last-resort list used only when the language server cannot be reached. Kept short and
// limited to ids that have stayed stable across recent builds.
const FALLBACK_BUILTIN_MODELS = [
  { id: 'flash_lite', label: 'Flash Lite（通用别名）', recommended: true, thinking: false, quotaRemaining: null, alias: true },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', recommended: true, quotaRemaining: null },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)', recommended: false, quotaRemaining: null },
  { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)', recommended: false, quotaRemaining: null },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)', recommended: false, quotaRemaining: null },
];

let modelCatalogCache = { at: 0, models: [], source: 'none', error: '' };

// Legacy ids the language server still resolves but no longer advertises. Kept so the
// default setting stays selectable and clearly labelled instead of looking broken.
const LEGACY_ALIASES = [
  { id: 'flash_lite', label: 'Flash Lite（通用别名）', recommended: true, thinking: false, quotaRemaining: null, alias: true },
];

function withLegacyAliases(models) {
  const ids = new Set(models.map(m => m.id));
  const missing = LEGACY_ALIASES.filter(a => !ids.has(a.id));
  return missing.length ? [...missing, ...models] : models;
}

/**
 * Normalise the GetAvailableModels payload into a compact catalogue.
 * Shape: { response: { models: { "<id>": { displayName, recommended, quotaInfo: { remainingFraction } } } } }
 */
export function parseAvailableModels(payload) {
  const models = payload?.response?.models || payload?.models || null;
  if (!models || typeof models !== 'object') return [];
  const out = [];
  for (const [id, meta] of Object.entries(models)) {
    if (!id || !meta || typeof meta !== 'object') continue;
    // tab_* are inline-completion models; *-image cannot do text rewrite.
    if (/^tab_/i.test(id) || /-image$/i.test(id)) continue;
    const quota = Number(meta?.quotaInfo?.remainingFraction);
    const provider = String(meta?.apiProvider || meta?.modelProvider || '');
    out.push({
      id,
      label: String(meta?.displayName || '').trim() || id,
      recommended: Boolean(meta?.recommended),
      thinking: Boolean(meta?.supportsThinking),
      provider,
      // remainingFraction is only meaningful for the Google quota pool; Anthropic models
      // report 1 while actually being billed against a separate (often empty) credit balance.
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
    return { ...modelCatalogCache };
  }

  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;

  if (!addr || !csrf) {
    if (modelCatalogCache.models.length) return { ...modelCatalogCache, stale: true };
    modelCatalogCache = { at: now, models: FALLBACK_BUILTIN_MODELS, source: 'fallback', error: '未检测到 Antigravity 本地服务凭据' };
    return { ...modelCatalogCache };
  }

  try {
    const res = await loopbackHttpJson(`http://${addr}/exa.language_server_pb.LanguageServerService/GetAvailableModels`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: {},
      timeoutMs: 4000,
    });
    const models = res.ok ? withLegacyAliases(parseAvailableModels(res.data)) : [];
    if (!models.length) throw new Error(`模型列表返回为空 (HTTP ${res.status})`);
    modelCatalogCache = { at: now, models, source: 'language_server', error: '' };
  } catch (err) {
    const error = err?.message || '获取模型列表失败';
    if (modelCatalogCache.models.length) {
      modelCatalogCache = { ...modelCatalogCache, stale: true, error };
    } else {
      modelCatalogCache = { at: now, models: withLegacyAliases(FALLBACK_BUILTIN_MODELS), source: 'fallback', error };
    }
  }
  return { ...modelCatalogCache };
}

export function getCachedBuiltinModels() {
  return modelCatalogCache.models;
}

// ---------------- Engine 3: Instant Local Context-Aware Enhancer (0ms Offline / Fallback) ----------------

function inferTaskKind(text) {
  if (/报错|错误|失败|异常|卡住|崩溃|不生效|无效|修复|排查|bug|error|fix|fail|broken|crash/i.test(text)) {
    return 'bugfix';
  }
  if (/重构|优化|精简|性能|提速|拆分|整理|refactor|optimize|clean/i.test(text)) {
    return 'refactor';
  }
  if (/为什么|怎么|如何|分析|查看|解释|调研|原理|explain|how|why|review/i.test(text)) {
    return 'research';
  }
  return 'feature';
}

export function enhanceViaLocalTemplate({ rawBody, style = 'balanced', customRules = '', ctx }) {
  const kind = style === 'bugfix' ? 'bugfix' : inferTaskKind(rawBody);
  const files = ctx?.matchedFiles?.slice(0, 5) || [];
  const dirty = ctx?.gitDirtyFiles?.slice(0, 4) || [];
  const wsLine = ctx?.hasWorkspace
    ? `当前工作区 \`${ctx.workspaceLabel}\`${ctx.techStack ? `（${ctx.techStack}）` : ''}`
    : '';

  if (style === 'wishful') {
    const lines = [];
    lines.push('### 极限目标（许愿模式）');
    lines.push(`在${wsLine || '当前项目'}中完成：${rawBody.replace(/[。！!]+$/, '')}。`);
    lines.push('请先把现状量化为可复现的基线，再设定一个看似过分但可验证的拉伸目标：优先考虑 10x 级性能/吞吐提升、内存或包体下降 1/3、重复代码减半、关键路径零回归、缺陷全部转为属性测试等与任务真正相关的方向。写明指标定义、测量方法与目标值；没有基线先测量，不得编造现值。');
    lines.push('');
    lines.push('### 不可破坏约束');
    lines.push('- 公共 API、数据格式与用户可见行为保持兼容；');
    lines.push('- 现有测试必须全绿，新增改动需提供迁移或回滚路径；');
    lines.push('- 允许删改热点代码，但必须先证明行为等价。');
    if (customRules) lines.push(`- 附加约束：${customRules}`);
    lines.push('');
    lines.push('### 可证伪验收');
    lines.push('- 为本次修复的每个缺陷补充属性测试或回归用例；');
    lines.push('- 找出涉及的隐式不变量，给出形式化约束或反例；');
    lines.push('- 给出可执行的基准/验证命令与通过阈值。');
    lines.push('');
    if (files.length || dirty.length) {
      lines.push('### 工作区定位');
      if (files.length) lines.push(`- **优先关注文件**：${files.map(f => `\`${f}\``).join('、')}`);
      if (dirty.length) lines.push(`- **近期未提交变更**：${dirty.map(f => `\`${f}\``).join('、')}`);
      lines.push('');
    }
    lines.push('### 执行策略');
    lines.push('先测量基线 → 给出 2~3 个激进方案及取舍 → 选择风险最低者分阶段实施 → 每阶段验证并保留止损点；若目标不可达，用数据说明上限并给出最接近的可行目标。');
    return lines.join('\n');
  }

  if (style === 'concise') {
    const parts = [
      `请在${wsLine || '当前项目中'}完成以下任务：${rawBody.replace(/[。！!]+$/, '')}。`,
      files.length ? `重点检查与修改相关文件：${files.map(f => `\`${f}\``).join('、')}。` : '',
      kind === 'bugfix'
        ? '请先定位根因再做最小化修复，并验证无回归问题。'
        : '请遵循现有代码风格与模块边界，完成后执行必要的自测验证。',
      customRules ? `${customRules}` : '',
    ].filter(Boolean);
    return parts.join(' ');
  }

  if (style === 'structured' || kind === 'bugfix') {
    const lines = [];
    lines.push(`### 任务目标`);
    lines.push(rawBody);
    lines.push('');
    if (ctx?.hasWorkspace || files.length || dirty.length) {
      lines.push(`### 工作区上下文定位`);
      if (wsLine) lines.push(`- **所属工作区**：${wsLine}（路径：\`${ctx.workspacePath}\`）`);
      if (files.length) lines.push(`- **优先关注文件**：${files.map(f => `\`${f}\``).join('、')}`);
      if (dirty.length) lines.push(`- **近期未提交变更**：${dirty.map(f => `\`${f}\``).join('、')}`);
      lines.push('');
    }
    lines.push(`### 实施要求与约束`);
    if (kind === 'bugfix') {
      lines.push(`1. 先阅读上述关联代码理清触发链路与根本原因，避免盲目打补丁；`);
      lines.push(`2. 采用最小侵入方案修复问题，保持与现有接口、状态及异常处理风格一致；`);
      lines.push(`3. 检查是否存在同类边界隐患，并运行相关测试或校验命令确认修复生效。`);
    } else {
      lines.push(`1. 充分复用工作区现有工具函数、架构约定与依赖，不引入不必要的外部包；`);
      lines.push(`2. 完善边界条件与异常兜底处理，确保改动清晰可维护；`);
      lines.push(`3. 完成后运行对应的构建、语法检查或单元测试验证结果。`);
    }
    if (customRules) {
      lines.push(`4. 附加约束：${customRules}`);
    }
    return lines.join('\n');
  }

  // Default balanced style
  const bullets = [];
  if (files.length) {
    bullets.push(`- **关联代码参考**：优先结合工作区中的 ${files.map(f => `\`${f}\``).join('、')} 梳理现有实现逻辑；`);
  } else if (wsLine) {
    bullets.push(`- **项目上下文**：基于${wsLine}现有的目录架构与代码规范进行实现；`);
  }
  if (dirty.length && !files.length) {
    bullets.push(`- **近期改动上下文**：注意兼顾当前正在修改的 ${dirty.map(f => `\`${f}\``).join('、')}；`);
  }
  if (kind === 'research') {
    bullets.push(`- **输出要求**：结合实际源码路径给出清晰结论、关键调用链路与可操作建议。`);
  } else if (kind === 'refactor') {
    bullets.push(`- **重构约束**：保持对外行为与核心功能兼容，遵循最小变更原则并通过校验测试。`);
  } else {
    bullets.push(`- **实现与验收**：复用现有模块约定处理好异常与边界情况，完成后执行必要的测试或运行验证。`);
  }
  if (customRules) {
    bullets.push(`- **附加要求**：${customRules}`);
  }

  return [
    rawBody,
    '',
    ...bullets,
  ].join('\n');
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
  if (!cleanRaw) {
    return { ok: false, error: errorText('EMPTY_DRAFT', {}, 'zh'), errorCode: 'EMPTY_DRAFT' };
  }

  const { prefix, body } = splitLeadingSlashCommand(cleanRaw);
  const effectiveStyle = styleOverride || settings.style || 'balanced';

  const ctx = await collectEnhancementContext({
    rawPrompt: body,
    convId,
    workspaceHint,
    projectId,
    explicitWorkspace,
    includeWorkspaceContext: settings.includeWorkspaceContext !== false,
    includeRecentTurns: settings.includeRecentTurns !== false,
    // 页面侧默认跟随设置项；CLI 显式传 true
    allowRecentFallback: allowRecentFallback === undefined ? settings.recentFallback === true : Boolean(allowRecentFallback),
    productRoots,
  });

  const { systemPrompt, userMessage } = buildPromptEnhancerPayload({
    rawBody: body,
    style: effectiveStyle,
    customRules: settings.customRules || '',
    ctx,
    attachments,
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
    const canUseExternal = Boolean(
      settings.apiBaseUrl
      && settings.apiModel
      && (apiKey || settings.apiProvider === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(settings.apiBaseUrl)),
    );
    const canUseBuiltin = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);

    if (mode === 'local') {
      enhancedRaw = enhanceViaLocalTemplate({ rawBody: body, style: effectiveStyle, customRules: settings.customRules, ctx });
      engineUsed = 'local';
    } else if (mode === 'api') {
      enhancedRaw = await enhanceViaExternalApi({
        systemPrompt,
        userMessage,
        settings,
        apiKey,
        signal: timeoutCtrl.signal,
      });
      engineUsed = `api:${settings.apiProvider || 'custom'}`;
    } else if (mode === 'builtin') {
      enhancedRaw = await enhanceViaAntigravityBuiltin({
        systemPrompt,
        userMessage,
        builtinModel: settings.builtinModel || 'flash_lite',
        timeoutMs,
        signal: timeoutCtrl.signal,
        productRoots,
      });
      engineUsed = `builtin:${settings.builtinModel || 'flash_lite'}`;
    } else {
      // mode === 'auto': External API (if configured) -> Antigravity Built-in -> Local Context Template
      const errors = [];
      if (canUseExternal) {
        try {
          enhancedRaw = await enhanceViaExternalApi({
            systemPrompt,
            userMessage,
            settings,
            apiKey,
            signal: timeoutCtrl.signal,
          });
          engineUsed = `api:${settings.apiProvider || 'custom'}`;
        } catch (err) {
          if (signal?.aborted) throw err;
          errors.push(`外部 API: ${err.message}`);
        }
      }
      if (!enhancedRaw && canUseBuiltin) {
        try {
          enhancedRaw = await enhanceViaAntigravityBuiltin({
            systemPrompt,
            userMessage,
            builtinModel: settings.builtinModel || 'flash_lite',
            timeoutMs,
            signal: timeoutCtrl.signal,
            productRoots,
          });
          engineUsed = `builtin:${settings.builtinModel || 'flash_lite'}`;
          // 外部 API 被跳过/失败时要说清楚，否则用户会以为自己的 Key 生效了
          if (errors.length) {
            fallbackNotice = `外部 API 不可用，已改用内置模型（${errors[0]}）`;
            fallbackCode = 'FALLBACK_TO_BUILTIN';
          }
        } catch (err) {
          if (signal?.aborted) throw err;
          errors.push(`内置模型: ${err.message}`);
        }
      }
      if (!enhancedRaw) {
        enhancedRaw = enhanceViaLocalTemplate({ rawBody: body, style: effectiveStyle, customRules: settings.customRules, ctx });
        engineUsed = 'local-fallback';
        if (errors.length) {
          fallbackNotice = `已自动切换离线工作区增强（${errors[0]}）`;
          fallbackCode = 'FALLBACK_TO_LOCAL';
        }
      }
    }

    const enhancedPrompt = cleanEnhancedOutput(enhancedRaw, prefix);
    if (!enhancedPrompt) {
      return { ok: false, error: errorText('EMPTY_RESULT', {}, 'zh'), errorCode: 'EMPTY_RESULT' };
    }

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
