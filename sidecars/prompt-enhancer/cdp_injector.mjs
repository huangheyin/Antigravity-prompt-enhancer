import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensureNoProxyLoopback, loopbackHttpJson } from './context_scanner.mjs';
import { ERROR_EN, ERROR_ZH, PAGE_EN } from './i18n.mjs';
import { STYLE_PRESETS } from './settings.mjs';

const BINDING_NAME = '__agyPromptEnhancerInvoke';
const RUNTIME_GLOBAL = '__agyPromptEnhancerRuntime';
const INSTANCE_ID = `pe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

function discoverLinuxProcCdpHints(procDir = '/proc') {
  const userDataDirs = [];
  const directPorts = [];
  try {
    if (!existsSync(procDir)) return { userDataDirs, directPorts };
    for (const pid of readdirSync(procDir)) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        const cmd = readFileSync(join(procDir, pid, 'cmdline'), 'utf8');
        if (!/antigravity/i.test(cmd)) continue;
        const args = cmd.split('\0').filter(Boolean);
        for (const a of args) {
          const mPort = /^--remote-debugging-port=(\d{2,5})$/.exec(a);
          if (mPort && Number(mPort[1]) > 0 && !directPorts.includes(mPort[1])) {
            directPorts.push(mPort[1]);
          }
          const mDir = /^--user-data-dir=(.+)$/.exec(a);
          if (mDir?.[1] && !userDataDirs.includes(mDir[1])) {
            userDataDirs.push(mDir[1]);
          }
        }
      } catch {}
    }
  } catch {}
  return { userDataDirs, directPorts };
}

export function resolveDevToolsPortCandidates({
  platform = process.platform,
  env = process.env,
  home = homedir(),
} = {}) {
  const rawFiles = [];
  const pushFile = p => {
    if (p && !rawFiles.includes(p)) rawFiles.push(p);
  };
  let directPorts = [];

  if (platform === 'darwin') {
    for (const p of [
      join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Antigravity IDE', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Google', 'Antigravity', 'DevToolsActivePort'),
    ]) pushFile(p);
  } else if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    for (const p of [
      join(appData, 'Antigravity', 'DevToolsActivePort'),
      join(appData, 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(appData, 'Antigravity IDE', 'DevToolsActivePort'),
    ]) pushFile(p);
  } else {
    const hints = discoverLinuxProcCdpHints('/proc');
    for (const ud of hints.userDataDirs) pushFile(join(ud, 'DevToolsActivePort'));
    directPorts = hints.directPorts;
    const xdg = env.XDG_CONFIG_HOME || join(home, '.config');
    for (const p of [
      join(xdg, 'Antigravity', 'DevToolsActivePort'),
      join(xdg, 'antigravity', 'DevToolsActivePort'),
      join(xdg, 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(xdg, 'Antigravity IDE', 'DevToolsActivePort'),
      join(home, '.config', 'Antigravity', 'DevToolsActivePort'),
      join(home, '.gemini', 'antigravity', 'DevToolsActivePort'),
    ]) pushFile(p);
    if (env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
      pushFile(join(env.ANTIGRAVITY_EXECUTABLE_DATA_DIR, 'DevToolsActivePort'));
    }
  }

  const existing = rawFiles
    .filter(p => {
      try { return existsSync(p); } catch { return false; }
    })
    .map(p => {
      let mtimeMs = 0;
      try { mtimeMs = Number(statSync(p)?.mtimeMs) || 0; } catch {}
      return { path: p, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map(x => x.path);

  return { files: existing, directPorts };
}

export function createComposerOriginResolver(productRoots = [], env = process.env, fetchJson = loopbackHttpJson) {
  let cachedOrigins = null;
  let verifiedAt = 0;

  return async function resolveOrigin() {
    const address = env.ANTIGRAVITY_LS_ADDRESS;
    const token = env.ANTIGRAVITY_CSRF_TOKEN;
    const match = /^(127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/.exec(address || '');
    if (!match || +match[2] > 65535 || !token) return null;

    if (cachedOrigins?.length && Date.now() - verifiedAt < 60_000) return cachedOrigins;

    for (const root of productRoots) {
      let hub;
      try {
        hub = JSON.parse(readFileSync(join(root, 'daemon', `hub_${match[2]}.json`), 'utf8'));
      } catch {
        continue;
      }
      if (hub?.httpPort !== +match[2]) continue;
      // Antigravity v2.40.0+ serves the main hub page over http://127.0.0.1:<httpPort>,
      // while v2.39.0 and earlier served it over https://127.0.0.1:<httpsPort>. Accept both.
      const origins = [new URL(`http://127.0.0.1:${hub.httpPort}`).origin];
      if (Number.isInteger(hub.httpsPort) && hub.httpsPort >= 1 && hub.httpsPort <= 65535) {
        origins.push(new URL(`https://127.0.0.1:${hub.httpsPort}`).origin);
      }
      try {
        const res = await fetchJson(`http://${match[1]}:${match[2]}/healthz`, { timeoutMs: 2000 });
        if (res.ok || res.status > 0) {
          cachedOrigins = origins;
          verifiedAt = Date.now();
          return origins;
        }
      } catch {
        cachedOrigins = origins;
        verifiedAt = Date.now();
        return origins;
      }
    }
    return null;
  };
}

export function isSameLoopbackOrigin(urlA, expectedOrigins) {
  const list = Array.isArray(expectedOrigins) ? expectedOrigins : (expectedOrigins ? [expectedOrigins] : []);
  if (!list.length) return false;
  try {
    const a = new URL(urlA);
    const loop = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
    if (!loop.has(a.hostname.toLowerCase())) return false;
    for (const urlB of list) {
      try {
        const b = new URL(urlB);
        if (a.protocol === b.protocol && a.port === b.port && loop.has(b.hostname.toLowerCase())) {
          return true;
        }
      } catch {}
    }
    return false;
  } catch {
    return false;
  }
}

// ---------------- In-Page Runtime Function (Serialized into Renderer via CDP) ----------------

