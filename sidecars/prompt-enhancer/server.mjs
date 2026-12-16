#!/usr/bin/env node
import { createServer } from 'node:http';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPromptEnhancerInjector } from './cdp_injector.mjs';
import { collectEnhancementContext, ensureNoProxyLoopback, getProductRoots } from './context_scanner.mjs';
import { enhancePrompt, getCachedBuiltinModels, listBuiltinModels, probeExternalApi } from './llm_enhancer.mjs';
import { API_PROVIDER_PRESETS, createSettingsStore, STYLE_PRESETS } from './settings.mjs';
import { resolveLocale } from './i18n.mjs';
import { createPanelHtml } from './ui_panel.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, '../..');
const VERSION = '1.8.1';

for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', err => { if (err?.code !== 'EPIPE') throw err; });
}
process.on('uncaughtException', err => {
  if (err?.code === 'EPIPE') return;
  try { console.error('[agy-prompt-enhancer] fatal:', err); } catch {}
});
process.on('unhandledRejection', err => {
  try { console.error('[agy-prompt-enhancer] unhandled:', err); } catch {}
});

ensureNoProxyLoopback();

const productRoots = getProductRoots(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR);
const store = createSettingsStore();
const inflight = new Map(); // requestId -> AbortController
const stats = { total: 0, success: 0, lastEngine: '', lastDurationMs: 0, lastError: '' };
let injectorStatus = { cdpState: 'initializing', cdpError: '', attachedPages: 0, activePage: {} };

async function runEnhance({ rawPrompt, attachments = [], convId = '', workspaceHint = '', projectId = '', explicitWorkspace = '', styleOverride = '', scope = 'draft', requestId = '' }) {
  const ctrl = new AbortController();
  const rid = requestId || `http_${Date.now().toString(36)}`;
  inflight.set(rid, ctrl);
  stats.total++;
  try {
    const res = await enhancePrompt({
      rawPrompt,
      attachments: Array.isArray(attachments) ? attachments : [],
      convId: convId || injectorStatus.activePage?.convId || '',
      workspaceHint: workspaceHint || injectorStatus.activePage?.workspaceHint || '',
      projectId: projectId || injectorStatus.activePage?.projectId || '',
      explicitWorkspace,
      styleOverride,
      scope,
      settings: store.read(),
      apiKey: store.readApiKey(),
      signal: ctrl.signal,
      productRoots,
    });
    if (res.ok) {
      stats.success++;
      stats.lastEngine = res.engineUsed;
      stats.lastDurationMs = res.durationMs;
      stats.lastError = res.fallbackNotice || '';
      try {
        store.appendHistory({
          rawPrompt: res.rawPrompt,
          enhancedPrompt: res.enhancedPrompt,
          style: res.style,
          engineUsed: res.engineUsed,
          workspacePath: res.context?.workspacePath,
          workspaceLabel: res.context?.workspaceLabel,
          matchedFiles: res.context?.matchedFiles,
          durationMs: res.durationMs,
        });
      } catch {}
    } else {
      stats.lastError = res.error || '';
    }
    return res;
  } finally {
    inflight.delete(rid);
  }
}

async function handlePageInvoke(payload) {
  const replyId = payload?.replyId;
  const action = String(payload?.action || '');
  let data;
  try {
    if (action === 'enhance') {
      data = await runEnhance({
        rawPrompt: payload.rawPrompt,
        attachments: payload.attachments,
        convId: payload.convId,
        workspaceHint: payload.workspaceHint,
        projectId: payload.projectId,
        styleOverride: payload.styleOverride,
        scope: payload.scope || 'draft',
        requestId: payload.requestId,
      });
    } else if (action === 'cancelEnhance') {
      const ctrl = inflight.get(String(payload.requestId || ''));
      if (ctrl) ctrl.abort(new Error('用户取消'));
      data = { ok: true };
    } else if (action === 'updateSettings') {
      store.update(payload.patch || {});
      void injector?.tick();
      data = { ok: true, settings: store.getPublicSettings() };
    } else {
      data = { ok: false, error: `未知操作: ${action}` };
    }
  } catch (err) {
    data = { ok: false, error: err?.message || '处理失败' };
  }
  return { replyId, data };
}

const injector = startPromptEnhancerInjector({
  productRoots,
  getSettings: () => store.getPublicSettings(),
  onInvoke: handlePageInvoke,
  onStatus: s => { injectorStatus = s; },
});

// Warm the built-in model catalogue so the panel has a list on first paint.
void listBuiltinModels().catch(() => {});

// ---------------- HTTP (Sidecar Web UI + Local API for /enhance skill) ----------------

function sidecarToken() {
  return String(
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN
    || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN
    || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN
    || '',
  ).trim();
}

function isRequestAllowed(req, url) {
  const expected = sidecarToken();
  const provided = String(req.headers['x-sidecar-token'] || url.searchParams.get('token') || '').trim();
  if (expected && provided && provided !== expected) return false;
  const origin = String(req.headers.origin || '').trim();
  if (!origin || origin === 'null') return true;
  try {
    const o = new URL(origin);
    if (o.protocol === 'plugin:') return true;
    return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(o.hostname);
  } catch {
    return false;
  }
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, limit = 512 * 1024) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (msg, statusCode) => {
      if (settled) return;
      settled = true;
      const err = new Error(msg);
      err.statusCode = statusCode;
      rejectPromise(err);
    };
    req.on('data', c => {
      if (settled) return;
      size += c.length;
      if (size > limit) {
        fail('请求体过大', 413);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) { settled = true; return resolvePromise({}); }
      try {
        const parsed = JSON.parse(raw);
        settled = true;
        resolvePromise(parsed);
      } catch {
        fail('JSON 解析失败', 400);
      }
    });
    req.on('error', err => fail(err?.message || '读取请求失败', 400));
  });
}

