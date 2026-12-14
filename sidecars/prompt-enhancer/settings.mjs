import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const STYLE_PRESETS = [
  {
    id: 'balanced',
    label: '✨ 标准均衡',
    labelEn: '✨ Balanced',
    shortLabel: '均衡',
    desc: 'WorkBuddy 默认风格：去废话、消歧义、注入真实工作区文件路径与技术栈约束，自然清晰不过度冗长。',
    descEn: 'WorkBuddy default: strips filler, removes ambiguity, weaves in real workspace paths and stack constraints. Clear without bloat.',
  },
  {
    id: 'structured',
    label: '📐 深度结构化',
    labelEn: '📐 Structured',
    shortLabel: '结构化',
    desc: '按「背景与目标 / 关联工作区文件 / 实施细则与约束 / 验收标准」分块展开，适合复杂新功能与架构重构。',
    descEn: 'Sections for goal, related workspace files, implementation constraints and acceptance criteria. Good for complex features and refactors.',
  },
  {
    id: 'bugfix',
    label: '🐛 排错修复专项',
    labelEn: '🐛 Bugfix',
    shortLabel: '排错',
    desc: '聚焦异常现象、疑似关联文件与调用链、根因定位要求、最小化修复边界及回归验证。',
    descEn: 'Focuses on the symptom, likely files and call chain, root-cause first, minimal fix and regression checks.',
  },
  {
    id: 'concise',
    label: '⚡ 极简高密',
    labelEn: '⚡ Concise',
    shortLabel: '极简',
    desc: '浓缩为 1~3 句高信息密度的专业研发指令 + 精准相对路径锚点，极致省 Token。',
    descEn: 'Compressed into 1–3 dense sentences with precise relative-path anchors. Minimal tokens.',
  },
  {
    id: 'wishful',
    label: '🌌 妄想许愿',
    labelEn: '🌌 Wishful',
    shortLabel: '许愿',
    desc: '土豆姐（@poteto）许愿式指令：10x–100x 性能与 -1/3 内存、删半代码零破坏、缺陷全转属性测试、隐式不变量证明或找反例；直接高压逼出架构级最优解。',
    descEn: '@poteto-style delusional prompting: demand 10x–100x speed & 1/3 less memory, cut half the bloat without breaking anything, turn every bug into a property test, and prove or counterexample implicit invariants.',
  },
  {
    id: 'encourage',
    label: '🌱 鼓励探索',
    labelEn: '🌱 Encourage',
    shortLabel: '鼓励',
    desc: '鼓励式教育风格：充分信任、放手探索，引导从零重新设计与突破习以为常的限制，鼓励自主研究、实验与举一反三，并要求以实测「工程优化报告」交付可验证的惊喜成果。',
    descEn: 'Encouragement-driven: trust the agent, invite from-scratch redesign and bold experiments, let it pick the most valuable direction, and require a measured engineering report as proof.',
  },
  {
    id: 'skeptic',
    label: '⚔️ 其他 AI 和我说……',
    labelEn: '⚔️ Another AI told me…',
    shortLabel: '找茬',
    shortLabelEn: 'Skeptic',
    desc: '把别家 AI 结论改写成挑剔的对抗性质询提示词：让下游 AI 逐条找反例、挑漏洞与伪前提，禁止和稀泥',
    descEn: 'Rewrites another AI\'s claims into a sharp adversarial audit prompt so the target AI hunts counterexamples, logic gaps, and broken premises—no sycophancy.',
  },
];

export const API_PROVIDER_PRESETS = [
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    placeholderKey: 'sk-...',
  },
  {
    id: 'gemini',
    name: 'Google Gemini API',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    placeholderKey: 'AIzaSy...',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 (SiliconFlow)',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    placeholderKey: 'sk-...',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    placeholderKey: 'sk-or-...',
  },
  {
    id: 'openai',
    name: 'OpenAI 官方 / 兼容反代',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    placeholderKey: 'sk-...',
  },
  {
    id: 'ollama',
    name: 'Ollama 本地模型 (免 Key)',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    placeholderKey: 'ollama (可留空)',
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: '',
    placeholderKey: 'sk-...',
  },
];