export function pageInstallPromptEnhancerRuntime(bootConfig) {
  const { owner, bindingName, runtimeGlobal, stylesCatalog } = bootConfig;
  const prev = globalThis[runtimeGlobal];
  if (prev && prev.owner === owner && !prev.disposed) {
    return { status: 'already_installed', owner };
  }
  if (prev && typeof prev.dispose === 'function') {
    try { prev.dispose(); } catch {}
  }

  let disposed = false;
  let settings = bootConfig.initialSettings || {};
  const MSG = bootConfig.messages || {};
  const pageLocale = () => {
    const s = String(settings.locale || 'auto').toLowerCase();
    if (s === 'zh' || s === 'en') return s;
    return /^en\b/i.test(String(navigator.language || '')) ? 'en' : 'zh';
  };
  const tr = (source, vars) => {
    let out = pageLocale() === 'en' ? (MSG[source] || source) : source;
    if (vars) out = String(out).replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
    return out;
  };
  const ERR_TABLE = bootConfig.errorMessages || {};
  const trErr = (code, params, fallback) => {
    const table = pageLocale() === 'en' ? ERR_TABLE.en : ERR_TABLE.zh;
    const tpl = code && table ? table[code] : '';
    if (!tpl) return fallback || '';
    let out = String(tpl).replace(/\{(\w+)\}/g, (_, k) => (params && params[k] != null ? String(params[k]) : ''));
    if (params?.hintCode && table[params.hintCode]) out += ' ' + table[params.hintCode];
    return out;
  };
  const styleText = (obj, key) => (pageLocale() === 'en' && obj && obj[key + 'En'] ? obj[key + 'En'] : (obj ? obj[key] : ''));
  let workspaceInfo = bootConfig.initialWorkspace || { workspaceLabel: '自动感知', hasWorkspace: false };
  let hostEl = null;
  let menuEl = null;
  let toastHost = null;
  let toastTimer = null;

  let isEnhancing = false;
  let activeRequestId = '';
  let undoSnapshot = null; // { rawText, enhancedText, convId }
  let menuOpen = false;
  let lastRenderSig = '';
  let lastBeatAt = 0; // last time the sidecar polled us over CDP (see readContextSnapshot)
  const pendingCalls = new Map();

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  // Theme is cached and only recomputed when <html> attributes / OS scheme change (or on the slow revalidation
  // tick), so steady-state renders never call getComputedStyle (a forced style recalc on a streaming page).
  let darkCache = null;
  const computeDarkTheme = () => {
    const html = document.documentElement;
    if (html?.classList?.contains('dark') || html?.getAttribute?.('data-theme') === 'dark') return true;
    if (html?.classList?.contains('light') || html?.getAttribute?.('data-theme') === 'light') return false;
    try {
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/\d+/g);
      if (m && m.length >= 3) {
        const lum = (0.299 * +m[0] + 0.587 * +m[1] + 0.114 * +m[2]) / 255;
        return lum < 0.52;
      }
    } catch {}
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? true;
  };
  const isDarkTheme = () => (darkCache === null ? (darkCache = computeDarkTheme()) : darkCache);

  const invokeSidecar = payload => new Promise(resolvePromise => {
    const fn = globalThis[bindingName];
    if (typeof fn !== 'function') {
      resolvePromise({ ok: false, error: 'Sidecar 通道尚未就绪' });
      return;
    }
    const replyId = `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const timer = setTimeout(() => {
      pendingCalls.delete(replyId);
      resolvePromise({ ok: false, error: '增强服务响应超时' });
    }, 65_000);
    pendingCalls.set(replyId, data => {
      clearTimeout(timer);
      resolvePromise(data);
    });
    try {
      fn(JSON.stringify({ ...payload, replyId }));
    } catch (err) {
      clearTimeout(timer);
      pendingCalls.delete(replyId);
      resolvePromise({ ok: false, error: err?.message || '调用失败' });
    }
  });

  const showToast = (msg, isError = false) => {
    if (disposed || !msg) return;
    if (!toastHost || !toastHost.isConnected) {
      toastHost?.remove();
      toastHost = document.createElement('div');
      toastHost.id = 'agy-prompt-enhancer-toast';
      toastHost.style.cssText = 'position:fixed;bottom:92px;left:50%;transform:translateX(-50%);z-index:2147483645;pointer-events:none;';
      toastHost.attachShadow({ mode: 'open' });
      document.body.appendChild(toastHost);
    }
    const dark = isDarkTheme();
    toastHost.shadowRoot.innerHTML = `
      <style>
        .t {
          display:inline-flex; align-items:center; gap:7px;
          padding:7px 14px; border-radius:999px; font-size:12px; font-weight:500;
          font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
          background:${isError ? (dark ? 'rgba(127,29,29,0.94)' : 'rgba(254,226,226,0.96)') : (dark ? 'rgba(20,25,42,0.92)' : 'rgba(255,255,255,0.95)')};
          color:${isError ? (dark ? '#fecaca' : '#991b1b') : (dark ? '#f1f5f9' : '#1e293b')};
          border:1px solid ${isError ? 'rgba(239,68,68,0.45)' : (dark ? 'rgba(139,92,246,0.42)' : 'rgba(99,102,241,0.28)')};
          box-shadow:0 10px 28px rgba(0,0,0,${dark ? '0.42' : '0.12'});
          backdrop-filter:blur(12px);
          animation:fadeIn .16s ease-out;
          max-width:78vw; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
        }
        @keyframes fadeIn { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
      </style>
      <div class="t"><span>${isError ? '⚠️' : '✨'}</span><span>${esc(msg)}</span></div>
    `;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastHost) toastHost.shadowRoot.innerHTML = '';
    }, 3400);
  };

  const readConversationId = () => {
    const mPath = location.pathname.match(/\/c\/([0-9a-f-]{36}|[0-9a-zA-Z_-]{8,80})/i);
    if (mPath?.[1]) return mPath[1];
    const mHash = location.hash.match(/\/c\/([0-9a-f-]{36}|[0-9a-zA-Z_-]{8,80})/i);
    if (mHash?.[1]) return mHash[1];
    const activeRow = document.querySelector(
      '[data-testid="conversation-row-sidebar"][data-active="true"] a[href*="/c/"], [data-testid="conversation-row-sidebar"][aria-current="page"] a[href*="/c/"]',
    );
    const href = activeRow?.getAttribute('href') || '';
    const mRow = href.match(/\/c\/([0-9a-f-]{36}|[0-9a-zA-Z_-]{8,80})/i);
    return mRow?.[1] || '';
  };

  const readWorkspaceHint = () => {
    const raw = String(document.title || '').replace(/\s*[-–—]\s*Antigravity(?:\s+2\.0|\s+IDE)?\s*$/i, '').trim();
    if (!raw || /^Antigravity$/i.test(raw)) return '';
    const sepIdx = raw.lastIndexOf(' - ');
    if (sepIdx > 0) {
      const right = raw.slice(sepIdx + 3).trim();
      if (!/^Outside of Project$/i.test(right)) return right;
    }
    return '';
  };

  /** 当前选中的项目 ID：新版客户端把它放在 URL 上（?project=<uuid>），比窗口标题可靠。 */
  const readProjectId = () => {
    try {
      const q = new URLSearchParams(location.search);
      const pid = String(q.get('project') || q.get('projectId') || '').trim();
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pid) ? pid : '';
    } catch {
      return '';
    }
  };

  const INPUT_BOX_SEL = '[data-testid="agent-input-box"]';
  const NON_MAIN_SEL = '[data-side-panel-composer], [data-testid="side-question-tab-content"], [data-testid="subagent-tab-composer"], [data-testid="voice-dock-composer"]';
  let cachedIb = null;
  const isUsableComposer = ib => Boolean(ib && ib.isConnected !== false && !ib.closest(NON_MAIN_SEL));
  // Full scan: querySelectorAll + one getBoundingClientRect (forced layout) per candidate. Only runs on a cache
  // miss, on focus moving to another composer, or on the slow revalidation tick.
  const scanMainComposerBox = () => {
    for (const ib of document.querySelectorAll(INPUT_BOX_SEL)) {
      if (ib.closest(NON_MAIN_SEL)) continue;
      const r = ib.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return ib;
    }
    return null;
  };
  const findMainComposerBox = (revalidate = false) => {
    if (!revalidate && isUsableComposer(cachedIb)) return cachedIb;
    cachedIb = scanMainComposerBox();
    return cachedIb;
  };

  const findEditorEl = ib => {
    if (!ib) return null;
    return ib.querySelector('[contenteditable="true"]') || ib.querySelector('textarea');
  };

  // 附件、@引用、图片在编辑器里都是"非文本节点"（Lexical decorator / chip）。
  // 整段替换会把它们删掉、只剩文件名文本，因此这里统一识别：读取时剔除，写入时保留。
  const DECORATOR_CANDIDATE = [
    '[data-lexical-decorator="true"]',
    '[contenteditable="false"]',
    'img',
    'video',
    'audio',
    '[data-testid*="attachment" i]',
    '[data-testid*="file-chip" i]',
    '[data-testid*="mention" i]',
    '[class*="attachment" i]',
    '[class*="file-chip" i]',
  ].join(',');

  const looksLikeChip = n => {
    if (n.matches('[data-lexical-decorator="true"], img, video, audio')) return true;
    if (n.matches('[data-testid*="attachment" i], [data-testid*="file-chip" i], [data-testid*="mention" i], [class*="attachment" i], [class*="file-chip" i]')) return true;
    if (n.getAttribute('contenteditable') === 'false') {
      // 兜底：不可编辑、无块级子节点、文本短小的叶子才当作附件/引用芯片
      if (n.querySelector('p, div, li, pre')) return false;
      return String(n.textContent || '').trim().length <= 200;
    }
    return false;
  };

  const collectDecorators = root => {
    if (!root || root.tagName === 'TEXTAREA' || root.tagName === 'INPUT') return [];
    let all = [];
    try {
      all = Array.from(root.querySelectorAll(DECORATOR_CANDIDATE)).filter(looksLikeChip);
    } catch {
      return [];
    }
    if (all.length <= 1) return all;
    // O(D * depth) deduplication: skip nested child elements inside an outer decorator chip
    const chipSet = new Set(all);
    return all.filter(n => {
      let p = n.parentElement;
      while (p && p !== root) {
        if (chipSet.has(p)) return false;
        p = p.parentElement;
      }
      return true;
    });
  };

  const BLOCK_TAGS = new Set(['P', 'LI', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DIV']);

  const hasEditorDraftText = editor => {
    if (!editor) return false;
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      return String(editor.value || '').trim().length > 0;
    }
    const stack = [editor];
    while (stack.length) {
      const node = stack.pop();
      if (!node) continue;
      if (node.nodeType === 3) {
        if (String(node.textContent || '').replace(/[\u200B\s]+/g, '').length > 0) return true;
        continue;
      }
      if (node !== editor && node.nodeType === 1 && node.matches?.(DECORATOR_CANDIDATE) && looksLikeChip(node)) continue;
      const children = node.childNodes;
      if (children?.length) {
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      }
    }
    return false;
  };

  // Zero-clone pure DOM walk: extracts non-decorator text without cloneNode(true) or temporary elements
  const fragmentTextWithoutDecorators = root => {
    if (!root) return '';
    const parts = [];
    const walk = node => {
      for (const child of (node.childNodes || [])) {
        if (child.nodeType === 3) {
          parts.push(String(child.textContent || ''));
        } else if (child.nodeType === 1) {
          if (child.matches?.(DECORATOR_CANDIDATE) && looksLikeChip(child)) continue;
          if (child.tagName === 'BR') {
            parts.push('\n');
          } else {
            walk(child);
            if (BLOCK_TAGS.has(child.tagName)) parts.push('\n');
          }
        }
      }
    };
    walk(root);
    return parts.join('')
      .replace(/\u200B/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  const editorTextWithoutDecorators = editor => fragmentTextWithoutDecorators(editor);

  const rangeTextWithoutDecorators = (editor, setupRange) => {
    try {
      const r = document.createRange();
      setupRange(r);
      const wrap = document.createElement('div');
      wrap.appendChild(r.cloneContents());
      return fragmentTextWithoutDecorators(wrap);
    } catch {
      return '';
    }
  };

  const textBeforeNode = (editor, anchor) => rangeTextWithoutDecorators(editor, r => {
    r.setStart(editor, 0);
    r.setEndBefore(anchor);
  });

  const textAfterNode = (editor, anchor) => rangeTextWithoutDecorators(editor, r => {
    r.setStartAfter(anchor);
    r.setEnd(editor, editor.childNodes.length);
  });

  // 第二道保险：即使某个附件节点没被上面的选择器识别，只要编辑器里出现"不是纯文本结构"的元素，
  // 就拒绝整段替换（宁可复制到剪贴板，也不销毁用户的东西）。
  const TEXTUAL_TAGS = new Set([
    'P', 'DIV', 'SPAN', 'BR', 'STRONG', 'EM', 'B', 'I', 'U', 'S', 'DEL', 'INS', 'MARK', 'SMALL',
    'SUB', 'SUP', 'CODE', 'PRE', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'A', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'HR', 'LABEL',
  ]);

  const findUnknownStructure = editor => {
    if (!editor || editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') return [];
    const decorators = collectDecorators(editor);
    const hits = [];
    for (const el of Array.from(editor.querySelectorAll('*'))) {
      if (TEXTUAL_TAGS.has(el.tagName)) continue;
      if (el.namespaceURI === 'http://www.w3.org/2000/svg') continue;
      if (decorators.some(d => d === el || d.contains(el))) continue;
      if (el.closest('pre, code')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 12) continue; // 视觉上不占位的装饰元素忽略
      hits.push(el);
    }
    return hits.filter(n => !hits.some(o => o !== n && o.contains(n)));
  };

  /** 附件芯片上可读的文件名，供模型知道"用户附了什么"，但不把文件名当正文改写。 */
  const readAttachmentNames = editor => {
    if (!editor) return [];
    const names = [];
    for (const n of collectDecorators(editor)) {
      const raw =
        n.getAttribute('data-filename') ||
        n.getAttribute('data-file-name') ||
        n.getAttribute('aria-label') ||
        n.getAttribute('title') ||
        n.textContent ||
        '';
      const name = String(raw)
        .replace(/^[^\w\u4e00-\u9fa5]+/u, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      if (name && !names.includes(name)) names.push(name);
    }
    return names.slice(0, 10);
  };

  const readEditorText = ib => {
    const editor = findEditorEl(ib);
    if (!editor) return '';
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      return String(editor.value || '').trim();
    }
    // 带附件时"剔除附件再取文本"，避免文件名被当成正文送去改写；无附件时保持原 innerText 行为
    if (collectDecorators(editor).length) return editorTextWithoutDecorators(editor);
    const raw = String(editor.innerText ?? editor.textContent ?? '')
      .replace(/\u200B/g, '')
      .replace(/\r\n/g, '\n');
    return raw.trim();
  };

  const planDecoratorReplacement = ({ decoratorCount = 0, unknownCount = 0, hasBeforeText = false, hasAfterText = false }) => {
    if (unknownCount > 0) return { ok: false, mode: 'none', issue: 'unknown_structure' };
    if (decoratorCount <= 0) return { ok: true, mode: 'all', issue: '' };
    if (!hasBeforeText) return { ok: true, mode: 'after_tail', issue: '' };
    if (!hasAfterText) return { ok: true, mode: 'before_first', issue: '' };
    return { ok: false, mode: 'none', issue: 'interleaved' };
  };

  let writeQueue = Promise.resolve();
  const replaceEditorText = (ib, newText) => {
    const run = async () => {
      const editor = findEditorEl(ib);
      if (!editor) return { ok: false, issue: 'no_editor' };
      const target = String(newText ?? '');

      if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
        const proto = editor.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        editor.focus();
        if (setter) setter.call(editor, target);
        else editor.value = target;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        editor.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true };
      }

      editor.focus();
      const beforeText = readEditorText(ib);
      const decorators = collectDecorators(editor);
      const beforeDecoratorCount = decorators.length;
      const firstAnchor = decorators.length ? decorators[0] : null;
      const tailAnchor = decorators.length ? decorators[decorators.length - 1] : null;
      const unknown = findUnknownStructure(editor);

      const plan = planDecoratorReplacement({
        decoratorCount: beforeDecoratorCount,
        unknownCount: unknown.length,
        hasBeforeText: tailAnchor ? Boolean(textBeforeNode(editor, tailAnchor)) : false,
        hasAfterText: firstAnchor ? Boolean(textAfterNode(editor, firstAnchor)) : false,
      });
      if (!plan.ok) {
        return { ok: false, issue: plan.issue, unknownCount: unknown.length, beforeText };
      }
      const replaceMode = plan.mode;

      const applySelection = () => {
        try {
          const sel = window.getSelection();
          const range = document.createRange();
          if (replaceMode === 'after_tail' && tailAnchor) {
            range.setStartAfter(tailAnchor);
            range.setEnd(editor, editor.childNodes.length);
          } else if (replaceMode === 'before_first' && firstAnchor) {
            range.setStart(editor, 0);
            range.setEndBefore(firstAnchor);
          } else {
            range.selectNodeContents(editor);
          }
          sel?.removeAllRanges();
          sel?.addRange(range);
          if (replaceMode === 'all') document.execCommand('selectAll', false, null);
        } catch {}
      };

      applySelection();
      await new Promise(r => setTimeout(r, 25));

      let applied = false;
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', target);
        const pasteEv = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
        const notCancelled = editor.dispatchEvent(pasteEv);
        await new Promise(r => setTimeout(r, 35));
        const afterPaste = readEditorText(ib);
        if (!notCancelled && afterPaste && afterPaste.slice(0, 24) === target.trim().slice(0, 24)) {
          applied = true;
        }
      } catch {}

      if (!applied) {
        try {
          applySelection();
          if (target === '') document.execCommand('delete', false, null);
          else document.execCommand('insertText', false, target);
          applied = true;
        } catch {}
      }

      if ((firstAnchor && !editor.contains(firstAnchor)) || (tailAnchor && !editor.contains(tailAnchor)) || collectDecorators(editor).length < beforeDecoratorCount) {
        return { ok: false, issue: 'structural_damage', beforeText };
      }

      if (target === '' && readEditorText(ib) !== '') {
        return { ok: false, issue: 'empty_clear_failed', beforeText };
      }

      try {
        const sel = window.getSelection();
        if (sel) {
          sel.selectAllChildren(editor);
          sel.collapseToEnd();
        }
      } catch {}

      return { ok: applied, issue: applied ? '' : 'write_failed', beforeText };
    };
    const next = writeQueue.then(run, run);
    writeQueue = next.catch(() => {});
    return next;
  };

  const findMountAnchor = ib => {
    if (!ib) return null;
    // Prefer placing right before the send/cancel button in the bottom-right action bar (WorkBuddy style)
    const sendBtn = ib.querySelector('button[data-testid="send-button"], button[data-testid="input-cancel-button"]');
    if (sendBtn?.parentElement) {
      const parent = sendBtn.parentElement;
      const cs = getComputedStyle(parent);
      if (cs.display.includes('flex') || parent.classList.contains('flex')) {
        return { container: parent, before: sendBtn };
      }
      if (parent.parentElement && getComputedStyle(parent.parentElement).display.includes('flex')) {
        return { container: parent.parentElement, before: parent };
      }
    }
    const footerRight = ib.querySelector('.agy-composer-footer > div:last-child');
    if (footerRight) return { container: footerRight, before: footerRight.firstChild };
    const footerLeft = ib.querySelector('.agy-composer-footer > div:first-child');
    if (footerLeft) return { container: footerLeft, before: null };
    return null;
  };

  const closeMenu = () => {
    menuOpen = false;
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
    }
    lastRenderSig = '';
  };

  // Selection-scoped enhancement: if the user highlighted part of the draft, only that fragment is rewritten and
  // spliced back in place. No floating menu / selectionchange listener — the existing button and Alt+E simply
  // become selection-aware, so the feature costs nothing while idle.
  const captureDraftSelection = editor => {
    try {
      if (!editor || editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') return null;
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
      const range = sel.getRangeAt(0);
      if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;
      const wrap = document.createElement('div');
      wrap.appendChild(range.cloneContents());
      // Never splice across attachment chips: execCommand('insertText') would delete them.
      for (const n of Array.from(wrap.querySelectorAll(DECORATOR_CANDIDATE))) {
        if (looksLikeChip(n)) return null;
      }
      const text = String(sel.toString() || '').replace(/\u200B/g, '').trim();
      if (text.length < 2) return null;
      return { range: range.cloneRange(), text };
    } catch {
      return null;
    }
  };

  const spliceSelection = async (ib, scoped, newText) => {
    const editor = findEditorEl(ib);
    if (!editor) return { ok: false, issue: 'no_editor' };
    try {
      editor.focus();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(scoped.range);
      document.execCommand('insertText', false, newText);
      await new Promise(r => setTimeout(r, 20));
      const probe = String(newText).trim().slice(0, 16);
      return { ok: !probe || readEditorText(ib).includes(probe), issue: '' };
    } catch {
      return { ok: false, issue: 'write_failed' };
    }
  };

  const triggerEnhance = async (styleOverride = '') => {
    const ib = findMainComposerBox();
    if (!ib) {
      showToast(tr('未找到当前对话输入框'), true);
      return;
    }

    if (isEnhancing) {
      if (activeRequestId) {
        void invokeSidecar({ action: 'cancelEnhance', requestId: activeRequestId });
      }
      isEnhancing = false;
      activeRequestId = '';
      lastRenderSig = '';
      syncButton(true);
      showToast(tr('已取消指令增强'));
      return;
    }

    const rawDraft = readEditorText(ib);
    const editorNow = findEditorEl(ib);
    const attachments = readAttachmentNames(editorNow);
    const attachmentCount = attachments.length;
    if (!rawDraft) {
      showToast(
        attachmentCount
          ? tr('已附加 {n} 个文件，但还没有写具体需求', { n: attachmentCount })
          : tr('请先在输入框写下简短想法，再点击 ✨ 一键增强'),
        true,
      );
      findEditorEl(ib)?.focus();
      return;
    }

    const scoped = captureDraftSelection(editorNow);
    const partial = Boolean(scoped && scoped.text !== rawDraft.trim());

    closeMenu();
    isEnhancing = true;
    const reqId = `enh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    activeRequestId = reqId;
    lastRenderSig = '';
    syncButton(true);

    const convId = readConversationId();
    const workspaceHint = readWorkspaceHint();
    const projectId = readProjectId();
    const sourcePrompt = partial
      ? scoped.text
      : (undoSnapshot?.rawText && rawDraft === String(undoSnapshot.enhancedText || '').trim())
        ? undoSnapshot.rawText
        : rawDraft;

    const res = await invokeSidecar({
      action: 'enhance',
      requestId: reqId,
      rawPrompt: sourcePrompt,
      attachments,
      convId,
      workspaceHint,
      projectId,
      styleOverride,
      scope: partial ? 'selection' : 'draft',
    });

    if (disposed || activeRequestId !== reqId) return;
    isEnhancing = false;
    activeRequestId = '';

    if (!res || !res.ok) {
      lastRenderSig = '';
      syncButton(true);
      if (!res?.aborted) {
        showToast(res?.errorCode ? trErr(res.errorCode, res.errorParams, res.error) : (res?.error || tr('指令增强失败')), true);
      }
      return;
    }

    if (res.context) {
      workspaceInfo = res.context;
    }

    const latestIb = findMainComposerBox() || ib;
    const wr = partial
      ? await spliceSelection(latestIb, scoped, res.enhancedPrompt)
      : await replaceEditorText(latestIb, res.enhancedPrompt);
    if (wr.ok) {
      undoSnapshot = {
        rawText: partial ? rawDraft : sourcePrompt,
        enhancedText: partial ? readEditorText(latestIb) : res.enhancedPrompt,
        convId,
      };
      const fileCount = res.context?.matchedFiles?.length || 0;
      const wsBadge = res.context?.hasWorkspace
        ? tr('已结合「{ws}」', { ws: res.context.workspaceLabel }) + (fileCount ? tr(' ({n} 个关联文件)', { n: fileCount }) : '')
        : tr('已完成结构化增强');
      const notice = res.fallbackCode ? trErr(res.fallbackCode, res.fallbackParams, res.fallbackNotice) : res.fallbackNotice;
      const parts = [notice || wsBadge];
      if (partial) parts.unshift(tr('已增强选中片段'));
      if (String(res.context?.workspaceSource || '').startsWith('recent')) {
        parts.push(tr('工作区由最近会话推测'));
      }
      if (attachmentCount) parts.push(tr('已保留 {n} 个附件', { n: attachmentCount }));
      parts.push(notice ? tr('可直接发送') : tr('可直接发送或点 ↩ 还原'));
      showToast(parts.join(' · '));
    } else {
      // 写入被拦下时保留原文，让 ↩ 仍然可用
      if (wr.beforeText) {
        undoSnapshot = { rawText: wr.beforeText, enhancedText: res.enhancedPrompt, convId };
      }
      try { await navigator.clipboard?.writeText(res.enhancedPrompt); } catch {}
      const message = wr.issue === 'unknown_structure'
        ? tr('检测到 {n} 个未识别的输入框元素（可能是附件），已复制增强结果，未改动输入框', { n: wr.unknownCount || 1 })
        : wr.issue === 'structural_damage'
          ? tr('写入可能影响附件，已复制增强结果，可按 ↩ 恢复原始草稿')
          : wr.issue === 'interleaved'
            ? tr('正文与 {n} 个附件交错，已复制增强结果（附件未被改动，请手动替换文字）', { n: attachmentCount || 1 })
            : tr('写入输入框失败，增强后指令已复制到剪贴板');
      showToast(message, true);
    }

    lastRenderSig = '';
    syncButton(true);
  };

  const handleUndo = async () => {
    if (!undoSnapshot) return;
    const ib = findMainComposerBox();
    if (!ib) return;
    const prevRaw = undoSnapshot.rawText;
    undoSnapshot = null;
    await replaceEditorText(ib, prevRaw);
    lastRenderSig = '';
    syncButton(true);
    showToast(tr('↩ 已恢复增强前的原始草稿'));
  };

  const renderMenu = () => {
    if (!menuOpen || !hostEl) {
      menuEl?.remove();
      menuEl = null;
      return;
    }
    if (!menuEl || !menuEl.isConnected) {
      menuEl?.remove();
      menuEl = document.createElement('div');
      menuEl.id = 'agy-prompt-enhancer-menu';
      menuEl.attachShadow({ mode: 'open' });
      document.body.appendChild(menuEl);
    }
    const dark = isDarkTheme();
    const rect = hostEl.getBoundingClientRect();
    const curStyle = settings.style || 'balanced';
    const wsActive = settings.includeWorkspaceContext !== false;
    const wsLabel = workspaceInfo?.workspaceLabel || readWorkspaceHint() || '自动识别当前项目';

    const bottomPx = Math.max(12, window.innerHeight - rect.top + 8);
    const rightPx = Math.max(12, window.innerWidth - rect.right);

    const styleRows = (stylesCatalog || []).map(s => `
      <button type="button" class="item ${s.id === curStyle ? 'active' : ''}" data-style="${esc(s.id)}">
        <div class="row-top">
          <span class="name">${esc(styleText(s, 'label'))}</span>
          ${s.id === curStyle ? '<span class="check">✓</span>' : `<span class="run-now" data-run-style="${esc(s.id)}">${tr('立即增强')}</span>`}
        </div>
        <div class="desc">${esc(styleText(s, 'desc'))}</div>
      </button>
    `).join('');

    menuEl.shadowRoot.innerHTML = `
      <style>
        .pop {
          position:fixed; bottom:${bottomPx}px; right:${rightPx}px; width:292px; max-height:min(78vh, 540px); overflow-y:auto; z-index:2147483644;
          border-radius:14px; padding:10px;
          font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
          background:${dark ? 'rgba(18,23,38,0.95)' : 'rgba(255,255,255,0.97)'};
          color:${dark ? '#e2e8f0' : '#1e293b'};
          border:1px solid ${dark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.12)'};
          box-shadow:0 16px 42px rgba(0,0,0,${dark ? '0.5' : '0.16'});
          backdrop-filter:blur(16px);
        }
        .hdr {
          display:flex; align-items:center; justify-content:space-between;
          padding:4px 6px 8px; border-bottom:1px solid ${dark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)'};
          margin-bottom:6px; font-size:11.5px;
        }
        .ws {
          display:inline-flex; align-items:center; gap:5px; font-weight:600;
          color:${dark ? '#a5b4fc' : '#4f46e5'}; max-width:205px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
        }
        .kbd {
          font-size:10.5px; padding:1px 6px; border-radius:5px;
          background:${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)'};
          color:${dark ? '#94a3b8' : '#64748b'};
        }
        .item {
          display:block; width:100%; text-align:left; border:none; cursor:pointer;
          padding:7px 8px; border-radius:9px; margin-bottom:3px;
          background:transparent; color:inherit; transition:background .12s ease;
        }
        .item:hover { background:${dark ? 'rgba(255,255,255,0.07)' : 'rgba(99,102,241,0.07)'}; }
        .item.active {
          background:${dark ? 'rgba(99,102,241,0.18)' : 'rgba(99,102,241,0.10)'};
          outline:1px solid ${dark ? 'rgba(129,140,248,0.35)' : 'rgba(99,102,241,0.28)'};
        }
        .row-top { display:flex; align-items:center; justify-content:space-between; font-size:12px; font-weight:600; }
        .check { color:${dark ? '#818cf8' : '#4f46e5'}; font-weight:700; }
        .run-now {
          font-size:10.5px; font-weight:500; padding:1px 6px; border-radius:999px;
          background:${dark ? 'rgba(139,92,246,0.22)' : 'rgba(99,102,241,0.12)'};
          color:${dark ? '#c4b5fd' : '#4f46e5'}; opacity:0; transition:opacity .12s;
        }
        .item:hover .run-now { opacity:1; }
        .desc { font-size:10.8px; line-height:1.38; margin-top:2px; color:${dark ? '#94a3b8' : '#64748b'}; }
        .ftr {
          margin-top:6px; padding-top:7px; border-top:1px solid ${dark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)'};
          display:flex; align-items:center; justify-content:space-between; font-size:11.5px;
        }
        .toggle {
          display:inline-flex; align-items:center; gap:6px; cursor:pointer; user-select:none;
          color:${dark ? '#cbd5e1' : '#334155'}; font-weight:500;
        }
        .toggle input { accent-color:#6366f1; cursor:pointer; margin:0; }
      </style>
      <div class="pop">
        <div class="hdr">
          <span class="ws" title="${tr('自动结合当前工作区结构与关联文件')}">📂 ${esc(wsLabel)}</span>
          <span class="kbd">Alt+E</span>
        </div>
        <div>${styleRows}</div>
        <div class="ftr">
          <label class="toggle">
            <input type="checkbox" id="ws-chk" ${wsActive ? 'checked' : ''}/>
            <span>${tr('自动结合当前工作区上下文')}</span>
          </label>
        </div>
      </div>
    `;

    for (const btn of menuEl.shadowRoot.querySelectorAll('.item')) {
      // Preserve editor focus and text selection so "Enhance now" keeps selection-scoped fragments intact.
      btn.onmousedown = ev => ev.preventDefault();
      btn.onclick = ev => {
        ev.stopPropagation();
        const runStyle = ev.target?.getAttribute?.('data-run-style');
        const chosen = btn.getAttribute('data-style');
        if (runStyle) {
          void triggerEnhance(runStyle);
          return;
        }
        if (chosen) {
          settings = { ...settings, style: chosen };
          void invokeSidecar({ action: 'updateSettings', patch: { style: chosen } });
          closeMenu();
          syncButton(true);
          showToast(tr('已切换增强风格：{style}', { style: styleText(stylesCatalog.find(x => x.id === chosen), 'label') || chosen }));
        }
      };
    }

    const chk = menuEl.shadowRoot.getElementById('ws-chk');
    if (chk) {
      chk.onchange = ev => {
        const val = Boolean(ev.target.checked);
        settings = { ...settings, includeWorkspaceContext: val };
        void invokeSidecar({ action: 'updateSettings', patch: { includeWorkspaceContext: val } });
        renderMenu();
      };
    }
  };

  // ---------------- Event-driven scheduling (replaces the old 650 ms DOM poll) ----------------
  const HAS_MO = typeof MutationObserver === 'function';
  const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : cb => setTimeout(cb, 16);
  let revalidateNext = false;
  let syncQueued = false;
  let syncForce = false;
  let themeObserver = null;
  let mountObserver = null;
  let seekObserver = null;
  let lastSeekAt = 0;

  const scheduleSync = (force = false) => {
    syncForce = syncForce || force;
    if (syncQueued || disposed) return;
    syncQueued = true;
    nextFrame(() => {
      syncQueued = false;
      const f = syncForce;
      syncForce = false;
      if (!disposed) syncButton(f);
    });
  };

  const invalidateTheme = () => {
    darkCache = null;
    lastRenderSig = '';
    scheduleSync(true);
  };

  // Re-mount within the same frame when React re-renders the footer and drops our host (non-subtree observer).
  const watchMount = container => {
    if (!HAS_MO || !container) return;
    mountObserver?.disconnect();
    mountObserver = new MutationObserver(() => {
      if (hostEl && !hostEl.isConnected) scheduleSync(true);
    });
    mountObserver.observe(container, { childList: true });
    if (container.parentElement) mountObserver.observe(container.parentElement, { childList: true });
  };

  // "Seek mode": only alive while no composer is mounted (fresh reload, settings page). Mutation batches are
  // throttled to one cheap querySelector (no layout) per 120 ms; it disconnects as soon as the button mounts.
  const startSeek = () => {
    if (!HAS_MO || seekObserver || disposed) return;
    seekObserver = new MutationObserver(() => {
      const now = Date.now();
      if (now - lastSeekAt < 120) return;
      lastSeekAt = now;
      if (document.querySelector(INPUT_BOX_SEL)) {
        revalidateNext = true;
        scheduleSync(true);
      }
    });
    seekObserver.observe(document, { childList: true, subtree: true });
  };
  const stopSeek = () => {
    seekObserver?.disconnect();
    seekObserver = null;
  };

  const syncButton = (force = false) => {
    if (disposed || settings.enabled === false) {
      closeMenu();
      hostEl?.remove();
      hostEl = null;
      return;
    }

    // The sidecar pings us through readContextSnapshot() on every CDP tick.
    // A binding left over from a dead CDP session stays callable but never answers, so
    // use heartbeat staleness to drop the button instead of leaving an orphaned control
    // that only pops an error toast on click.
    const heartbeatFresh = lastBeatAt > 0 && Date.now() - lastBeatAt < 12_000;
    if (typeof globalThis[bindingName] !== 'function' || !heartbeatFresh) {
      closeMenu();
      hostEl?.remove();
      hostEl = null;
      return;
    }

    const ib = findMainComposerBox(revalidateNext);
    revalidateNext = false;
    if (!ib) {
      hostEl?.remove();
      hostEl = null;
      startSeek();
      return;
    }
    stopSeek();

    // Fast path on steady-state ticks: avoid findMountAnchor/getComputedStyle when already mounted inside active composer
    const alreadyMounted = Boolean(hostEl && hostEl.isConnected && ib.contains(hostEl));
    if (!alreadyMounted) {
      const anchor = findMountAnchor(ib);
      if (!anchor) {
        hostEl?.remove();
        hostEl = null;
        return;
      }
      hostEl?.remove();
      hostEl = document.createElement('div');
      hostEl.id = 'agy-prompt-enhancer-host';
      hostEl.style.cssText = 'display:inline-flex;align-items:center;margin-right:6px;position:relative;vertical-align:middle;';
      hostEl.attachShadow({ mode: 'open' });
      if (anchor.before && anchor.before.parentElement === anchor.container) {
        anchor.container.insertBefore(hostEl, anchor.before);
      } else {
        anchor.container.appendChild(hostEl);
      }
      watchMount(anchor.container);
      force = true;
    }

    const editor = findEditorEl(ib);
    const hasDraft = hasEditorDraftText(editor);

    // Clear undo snapshot once user empties input or changes conversation
    if (undoSnapshot) {
      const curCid = readConversationId();
      if (!hasDraft || (undoSnapshot.convId && curCid && undoSnapshot.convId !== curCid)) {
        undoSnapshot = null;
      }
    }

    const dark = isDarkTheme();
    const iconOnly = settings.buttonLabelMode === 'icon_only';
    const curStyleObj = (stylesCatalog || []).find(s => s.id === settings.style) || { shortLabel: '均衡', label: '✨ 标准均衡' };
    const showUndo = Boolean(undoSnapshot && !isEnhancing);

    const sig = `${dark}:${hasDraft ? 1 : 0}:${isEnhancing ? 1 : 0}:${showUndo ? 1 : 0}:${iconOnly ? 1 : 0}:${settings.style}:${menuOpen ? 1 : 0}`;
    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    const titleText = isEnhancing
      ? tr('正在结合当前工作区增强指令…（点击取消）')
      : tr('WorkBuddy 同款提示词增强（当前风格：{style} · 快捷键 Alt+E）', { style: styleText(curStyleObj, 'label') }) + String.fromCharCode(10) + tr('自动结合当前工作区目录树、关联文件路径与对话上下文原地润色');

    hostEl.shadowRoot.innerHTML = `
      <style>
        .bar {
          display:inline-flex; align-items:center; gap:5px;
          font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
        }
        .undo-btn {
          display:inline-flex; align-items:center; gap:3px; height:26px; padding:0 8px;
          border-radius:999px; font-size:11.5px; font-weight:500; cursor:pointer;
          border:1px solid ${dark ? 'rgba(251,191,36,0.38)' : 'rgba(217,119,6,0.32)'};
          background:${dark ? 'rgba(120,53,15,0.28)' : 'rgba(254,243,199,0.85)'};
          color:${dark ? '#fde68a' : '#b45309'};
          transition:all .14s ease; white-space:nowrap;
        }
        .undo-btn:hover {
          background:${dark ? 'rgba(146,64,14,0.45)' : 'rgba(253,230,138,0.95)'};
          transform:translateY(-0.5px);
        }
        .grp {
          display:inline-flex; align-items:center; height:27px; border-radius:999px;
          border:1px solid ${isEnhancing
            ? 'rgba(139,92,246,0.68)'
            : hasDraft
              ? (dark ? 'rgba(139,92,246,0.48)' : 'rgba(99,102,241,0.38)')
              : (dark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.13)')};
          background:${isEnhancing
            ? (dark ? 'linear-gradient(135deg, rgba(99,102,241,0.32), rgba(168,85,247,0.32))' : 'linear-gradient(135deg, rgba(99,102,241,0.16), rgba(168,85,247,0.16))')
            : hasDraft
              ? (dark ? 'linear-gradient(135deg, rgba(79,70,229,0.24), rgba(139,92,246,0.20))' : 'linear-gradient(135deg, rgba(238,242,255,0.95), rgba(245,243,255,0.95))')
              : (dark ? 'rgba(30,41,59,0.52)' : 'rgba(248,250,252,0.86)')};
          box-shadow:${hasDraft && !isEnhancing ? (dark ? '0 0 12px rgba(139,92,246,0.18)' : '0 2px 8px rgba(99,102,241,0.12)') : 'none'};
          opacity:${hasDraft || isEnhancing ? '1' : '0.74'};
          transition:all .16s ease; overflow:hidden;
        }
        .grp:hover {
          opacity:1;
          border-color:${dark ? 'rgba(167,139,250,0.68)' : 'rgba(99,102,241,0.58)'};
          transform:translateY(-0.5px);
        }
        .main-btn {
          display:inline-flex; align-items:center; gap:4.5px; height:100%;
          padding:0 ${iconOnly ? '8px' : '9px'} 0 ${iconOnly ? '8px' : '10px'};
          border:none; background:transparent; cursor:pointer;
          color:${hasDraft || isEnhancing ? (dark ? '#e0e7ff' : '#4338ca') : (dark ? '#cbd5e1' : '#475569')};
          font-size:11.8px; font-weight:600; white-space:nowrap;
        }
        .spark {
          display:inline-block; font-size:12.5px; line-height:1;
          ${isEnhancing ? 'animation:spinPulse 1.1s linear infinite;' : ''}
        }
        .caret-btn {
          display:inline-flex; align-items:center; justify-content:center;
          width:20px; height:100%; border:none;
          border-left:1px solid ${dark ? 'rgba(148,163,184,0.18)' : 'rgba(99,102,241,0.16)'};
          background:transparent; cursor:pointer;
          color:${dark ? '#94a3b8' : '#6366f1'}; font-size:9.5px;
          transition:background .12s;
        }
        .caret-btn:hover {
          background:${dark ? 'rgba(255,255,255,0.08)' : 'rgba(99,102,241,0.10)'};
        }
        @keyframes spinPulse {
          0% { transform:rotate(0deg) scale(1); }
          50% { transform:rotate(180deg) scale(1.16); }
          100% { transform:rotate(360deg) scale(1); }
        }
      </style>
      <div class="bar">
        ${showUndo ? `<button type="button" class="undo-btn" title="${tr('恢复增强前的原始输入草稿')}">↩ ${tr('还原')}</button>` : ''}
        <div class="grp">
          <button type="button" class="main-btn" title="${esc(titleText)}">
            <span class="spark">${isEnhancing ? '✦' : '✨'}</span>
            ${!iconOnly ? `<span>${isEnhancing ? tr('增强中…') : tr('增强')}</span>` : ''}
          </button>
          ${!isEnhancing ? `<button type="button" class="caret-btn" title="${tr('切换增强风格与工作区感知开关 ({style})', { style: esc(styleText(curStyleObj, 'shortLabel')) })}">▾</button>` : ''}
        </div>
      </div>
    `;

    const mainBtn = hostEl.shadowRoot.querySelector('.main-btn');
    if (mainBtn) {
      // Keep editor focus + text selection alive so a highlighted fragment can be enhanced in place.
      mainBtn.onmousedown = ev => ev.preventDefault();
      mainBtn.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        void triggerEnhance();
      };
    }

    const caretBtn = hostEl.shadowRoot.querySelector('.caret-btn');
    if (caretBtn) {
      caretBtn.onmousedown = ev => ev.preventDefault();
      caretBtn.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        menuOpen = !menuOpen;
        renderMenu();
      };
    }

    const undoBtn = hostEl.shadowRoot.querySelector('.undo-btn');
    if (undoBtn) {
      undoBtn.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        void handleUndo();
      };
    }
  };

  const onKeyDown = ev => {
    if (disposed || settings.enabled === false || settings.shortcutEnabled === false) return;
    // Alt+E (or Option+E on macOS) inside composer triggers prompt enhancement
    const isAltE = ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.code === 'KeyE' || ev.key?.toLowerCase() === 'e');
    const isModShiftE = (ev.ctrlKey || ev.metaKey) && ev.shiftKey && (ev.code === 'KeyE' || ev.key?.toLowerCase() === 'e');
    if (!isAltE && !isModShiftE) return;

    const ib = document.activeElement?.closest?.(INPUT_BOX_SEL);
    if (!isUsableComposer(ib)) return;
    cachedIb = ib;
    ev.preventDefault();
    ev.stopPropagation();
    void triggerEnhance();
  };

  const onOutsidePointerDown = ev => {
    if (!menuOpen) return;
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
    if ((hostEl && path.includes(hostEl)) || (menuEl && path.includes(menuEl))) return;
    closeMenu();
  };

  // Keystrokes outside a composer are ignored; inside one, renders are coalesced to one per animation frame.
  const onComposerInput = ev => {
    if (ev?.target?.closest?.(INPUT_BOX_SEL)) scheduleSync(false);
  };

  // Focusing another composer (split view / new tab) re-targets the button immediately instead of on the next tick.
  const onFocusIn = ev => {
    const ib = ev?.target?.closest?.(INPUT_BOX_SEL);
    if (ib && ib !== cachedIb && isUsableComposer(ib)) {
      cachedIb = ib;
      scheduleSync(true);
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('pointerdown', onOutsidePointerDown, true);
  document.addEventListener('input', onComposerInput, true);
  document.addEventListener('focusin', onFocusIn, true);

  const ensureThemeObserver = () => {
    if (!HAS_MO || themeObserver || !document.documentElement) return;
    themeObserver = new MutationObserver(invalidateTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
  };
  ensureThemeObserver();
  const schemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  schemeQuery?.addEventListener?.('change', invalidateTheme);

  // Safety net only (React may replace the composer without touching our observers). Steady-state ticks hit the
  // cached fast path; every 4th tick does a full revalidation (composer visibility + theme).
  let tickNo = 0;
  const pollTimer = setInterval(() => {
    if (disposed) return;
    ensureThemeObserver();
    if (++tickNo % 4 === 0) {
      revalidateNext = true;
      darkCache = null;
    }
    syncButton(false);
  }, 1500);

  syncButton(true);

  const api = {
    owner,
    get disposed() { return disposed; },
    readContextSnapshot() {
      lastBeatAt = Date.now();
      // First beat after mount (or after the host was re-rendered away): make sure the
      // button exists before reporting the snapshot.
      if (!hostEl || !hostEl.isConnected) {
        lastRenderSig = '';
        syncButton(true);
      }
      return {
        convId: readConversationId(),
        workspaceHint: readWorkspaceHint(),
        projectId: readProjectId(),
        hasComposer: Boolean(findMainComposerBox()),
      };
    },
    updateConfig(nextSettings, nextWs) {
      if (nextSettings && typeof nextSettings === 'object') settings = nextSettings;
      if (nextWs && typeof nextWs === 'object') workspaceInfo = nextWs;
      lastRenderSig = '';
      syncButton(true);
      if (menuOpen) renderMenu();
    },
    async fillComposer(text) {
      const ib = findMainComposerBox();
      if (!ib) return { ok: false, error: '未找到主对话输入框' };
      const prev = readEditorText(ib);
      const wr = await replaceEditorText(ib, text);
      const ok = wr.ok;
      if (ok && prev && prev !== text) {
        undoSnapshot = { rawText: prev, enhancedText: text, convId: readConversationId() };
      }
      lastRenderSig = '';
      syncButton(true);
      showToast(ok ? tr('✓ 已填入主对话输入框') : tr('未写入输入框：存在未识别元素或结构异常'), !ok);
      return { ok, issue: wr.issue || '' };
    },
    resolveInvoke(replyId, data) {
      const cb = pendingCalls.get(replyId);
      if (cb) {
        pendingCalls.delete(replyId);
        cb(data);
      }
    },
    // 仅供诊断/自动化测试：在真实编辑器上验证附件识别与写入策略
    __peDebug: {
      collectDecorators,
      findUnknownStructure,
      readEditorText,
      editorTextWithoutDecorators,
      replaceEditorText,
      findMainComposerBox,
      findEditorEl,
      textBeforeNode,
      textAfterNode,
      planDecoratorReplacement,
    },
    notify(msg, isError = false) {
      showToast(msg, isError);
    },
    dispose() {
      disposed = true;
      clearInterval(pollTimer);
      clearTimeout(toastTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onOutsidePointerDown, true);
      document.removeEventListener('input', onComposerInput, true);
      document.removeEventListener('focusin', onFocusIn, true);
      schemeQuery?.removeEventListener?.('change', invalidateTheme);
      themeObserver?.disconnect();
      mountObserver?.disconnect();
      stopSeek();
      for (const cb of pendingCalls.values()) cb({ ok: false, error: '插件已卸载或重载' });
      pendingCalls.clear();
      closeMenu();
      hostEl?.remove();
      toastHost?.remove();
      hostEl = null;
      toastHost = null;
    },
  };

  globalThis[runtimeGlobal] = api;
  const snap = typeof globalThis[bindingName] === 'function' ? api.readContextSnapshot() : null;
  return { status: 'installed', owner, snap };
}

// ---------------- Host-Side CDP Connection Manager ----------------

export function startPromptEnhancerInjector({
  productRoots = [],
  getSettings,
  onInvoke,
  onStatus,
  resolvePorts = resolveDevToolsPortCandidates,
} = {}) {
  ensureNoProxyLoopback();
  const sockets = new Map();
  const resolveOrigin = createComposerOriginResolver(productRoots);
  let stopped = false;
  let busy = false;
  let tickQueued = false;
  let targetsDirty = true;
  let lastTargetScanAt = 0;
  let cdpState = 'initializing';
  let lastError = '';
  let lastActivePageSnapshot = { convId: '', workspaceHint: '', hasComposer: false };
  let browserWs = null;
  let browserPort = '';
  let browserNextId = 1;
  let tickTimer = null;

  const emitStatus = () => {
    onStatus?.({
      cdpState,
      cdpError: lastError,
      attachedPages: sockets.size,
      activePage: { ...lastActivePageSnapshot },
    });
  };

  const scheduleTick = (delayMs = 25, dirty = true) => {
    if (dirty) targetsDirty = true;
    if (stopped || tickTimer) return;
    tickTimer = setTimeout(() => {
      tickTimer = null;
      void tick();
    }, delayMs);
    tickTimer.unref?.();
  };

  const closeBrowserWs = () => {
    const ws = browserWs;
    browserWs = null;
    browserPort = '';
    if (ws) {
      try { ws.close(); } catch {}
    }
  };

  const ensureBrowserWatch = async port => {
    if (stopped || !port) return;
    if (browserWs && browserPort === port && browserWs.readyState <= 1) return;
    closeBrowserWs();
    try {
      const ver = await loopbackHttpJson(`http://127.0.0.1:${port}/json/version`, { timeoutMs: 1500 });
      const wsUrl = ver?.data?.webSocketDebuggerUrl;
      if (!ver.ok || !wsUrl || stopped) return;
      const ws = new WebSocket(wsUrl);
      browserWs = ws;
      browserPort = port;
      ws.onopen = () => {
        if (stopped || browserWs !== ws) { try { ws.close(); } catch {} return; }
        try {
          ws.send(JSON.stringify({ id: browserNextId++, method: 'Target.setDiscoverTargets', params: { discover: true } }));
        } catch {}
      };
      ws.onmessage = event => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.method === 'Target.targetCreated' || msg.method === 'Target.targetInfoChanged' || msg.method === 'Target.targetDestroyed') {
            const info = msg.params?.targetInfo;
            if (!info || info.type === 'page' || msg.method === 'Target.targetDestroyed') {
              scheduleTick(30, true);
            }
          }
        } catch {}
      };
      ws.onerror = ws.onclose = () => {
        if (browserWs === ws) {
          browserWs = null;
          browserPort = '';
          targetsDirty = true;
        }
      };
    } catch {}
  };

  const retire = (entry, id) => {
    if (entry.closed) return;
    entry.closed = true;
    if (entry.syncTimer) { clearTimeout(entry.syncTimer); entry.syncTimer = null; }
    for (const cb of entry.pending.values()) cb(undefined);
    entry.pending.clear();
    try { entry.ws.close(); } catch {}
    if (sockets.get(id) === entry) sockets.delete(id);
    targetsDirty = true;
    emitStatus();
  };

  const sendCdp = (entry, method, params = {}, timeoutMs = 5000) => new Promise(resolvePromise => {
    if (entry.ws.readyState !== 1) return resolvePromise(undefined);
    const id = entry.nextId++;
    const timer = setTimeout(() => {
      entry.pending.delete(id);
      resolvePromise(undefined);
    }, timeoutMs);
    entry.pending.set(id, msg => {
      clearTimeout(timer);
      resolvePromise(msg?.result);
    });
    try {
      entry.ws.send(JSON.stringify({ id, method, params }));
    } catch {
      clearTimeout(timer);
      entry.pending.delete(id);
      resolvePromise(undefined);
    }
  });

  const evaluateInPage = async (entry, expression, timeoutMs = 6000, awaitPromise = false) => {
    if (!entry.context) return undefined;
    const res = await sendCdp(entry, 'Runtime.evaluate', {
      uniqueContextId: entry.context,
      expression,
      returnByValue: true,
      awaitPromise,
    }, timeoutMs);
    return res?.result?.value;
  };

  const scheduleEntrySync = (entry, delayMs = 0) => {
    if (stopped || entry.closed || !entry.ready || !entry.context) return;
    if (entry.syncTimer) return;
    entry.syncTimer = setTimeout(() => {
      entry.syncTimer = null;
      void syncEntry(entry).then(() => emitStatus()).catch(() => {});
    }, delayMs);
    entry.syncTimer.unref?.();
  };

  const attachTarget = async target => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const entry = {
      ws,
      pending: new Map(),
      nextId: 1,
      context: null,
      frameId: null,
      origin: new URL(target.url).origin,
      lastSettingsJson: '',
      ready: false,
      syncing: false,
      resyncQueued: false,
      syncTimer: null,
      closed: false,
    };

    await new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        retire(entry, target.id);
        rejectPromise(new Error('CDP WebSocket 连接超时'));
      }, 3000);
      ws.onopen = () => { clearTimeout(timer); resolvePromise(); };
      ws.onerror = () => { clearTimeout(timer); retire(entry, target.id); rejectPromise(new Error('CDP WebSocket 错误')); };
    });

    if (stopped) {
      retire(entry, target.id);
      return null;
    }

    ws.onmessage = event => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.method === 'Runtime.executionContextCreated') {
          const ctx = msg.params?.context;
          if (ctx?.auxData?.isDefault && ctx.auxData.frameId === entry.frameId) {
            entry.context = ctx.origin === entry.origin ? ctx.uniqueId : null;
            entry.lastSettingsJson = '';
            // Push-first recovery on page reload / navigation: inject immediately without waiting for the next poll.
            if (entry.context && entry.ready) scheduleEntrySync(entry, 10);
          }
        } else if (
          msg.method === 'Runtime.executionContextsCleared'
          || (msg.method === 'Runtime.executionContextDestroyed' && msg.params?.executionContextUniqueId === entry.context)
        ) {
          entry.context = null;
          entry.lastSettingsJson = '';
        } else if (msg.method === 'Page.domContentEventFired') {
          if (entry.context && entry.ready) scheduleEntrySync(entry, 0);
        } else if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === BINDING_NAME) {
          Promise.resolve()
            .then(() => onInvoke?.(JSON.parse(msg.params.payload)))
            .then(reply => {
              if (reply?.replyId && entry.context) {
                void evaluateInPage(
                  entry,
                  `globalThis.${RUNTIME_GLOBAL}?.resolveInvoke(${JSON.stringify(reply.replyId)}, ${JSON.stringify(reply.data ?? null)})`,
                  10_000,
                );
              }
            })
            .catch(() => {});
        }
        const cb = entry.pending.get(msg.id);
        if (cb) {
          entry.pending.delete(msg.id);
          cb(msg);
        }
      } catch {}
    };

    ws.onerror = ws.onclose = () => retire(entry, target.id);
    sockets.set(target.id, entry);

    const tree = await sendCdp(entry, 'Page.getFrameTree', {});
    entry.frameId = tree?.frameTree?.frame?.id || null;
    if (!entry.frameId) {
      retire(entry, target.id);
      return null;
    }
    await sendCdp(entry, 'Page.enable', {});
    if (!(await sendCdp(entry, 'Runtime.enable', {}))) {
      retire(entry, target.id);
      return null;
    }
    await sendCdp(entry, 'Runtime.addBinding', { name: BINDING_NAME });
    entry.ready = true;
    return entry;
  };

  let lastKnownPort = '';
  let lastPortsScanAt = 0;
  let cachedPorts = [];

  const discoverPages = async () => {
    const now = Date.now();
    if (!cachedPorts.length || now - lastPortsScanAt > 15_000) {
      const { files, directPorts } = resolvePorts();
      const ports = [];
      const addPort = p => {
        const s = String(p || '').trim();
        if (/^\d{2,5}$/.test(s) && +s >= 1 && +s <= 65535 && !ports.includes(s)) ports.push(s);
      };
      if (lastKnownPort) addPort(lastKnownPort);
      for (const f of files) {
        try { addPort(readFileSync(f, 'utf8').split(/\r?\n/)[0]); } catch {}
      }
      for (const dp of directPorts) addPort(dp);
      cachedPorts = ports;
      lastPortsScanAt = now;
    }
    const ports = cachedPorts;

    if (!ports.length) {
      cdpState = 'missing_port';
      lastError = '未检测到 DevToolsActivePort（请确保客户端开启远程调试端口）';
      emitStatus();
      return [];
    }

    const expectedOrigins = await resolveOrigin();
    for (const port of ports) {
      try {
        const res = await loopbackHttpJson(`http://127.0.0.1:${port}/json/list`, { timeoutMs: 2500 });
        if (!res.ok || !Array.isArray(res.data)) continue;
        lastKnownPort = port;
        void ensureBrowserWatch(port);
        const pages = res.data.filter(t => {
          if (t?.type !== 'page' || !t.id || !t.url || !t.webSocketDebuggerUrl) return false;
          if (expectedOrigins?.length) return isSameLoopbackOrigin(t.url, expectedOrigins);
          return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(t.url) && !/sidecar/i.test(t.url);
        });
        cdpState = 'ok';
        lastError = '';
        return pages;
      } catch (err) {
        if (lastKnownPort === port) {
          lastKnownPort = '';
          lastPortsScanAt = 0;
        }
        lastError = err?.message || 'CDP 端口连接失败';
      }
    }

    cdpState = 'unreachable';
    emitStatus();
    return [];
  };

  const syncEntry = async entry => {
    if (stopped || entry.closed || !entry.context || !entry.ready) return;
    if (entry.syncing) {
      entry.resyncQueued = true;
      return;
    }
    entry.syncing = true;
    try {
      const curSettings = getSettings?.() || {};
      const settingsJson = JSON.stringify(curSettings);

      // Single combined CDP roundtrip on steady state (avoids checkExpr + readContextSnapshot ping-pong)
      const probeExpr = `(() => {
        const r = globalThis.${RUNTIME_GLOBAL};
        if (!r || r.owner !== ${JSON.stringify(INSTANCE_ID)} || r.disposed) return { installed: false };
        return { installed: true, snap: r.readContextSnapshot() };
      })()`;
      const probe = await evaluateInPage(entry, probeExpr, 3000);
      if (stopped || entry.closed || !entry.context) return;

      if (!probe?.installed) {
        const bootPayload = {
          owner: INSTANCE_ID,
          bindingName: BINDING_NAME,
          runtimeGlobal: RUNTIME_GLOBAL,
          initialSettings: curSettings,
          stylesCatalog: STYLE_PRESETS,
          messages: PAGE_EN,
          errorMessages: { zh: ERROR_ZH, en: ERROR_EN },
        };
        const installExpr = `(${pageInstallPromptEnhancerRuntime.toString()})(${JSON.stringify(bootPayload)})`;
        const installRes = await evaluateInPage(entry, installExpr, 6000);
        entry.lastSettingsJson = settingsJson;
        const snap = installRes?.snap || await evaluateInPage(entry, `globalThis.${RUNTIME_GLOBAL}?.readContextSnapshot()`, 2500);
        if (snap && typeof snap === 'object' && snap.hasComposer) {
          lastActivePageSnapshot = snap;
        }
        return;
      }

      if (entry.lastSettingsJson !== settingsJson) {
        await evaluateInPage(
          entry,
          `globalThis.${RUNTIME_GLOBAL}?.updateConfig(${settingsJson})`,
          4000,
        );
        entry.lastSettingsJson = settingsJson;
      }

      if (probe.snap && typeof probe.snap === 'object' && probe.snap.hasComposer) {
        lastActivePageSnapshot = probe.snap;
      }
    } finally {
      entry.syncing = false;
      if (entry.resyncQueued && !stopped && !entry.closed && entry.context) {
        entry.resyncQueued = false;
        scheduleEntrySync(entry, 15);
      }
    }
  };

  const tick = async () => {
    if (stopped) return;
    if (busy) {
      tickQueued = true;
      return;
    }
    busy = true;
    try {
      const now = Date.now();
      const browserWatchActive = Boolean(browserWs && browserWs.readyState === 1 && sockets.size > 0);
      const shouldScanTargets = targetsDirty || !browserWatchActive || (now - lastTargetScanAt > 15_000);
      if (shouldScanTargets) {
        targetsDirty = false;
        lastTargetScanAt = now;
        const pages = await discoverPages();
        const validIds = new Set(pages.map(p => p.id));
        for (const [id, entry] of sockets.entries()) {
          if (!validIds.has(id)) retire(entry, id);
        }
        for (const p of pages) {
          let entry = sockets.get(p.id);
          if (!entry) {
            entry = await attachTarget(p).catch(() => null);
          }
          if (entry) {
            await syncEntry(entry);
          }
        }
      } else {
        for (const entry of sockets.values()) {
          await syncEntry(entry);
        }
      }
      emitStatus();
    } finally {
      busy = false;
      if (tickQueued && !stopped) {
        tickQueued = false;
        scheduleTick(15, false);
      }
    }
  };

  // Heartbeat & safety fallback: 4s interval (well within the 12s page heartbeat window) with no /json/list HTTP
  // polling while Target.setDiscoverTargets is active.
  const interval = setInterval(() => { void tick(); }, 4000);
  interval.unref?.();
  void tick();

  return {
    tick,
    status: () => ({
      cdpState,
      cdpError: lastError,
      attachedPages: sockets.size,
      activePage: { ...lastActivePageSnapshot },
    }),
    fillMainComposer: async text => {
      for (const entry of sockets.values()) {
        if (!entry.context) continue;
        const res = await evaluateInPage(
          entry,
          `globalThis.${RUNTIME_GLOBAL}?.fillComposer(${JSON.stringify(String(text || ''))})`,
          5000,
          true,
        );
        if (res?.ok) return res;
      }
      return { ok: false, error: '未检测到已挂载输入框的活跃窗口' };
    },
    stop: async () => {
      stopped = true;
      clearInterval(interval);
      if (tickTimer) { clearTimeout(tickTimer); tickTimer = null; }
      closeBrowserWs();
      for (const [id, entry] of sockets.entries()) {
        try {
          if (entry.context) {
            await evaluateInPage(entry, `globalThis.${RUNTIME_GLOBAL}?.dispose()`, 1500);
          }
        } catch {}
        retire(entry, id);
      }
    },
  };
}