function buildState() {
  return {
    ok: true,
    version: VERSION,
    pluginRoot: PLUGIN_ROOT,
    dataDir: store.dataDir,
    settings: store.getPublicSettings(),
    styles: STYLE_PRESETS,
    providers: API_PROVIDER_PRESETS,
    builtinModels: getCachedBuiltinModels(),
    injector: injectorStatus,
    builtinAvailable: Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN),
    stats,
  };
}

function buildModelCatalog(catalog) {
  return {
    ok: true,
    models: catalog.models || [],
    source: catalog.source || 'none',
    cachedAt: catalog.at || 0,
    stale: Boolean(catalog.stale),
    error: catalog.error || '',
  };
}

const routes = {
  'GET /api/health': () => ({ ok: true, pid: process.pid, version: VERSION }),
  'GET /api/state': () => buildState(),
  'POST /api/state': () => buildState(),
  'POST /api/settings': async body => {
    const patch = body && typeof body === 'object' ? { ...body } : {};
    delete patch.apiKey;
    store.update(patch);
    void injector.tick();
    return { ok: true, settings: store.getPublicSettings() };
  },
  'POST /api/apikey': async body => {
    store.saveApiKey(body?.apiKey || '');
    void injector.tick();
    return { ok: true, settings: store.getPublicSettings() };
  },
  'POST /api/models': async () => buildModelCatalog(await listBuiltinModels({ force: true })),
  'POST /api/test-api': async () => {
    const started = Date.now();
    const res = await probeExternalApi({ settings: store.read(), apiKey: store.readApiKey() });
    return { ...res, provider: store.read().apiProvider, totalMs: Date.now() - started };
  },
  'GET /api/models': async () => buildModelCatalog(await listBuiltinModels()),
  'POST /api/context': async body => {
    const s = store.read();
    const ctx = await collectEnhancementContext({
      rawPrompt: String(body?.prompt || ''),
      convId: String(body?.convId || injectorStatus.activePage?.convId || ''),
      workspaceHint: String(body?.workspaceHint || injectorStatus.activePage?.workspaceHint || ''),
      projectId: String(body?.projectId || injectorStatus.activePage?.projectId || ''),
      explicitWorkspace: String(body?.workspace || ''),
      includeWorkspaceContext: s.includeWorkspaceContext !== false,
      includeRecentTurns: s.includeRecentTurns !== false,
      productRoots,
    });
    return { ok: true, context: ctx };
  },
  'POST /api/enhance': async body => runEnhance({
    rawPrompt: String(body?.prompt || ''),
    attachments: Array.isArray(body?.attachments) ? body.attachments : [],
    convId: String(body?.convId || ''),
    workspaceHint: String(body?.workspaceHint || ''),
    projectId: String(body?.projectId || ''),
    explicitWorkspace: String(body?.workspace || ''),
    styleOverride: String(body?.style || ''),
  }),
  'POST /api/fill': async body => injector.fillMainComposer(String(body?.text || '')),
  'GET /api/history': () => ({ ok: true, items: store.readHistory(30) }),
  'POST /api/history/clear': () => ({ ok: true, items: store.clearHistory() }),
};

const webPortRaw = String(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.AGY_PROMPT_ENHANCER_PORT || '').trim();
const runtimeFile = join(store.dataDir, 'runtime.json');
let httpServer = null;

if (/^\d{2,5}$/.test(webPortRaw)) {
  const port = Number(webPortRaw);
  const panelHtml = req => createPanelHtml({ locale: resolveLocale(store.read().locale, req.headers['accept-language' ] || '') });
  httpServer = createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad URL' });
      return;
    }
    if (!isRequestAllowed(req, url)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const buf = Buffer.from(panelHtml(req), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
      res.end(buf);
      return;
    }
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) {
      sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${req.method} ${url.pathname}` });
      return;
    }
    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const out = await handler(body);
      sendJson(res, 200, out ?? { ok: true });
    } catch (err) {
      sendJson(res, err?.statusCode || 500, { ok: false, error: err?.message || 'Internal error' });
    }
  });
  httpServer.listen(port, '127.0.0.1', () => {
    console.log(`[agy-prompt-enhancer] v${VERSION} listening on http://127.0.0.1:${port}`);
    try {
      mkdirSync(store.dataDir, { recursive: true });
      writeFileSync(runtimeFile, JSON.stringify({ port, pid: process.pid, version: VERSION, startedAt: new Date().toISOString() }, null, 2));
    } catch {}
  });
} else {
  console.log('[agy-prompt-enhancer] running without web UI (no ANTIGRAVITY_SIDECAR_WEB_PORT); composer injector active');
}

let stopping = false;
async function shutdown(reason) {
  if (stopping) return;
  stopping = true;
  console.log('[agy-prompt-enhancer] stopping:', reason);
  for (const ctrl of inflight.values()) {
    try { ctrl.abort(new Error('shutdown')); } catch {}
  }
  try { await injector.stop(); } catch {}
  try { httpServer?.close(); } catch {}
  try { if (existsSync(runtimeFile)) rmSync(runtimeFile, { force: true }); } catch {}
  process.exit(0);
}
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => void shutdown(sig));