export const DEFAULT_SETTINGS = {
  enabled: true,
  shortcutEnabled: true,
  buttonLabelMode: 'icon_text', // 'icon_text' | 'icon_only'
  includeWorkspaceContext: true,
  includeRecentTurns: true,
  locale: 'auto',
  recentFallback: false,
  style: 'balanced',
  engine: 'auto', // 'auto' | 'builtin' | 'api' | 'local'
  builtinModel: 'flash_lite', // 'flash_lite' | 'flash'
  apiProvider: 'deepseek',
  apiProtocol: 'openai', // 'openai' | 'gemini'
  apiBaseUrl: 'https://api.deepseek.com/v1',
  apiModel: 'deepseek-chat',
  customRules: '',
  timeoutSec: 25,
};

export function getDataDir(customDir = '') {
  if (customDir) return resolve(customDir);
  if (process.env.AGY_PROMPT_ENHANCER_DATA_DIR) {
    return resolve(process.env.AGY_PROMPT_ENHANCER_DATA_DIR);
  }
  if (process.env.PLUGIN_DATA) {
    return resolve(process.env.PLUGIN_DATA);
  }
  return join(homedir(), '.gemini', 'config', 'plugin-data', 'agy-prompt-enhancer');
}

function writeJsonAtomic(filePath, obj) {
  const dir = resolve(filePath, '..');
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, filePath);
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch {}
    throw err;
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}****${s.slice(-2)}`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

export const VALID_STYLE_IDS = new Set(STYLE_PRESETS.map(s => s.id));
export const VALID_ENGINE_IDS = new Set(['auto', 'builtin', 'api', 'local']);

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readMtimeMs(filePath) {
  try { return Number(statSync(filePath)?.mtimeMs) || 0; } catch { return 0; }
}

/**
 * Resolve the active plugin data directory for CLI commands.
 * Matches the live Sidecar's PLUGIN_DATA directory (via live runtime.json PID) instead of reading a stale fallback.
 */
export function resolveCliDataDir({ env = process.env, home = homedir(), roots = [] } = {}) {
  if (env.AGY_PROMPT_ENHANCER_DATA_DIR) return resolve(env.AGY_PROMPT_ENHANCER_DATA_DIR);
  if (env.PLUGIN_DATA) return resolve(env.PLUGIN_DATA);

  const legacyDir = join(home, '.gemini', 'config', 'plugin-data', 'agy-prompt-enhancer');
  const candidates = [];
  const pushDir = d => {
    const r = d ? resolve(d) : '';
    if (r && !candidates.includes(r)) candidates.push(r);
  };
  for (const root of (Array.isArray(roots) ? roots : [])) {
    pushDir(join(root, 'plugin_data', 'agy-prompt-enhancer'));
  }
  pushDir(legacyDir);

  let bestLive = null;
  let bestSettings = null;
  for (const dir of candidates) {
    const rtPath = join(dir, 'runtime.json');
    const rt = readJsonSafe(rtPath, null);
    if (rt && Number.isInteger(rt.port) && rt.port > 0 && isPidAlive(rt.pid)) {
      const ts = Date.parse(rt.startedAt || '') || readMtimeMs(rtPath);
      if (!bestLive || ts > bestLive.ts) bestLive = { dir, ts };
    }
    const stPath = join(dir, 'settings.json');
    if (existsSync(stPath)) {
      const mtime = readMtimeMs(stPath);
      if (!bestSettings || mtime > bestSettings.mtime) bestSettings = { dir, mtime };
    }
  }
  return bestLive?.dir || bestSettings?.dir || legacyDir;
}

export function sanitizeSettings(raw = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  const validLabelModes = new Set(['icon_text', 'icon_only']);
  // Model ids come from the live Antigravity catalogue, so accept any well-formed id
  // instead of pinning a whitelist that goes stale on every release.
  const rawBuiltinModel = String(merged.builtinModel || '').trim().slice(0, 80);

  return {
    enabled: Boolean(merged.enabled),
    shortcutEnabled: Boolean(merged.shortcutEnabled),
    buttonLabelMode: validLabelModes.has(merged.buttonLabelMode) ? merged.buttonLabelMode : 'icon_text',
    includeWorkspaceContext: Boolean(merged.includeWorkspaceContext),
    includeRecentTurns: Boolean(merged.includeRecentTurns),
    recentFallback: Boolean(merged.recentFallback),
    locale: ['auto', 'zh', 'en'].includes(String(merged.locale)) ? String(merged.locale) : 'auto',
    style: VALID_STYLE_IDS.has(merged.style) ? merged.style : 'balanced',
    engine: VALID_ENGINE_IDS.has(merged.engine) ? merged.engine : 'auto',
    builtinModel: /^[a-zA-Z0-9._-]+$/.test(rawBuiltinModel) ? rawBuiltinModel : 'flash_lite',
    apiProvider: String(merged.apiProvider || 'deepseek').trim().slice(0, 40),
    apiProtocol: new Set(['openai', 'gemini']).has(merged.apiProtocol) ? merged.apiProtocol : 'openai',
    apiBaseUrl: String(merged.apiBaseUrl || '').trim().replace(/\/+$/, '').slice(0, 300),
    apiModel: String(merged.apiModel || '').trim().slice(0, 120),
    customRules: String(merged.customRules || '').trim().slice(0, 1200),
    timeoutSec: Math.max(6, Math.min(60, Number(merged.timeoutSec) || 25)),
  };
}

export function createSettingsStore({ dataDir = '' } = {}) {
  const dir = getDataDir(dataDir);
  const settingsFile = join(dir, 'settings.json');
  const secretsFile = join(dir, 'secrets.json');
  const historyFile = join(dir, 'history.json');

  let cachedSettings = null;

  const read = () => {
    if (!cachedSettings) {
      cachedSettings = sanitizeSettings(readJsonSafe(settingsFile, DEFAULT_SETTINGS));
    }
    return { ...cachedSettings };
  };

  const update = (patch = {}) => {
    const cur = read();
    const next = sanitizeSettings({ ...cur, ...(patch || {}) });
    cachedSettings = next;
    writeJsonAtomic(settingsFile, next);
    return { ...next };
  };

  const readApiKey = () => {
    const sec = readJsonSafe(secretsFile, {});
    return String(sec.apiKey || '').trim();
  };

  const saveApiKey = apiKey => {
    const clean = String(apiKey ?? '').trim();
    writeJsonAtomic(secretsFile, { apiKey: clean, updatedAt: new Date().toISOString() });
    return clean;
  };

  const getPublicSettings = () => {
    const s = read();
    const key = readApiKey();
    return {
      ...s,
      hasApiKey: Boolean(key) || s.apiProvider === 'ollama',
      maskedApiKey: maskApiKey(key),
    };
  };

  const readHistory = (limit = 25) => {
    const data = readJsonSafe(historyFile, { items: [] });
    const list = Array.isArray(data.items) ? data.items : [];
    return list.slice(0, Math.max(1, Math.min(50, Number(limit) || 25)));
  };

  const appendHistory = entry => {
    const list = readHistory(30);
    const item = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      rawPrompt: String(entry?.rawPrompt || '').slice(0, 4000),
      enhancedPrompt: String(entry?.enhancedPrompt || '').slice(0, 8000),
      style: String(entry?.style || 'balanced'),
      engineUsed: String(entry?.engineUsed || 'unknown'),
      workspacePath: String(entry?.workspacePath || ''),
      workspaceLabel: String(entry?.workspaceLabel || '全局对话'),
      matchedFiles: Array.isArray(entry?.matchedFiles) ? entry.matchedFiles.slice(0, 10) : [],
      durationMs: Math.max(0, Number(entry?.durationMs) || 0),
    };
    const next = [item, ...list.filter(x => x.rawPrompt !== item.rawPrompt || x.style !== item.style)].slice(0, 30);
    writeJsonAtomic(historyFile, { items: next });
    return item;
  };

  const clearHistory = () => {
    writeJsonAtomic(historyFile, { items: [] });
    return [];
  };

  return {
    dataDir: dir,
    read,
    update,
    readApiKey,
    saveApiKey,
    getPublicSettings,
    readHistory,
    appendHistory,
    clearHistory,
  };
}
