import { execFile } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const IGNORED_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'bower_components', 'dist', 'build', 'out',
  '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '__pycache__', '.pytest_cache',
  '.mypy_cache', '.venv', 'venv', 'env', 'target', 'vendor', 'coverage', '.idea',
  '.vscode', 'tmp', 'temp', 'logs', '.gradle', 'bin', 'obj',
]);

const IGNORED_EXTS = new Set([
  '.lock', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar',
  '.gz', '.7z', '.exe', '.dll', '.so', '.dylib', '.woff', '.woff2', '.ttf', '.eot',
  '.mp3', '.mp4', '.mov', '.avi', '.db', '.sqlite', '.sqlite3', '.pyc', '.class', '.map',
]);

const IGNORED_BASENAMES = new Set([
  'license', 'license.md', 'license.txt', '.gitignore', '.gitattributes', '.npmignore', '.editorconfig',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', '.ds_store', 'thumbs.db',
]);

const CN_KEYWORD_HINTS = [
  [/界面|样式|美化|按钮|弹窗|浮窗|侧边栏|面板|布局|主题|颜色|图标|输入框|对话框/, ['ui', 'html', 'css', 'style', 'view', 'panel', 'modal', 'dialog', 'button', 'composer', 'injector', 'app', 'page', 'component']],
  [/接口|后端|服务端|请求|路由|转发|超时|重试|跨域|端口|服务/, ['server', 'api', 'route', 'handler', 'controller', 'service', 'client', 'fetch', 'http', 'proxy', 'rpc']],
  [/配置|设置|开关|参数|环境变量|密钥|存储|持久化/, ['config', 'setting', 'settings', 'option', 'env', 'store', 'state', 'json', 'yaml', 'toml']],
  [/数据库|会话|历史|缓存|存储|读取|解析|同步|分叉/, ['db', 'sqlite', 'session', 'conv', 'conversation', 'history', 'cache', 'core', 'sync', 'fork', 'parser']],
  [/模型|提示词|指令|增强|代理|子代理|流式|上下文/, ['llm', 'model', 'prompt', 'enhance', 'enhancer', 'agent', 'subagent', 'context', 'stream', 'skill']],
  [/测试|单测|验证|断言|报错|异常/, ['test', 'spec', 'check', 'verify', 'error']],
  [/安装|卸载|脚本|打包|发布|构建|部署/, ['install', 'uninstall', 'setup', 'build', 'deploy', 'package', 'ps1', 'sh']],
  [/导出|导入|下载|上传|备份|恢复/, ['export', 'import', 'download', 'upload', 'backup', 'restore', 'io']],
  [/文档|说明|手册/, ['readme', 'doc', 'docs', 'skill', 'agents', 'gemini']],
];

export function ensureNoProxyLoopback() {
  const mustHave = ['127.0.0.1', 'localhost', '::1', '[::1]'];
  for (const key of ['NO_PROXY', 'no_proxy']) {
    const existing = String(process.env[key] || '').split(',').map(s => s.trim()).filter(Boolean);
    process.env[key] = [...new Set([...existing, ...mustHave])].join(',');
  }
}

export function loopbackHttpJson(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 4000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    let parsed;
    try { parsed = new URL(urlStr); } catch (err) { rejectPromise(err); return; }
    const payload = body == null ? null : (typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    const reqHeaders = { ...headers };
    if (payload != null && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname + parsed.search,
      method,
      headers: reqHeaders,
      agent: false,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch {}
        resolvePromise({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode || 0, raw, data });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Loopback request timeout (${timeoutMs}ms)`)));
    req.on('error', rejectPromise);
    if (payload != null) req.write(payload);
    req.end();
  });
}

export function fileUriToPath(uri) {
  const s = String(uri || '').trim();
  if (!s) return '';
  if (!/^file:\/\//i.test(s)) return existsSync(s) ? resolve(s) : s;
  try {
    const cleaned = decodeURIComponent(s.replace(/^file:\/\/(?:localhost)?/i, ''))
      .replace(/^\/([a-zA-Z]:)/, '$1')
      .replace(/[\\/]+$/, '');
    return cleaned ? resolve(cleaned) : '';
  } catch {
    return '';
  }
}

export function getProductRoots(dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
  const defaults = ['antigravity', 'antigravity-ide', 'antigravity-cli'].map(p => join(homedir(), '.gemini', p));
  const out = [];
  const push = d => { if (d && !out.includes(d)) out.push(d); };
  if (dataDir) {
    const root = resolve(dataDir);
    for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir) === 'sidecar_data') { push(dirname(dir)); break; }
    }
    push(root);
  }
  for (const d of defaults) push(d);
  return out;
}

// ---------------- Lightweight Protobuf Reader & SQLite Helper ----------------

function decodeVarint(buf, pos) {
  let lo = 0;
  let hi = 0;
  let i = pos;
  const len = buf.length;
  for (let shift = 0; shift < 28 && i < len; shift += 7) {
    const b = buf[i++];
    lo |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [lo >>> 0, i];
  }
  if (i >= len) throw new Error('Truncated varint');
  // Bytes 5..9: combine without BigInt allocations for all fields up to 53-bit safe integers
  const b4 = buf[i++];
  lo |= (b4 & 0x0f) << 28;
  hi = (b4 & 0x7f) >>> 4;
  if ((b4 & 0x80) === 0) return [(hi * 0x100000000) + (lo >>> 0), i];
  for (let shift = 3; shift < 35 && i < len; shift += 7) {
    const b = buf[i++];
    hi |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [(hi * 0x100000000) + (lo >>> 0), i];
  }
  throw new Error('Truncated varint');
}

export function parsePbFields(buf) {
  const out = [];
  if (!buf || !buf.length) return out;
  const u8 = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let pos = 0;
  while (pos < u8.length) {
    let tag;
    try { [tag, pos] = decodeVarint(u8, pos); } catch { break; }
    const fieldNo = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNo <= 0) break;
    if (wireType === 0) {
      try { const [val, next] = decodeVarint(u8, pos); pos = next; out.push([fieldNo, wireType, val]); } catch { break; }
    } else if (wireType === 1) {
      if (pos + 8 > u8.length) break;
      out.push([fieldNo, wireType, u8.subarray(pos, pos + 8)]);
      pos += 8;
    } else if (wireType === 2) {
      try {
        const [len, next] = decodeVarint(u8, pos);
        if (len < 0 || next + len > u8.length) break;
        out.push([fieldNo, wireType, u8.subarray(next, next + len)]);
        pos = next + len;
      } catch { break; }
    } else if (wireType === 5) {
      if (pos + 4 > u8.length) break;
      out.push([fieldNo, wireType, u8.subarray(pos, pos + 4)]);
      pos += 4;
    } else break;
  }
  return out;
}

const safeUtf8 = buf => {
  try { return Buffer.from(buf).toString('utf8'); } catch { return ''; }
};

export function extractUserTextFromStepPayload(payload) {
  for (const [fn, wt, v] of parsePbFields(payload)) {
    if (fn === 19 && wt === 2) {
      let f2 = '';
      let f3 = '';
      for (const [sfn, swt, sv] of parsePbFields(v)) {
        if (sfn === 2 && swt === 2 && !f2) f2 = safeUtf8(sv);
        else if (sfn === 3 && swt === 2 && !f3) {
          for (const [ssfn, sswt, ssv] of parsePbFields(sv)) {
            if (ssfn === 1 && sswt === 2) { f3 = safeUtf8(ssv); break; }
          }
        }
      }
      return (f2 || f3).trim();
    }
  }
  return '';
}

export function extractAssistantTextFromStepPayload(payload) {
  for (const [fn, wt, v] of parsePbFields(payload)) {
    if (fn === 20 && wt === 2) {
      let f8 = '';
      let f1 = '';
      let f2 = '';
      for (const [sfn, swt, sv] of parsePbFields(v)) {
        if (sfn === 8 && swt === 2 && !f8) f8 = safeUtf8(sv);
        else if (sfn === 1 && swt === 2 && !f1) f1 = safeUtf8(sv);
        else if (sfn === 2 && swt === 2 && !f2) f2 = safeUtf8(sv);
      }
      return (f8 || f1 || f2).trim();
    }
  }
  return '';
}

function findConversationDbPath(convId, productRoots = getProductRoots()) {
  const cid = String(convId || '').trim();
  if (!/^[0-9a-zA-Z_-]{6,80}$/.test(cid)) return '';
  for (const root of productRoots) {
    const p = join(root, 'conversations', `${cid}.db`);
    if (existsSync(p)) return p;
  }
  return '';
}

function withReadonlyDb(dbPath, fn, fallback) {
  if (!dbPath || !existsSync(dbPath)) return fallback;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    return fn(db);
  } catch {
    return fallback;
  } finally {
    try { db?.close(); } catch {}
  }
}

export function extractLatestAssistantReply(convId, productRoots = getProductRoots()) {
  return withReadonlyDb(findConversationDbPath(convId, productRoots), db => {
    const rows = db.prepare('SELECT step_payload FROM steps WHERE step_type = 15 ORDER BY idx DESC LIMIT 5').all();
    for (const row of rows) {
      const txt = row?.step_payload ? extractAssistantTextFromStepPayload(row.step_payload) : '';
      if (txt) return txt;
    }
    return '';
  }, '');
}

const RUN_ERROR_HINTS = [
  [/credits balance is too low|INSUFFICIENT_[A-Z0-9_]+/i, '该模型通道额度已用尽，请切换其它模型或改用自定义 API'],
  [/RESOURCE_EXHAUSTED|HTTP 429|"code"\s*:\s*429/i, '模型调用被限流或额度不足 (429)，请切换其它模型或改用自定义 API'],
  [/PERMISSION_DENIED|"code"\s*:\s*403/i, '当前账号无权调用该模型，请切换其它模型'],
  [/unknown model/i, '该模型 ID 在当前版本不可用，请刷新模型列表后重选'],
];

export function extractRunError(convId, productRoots = getProductRoots()) {
  const blob = withReadonlyDb(findConversationDbPath(convId, productRoots), db => {
    const rows = db.prepare('SELECT step_payload FROM steps WHERE step_type NOT IN (14, 15) ORDER BY idx DESC LIMIT 6').all();
    return rows.map(r => (r?.step_payload ? Buffer.from(r.step_payload).toString('utf8') : '')).filter(Boolean).join('\n');
  }, '');
  if (!blob) return '';
  const clean = blob.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, ' ');
  for (const [re, msg] of RUN_ERROR_HINTS) {
    if (re.test(clean)) return msg;
  }
  const jsonMsg = /"message"\s*:\s*"([^"]{6,240})"/.exec(clean);
  return jsonMsg ? jsonMsg[1].replace(/\s+/g, ' ').trim() : '';
}

export function readRecentConversationTurns(convId, maxTurns = 4, productRoots = getProductRoots()) {
  return withReadonlyDb(findConversationDbPath(convId, productRoots), db => {
    const rows = db.prepare('SELECT step_type, step_payload FROM steps WHERE step_type IN (14, 15) ORDER BY idx DESC LIMIT 10').all();
    const items = [];
    for (const row of rows) {
      if (!row?.step_payload) continue;
      const txt = row.step_type === 14
        ? extractUserTextFromStepPayload(row.step_payload)
        : extractAssistantTextFromStepPayload(row.step_payload);
      if (txt) items.push({ role: row.step_type === 14 ? 'user' : 'assistant', text: txt.replace(/\s+/g, ' ').slice(0, 260) });
      if (items.length >= maxTurns) break;
    }
    return items.reverse();
  }, []);
}

// ---------------- Project & Active Workspace Discovery ----------------

function getProjectDirs(productRoots = getProductRoots()) {
  const dirs = [join(homedir(), '.gemini', 'config', 'projects')];
  for (const root of productRoots) {
    const d = join(root, 'projects');
    if (!dirs.includes(d)) dirs.push(d);
  }
  return dirs;
}

const projectsMapCache = new Map(); // rootsKey -> { at, data }

function loadProjectsMap(productRoots = getProductRoots()) {
  const cacheKey = productRoots.join('|');
  const now = Date.now();
  const cached = projectsMapCache.get(cacheKey);
  if (cached && now - cached.at < 5000) return cached.data;

  const byId = new Map();
  const list = [];
  for (const pDir of getProjectDirs(productRoots)) {
    let files = [];
    try { files = readdirSync(pDir).filter(f => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      try {
        const data = JSON.parse(readFileSync(join(pDir, f), 'utf8'));
        const id = String(data.id || f.replace(/\.json$/i, '')).trim();
        if (!id || byId.has(id)) continue;
        const folderPaths = [];
        for (const r of (data?.projectResources?.resources || [])) {
          const fp = fileUriToPath(r?.folderUri || r?.gitFolder?.folderUri || '');
          if (fp && existsSync(fp)) folderPaths.push(fp);
        }
        const entry = { id, name: String(data.name || id).trim(), folderPaths, isSidecar: Boolean(data.sidecar) };
        byId.set(id, entry);
        list.push(entry);
      } catch {}
    }
  }
  const res = { byId, list };
  setBoundedCache(projectsMapCache, cacheKey, { at: now, data: res });
  return res;
}

function readConvWorkspaceFromLocalDb(convId, projectsById, productRoots = getProductRoots()) {
  const cid = String(convId || '').trim();
  if (!cid) return '';

  for (const root of productRoots) {
    for (const sumDb of [join(root, 'conversation_summaries.db'), join(root, 'conversations', 'conversation_summaries.db')]) {
      const hit = withReadonlyDb(sumDb, db => {
        let row;
        try {
          row = db.prepare('SELECT workspace_uris, project_id FROM conversation_summaries WHERE conversation_id = ? LIMIT 1').get(cid);
        } catch {
          row = db.prepare('SELECT workspace_uris FROM conversation_summaries WHERE conversation_id = ? LIMIT 1').get(cid);
        }
        if (row?.workspace_uris) {
          try {
            const arr = JSON.parse(String(row.workspace_uris));
            for (const u of (Array.isArray(arr) ? arr : [])) {
              const fp = fileUriToPath(u);
              if (fp && existsSync(fp)) return fp;
            }
          } catch {}
        }
        const pid = row?.project_id ? String(row.project_id) : '';
        return pid && projectsById.has(pid) ? (projectsById.get(pid)?.folderPaths?.[0] || '') : '';
      }, '');
      if (hit) return hit;
    }
  }

  return withReadonlyDb(findConversationDbPath(cid, productRoots), db => {
    const row = db.prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main' LIMIT 1").get();
    if (!row?.data) return '';
    let projectId = '';
    for (const [fn, wt, v] of parsePbFields(row.data)) {
      if (fn === 7 && wt === 2) {
        const fp = fileUriToPath(safeUtf8(v));
        if (fp && existsSync(fp)) return fp;
      } else if (fn === 1 && wt === 2) {
        for (const [sfn, swt, sv] of parsePbFields(v)) {
          if (sfn === 1 && swt === 2) {
            const fp = fileUriToPath(safeUtf8(sv));
            if (fp && existsSync(fp)) return fp;
          }
        }
      } else if (fn === 18 && wt === 2) {
        projectId = safeUtf8(v).trim();
      }
    }
    return projectId && projectsById.has(projectId) ? (projectsById.get(projectId)?.folderPaths?.[0] || '') : '';
  }, '');
}

async function callConvService(method, body = {}, timeoutMs = 2500) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) return null;
  try {
    const res = await loopbackHttpJson(`http://${addr}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': csrf },
      body,
      timeoutMs,
    });
    return res.ok ? res.data : null;
  } catch {
    return null;
  }
}

export async function resolveWorkspaceForSession({
  convId = '',
  workspaceHint = '',
  projectId = '',
  explicitWorkspace = '',
  productRoots = getProductRoots(),
  allowRecentFallback = false,
} = {}) {
  if (explicitWorkspace && existsSync(explicitWorkspace)) {
    const resolved = resolve(explicitWorkspace);
    return { workspacePath: resolved, workspaceLabel: basename(resolved), source: 'explicit' };
  }

  const { byId, list } = loadProjectsMap(productRoots);
  const pickProject = (pid, source) => {
    const fp = pid && byId.get(pid)?.folderPaths?.[0];
    return fp && existsSync(fp) ? { workspacePath: fp, workspaceLabel: basename(fp), source } : null;
  };

  const fromPid = pickProject(String(projectId || '').trim(), 'project_id');
  if (fromPid) return fromPid;

  const cid = String(convId || '').trim();
  if (cid) {
    const fromDb = readConvWorkspaceFromLocalDb(cid, byId, productRoots);
    if (fromDb) return { workspacePath: fromDb, workspaceLabel: basename(fromDb), source: 'conversation_db' };
    const official = await callConvService('GetConversation', { conversationId: cid }, 2000);
    const fromSvc = pickProject(String(official?.conversation?.metadata?.projectId || official?.metadata?.projectId || '').trim(), 'conversation_service');
    if (fromSvc) return fromSvc;
  }

  const hint = String(workspaceHint || '').trim();
  if (hint && !/^(全局对话|Outside of Project|Antigravity)$/i.test(hint)) {
    const lowerHint = hint.toLowerCase();
    for (const p of list) {
      if (p.isSidecar || !p.folderPaths.length) continue;
      const fp = p.folderPaths[0];
      if (p.name.toLowerCase() === lowerHint || basename(fp).toLowerCase() === lowerHint || fp.replace(/\\/g, '/').toLowerCase().endsWith('/' + lowerHint)) {
        return { workspacePath: fp, workspaceLabel: basename(fp), source: 'ui_hint' };
      }
    }
  }

  if (allowRecentFallback) {
    const recent = await callConvService('ListConversations', { pageSize: 8, includeArchived: false }, 2000);
    for (const c of (Array.isArray(recent?.conversations) ? recent.conversations : [])) {
      const fromRecent = pickProject(String(c?.metadata?.projectId || '').trim(), 'recent_conversation');
      if (fromRecent) return fromRecent;
      if (c?.id) {
        const fp = readConvWorkspaceFromLocalDb(c.id, byId, productRoots);
        if (fp) return { workspacePath: fp, workspaceLabel: basename(fp), source: 'recent_db' };
      }
    }
  }

  return { workspacePath: '', workspaceLabel: '全局对话', source: 'none' };
}

// ---------------- Bounded Caches, Stack, Symbols & Relevance Scanner ----------------

const MAX_CACHE_ENTRIES = 12;
const workspaceIndexCache = new Map(); // wsPath -> { at, treeLines, allFiles, techStack, projectRules, testCommand }
const gitDirtyCache = new Map(); // wsPath -> { at, files }

function setBoundedCache(map, key, value) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > MAX_CACHE_ENTRIES) {
    map.delete(map.keys().next().value);
  }
}

/** Bounded prefix read: avoids loading huge files into heap just to inspect the header. */
function readTextHead(filePath, maxBytes = 2048) {
  let fd = null;
  try {
    fd = openSync(filePath, 'r');
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 1024 * 1024) return '';
    const size = Math.min(st.size, maxBytes);
    if (size <= 0) return '';
    const buf = Buffer.allocUnsafe(size);
    const bytesRead = readSync(fd, buf, 0, size, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) try { closeSync(fd); } catch {}
  }
}

function detectTechStackAndRules(wsPath) {
  const stack = [];
  let testCommand = '';
  const pkgRaw = readTextHead(join(wsPath, 'package.json'), 8192);
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw);
      const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
      const notable = deps.filter(d => /^(react|vue|svelte|next|nuxt|vite|typescript|tailwindcss|express|fastify|koa|electron|vitest|jest|playwright|prisma|drizzle-orm)$/i.test(d));
      const scripts = Object.keys(pkg.scripts || {}).slice(0, 6);
      stack.push(`Node.js${pkg.type === 'module' ? ' (ESM)' : ''}${notable.length ? ': ' + notable.join(', ') : ''}${scripts.length ? ` [scripts: ${scripts.join(', ')}]` : ''}`);
      if (pkg.scripts?.test && !/no test specified/i.test(pkg.scripts.test)) testCommand = 'npm test';
      else if (pkg.scripts?.check) testCommand = 'npm run check';
    } catch {
      stack.push('Node.js (package.json)');
    }
  }
  if (existsSync(join(wsPath, 'tsconfig.json'))) stack.push('TypeScript');
  if (existsSync(join(wsPath, 'pyproject.toml')) || existsSync(join(wsPath, 'requirements.txt'))) {
    stack.push('Python');
    if (!testCommand) testCommand = 'pytest';
  }
  if (existsSync(join(wsPath, 'Cargo.toml'))) {
    stack.push('Rust (Cargo)');
    if (!testCommand) testCommand = 'cargo test';
  }
  if (existsSync(join(wsPath, 'go.mod'))) {
    stack.push('Go');
    if (!testCommand) testCommand = 'go test ./...';
  }
  if (existsSync(join(wsPath, 'pom.xml')) || existsSync(join(wsPath, 'build.gradle'))) stack.push('Java / JVM');

  const pluginRaw = readTextHead(join(wsPath, 'plugin.json'), 3072);
  if (pluginRaw) {
    try {
      const pm = JSON.parse(pluginRaw);
      if (pm.name) stack.push(`Antigravity Plugin (${pm.name})`);
    } catch {}
  }

  let rulesSnippet = '';
  for (const rf of ['AGENTS.md', 'GEMINI.md', '.agents/rules/AGENTS.md', 'CLAUDE.md']) {
    const txt = readTextHead(join(wsPath, rf), 1024).trim();
    if (txt) {
      rulesSnippet = `[${rf}] ` + txt.replace(/\r?\n+/g, ' ').slice(0, 420);
      break;
    }
  }

  return {
    techStack: stack.join(' · ') || '通用代码/文档工作区',
    projectRules: rulesSnippet,
    testCommand,
  };
}

const SUBPROJECT_MARKERS = new Set(['package.json', 'plugin.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'pom.xml']);

function scanDirectoryIndex(wsPath) {
  const now = Date.now();
  const cached = workspaceIndexCache.get(wsPath);
  if (cached && now - cached.at < 8000) return cached;

  const treeLines = [];
  const allFiles = [];
  const subProjectDirs = [];
  let topEntries = [];
  try {
    topEntries = readdirSync(wsPath, { withFileTypes: true })
      .filter(d => !IGNORED_DIRS.has(d.name) && !d.name.startsWith('.DS_Store'))
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  } catch {
    return { at: now, treeLines: [], allFiles: [], techStack: '', projectRules: '', testCommand: '' };
  }

  const walk = (dir, depth, relPrefix) => {
    if (depth > 4 || allFiles.length >= 450) return;
    let items = [];
    try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (depth === 1) {
      let hasMarker = false;
      for (const it of items) {
        if (!hasMarker && it.isFile() && SUBPROJECT_MARKERS.has(it.name)) {
          hasMarker = true;
          break;
        }
      }
      if (hasMarker && subProjectDirs.length < 6) subProjectDirs.push(relPrefix);
    }
    for (const it of items) {
      if (allFiles.length >= 450) break;
      if (IGNORED_DIRS.has(it.name)) continue;
      const full = join(dir, it.name);
      const rel = relPrefix ? `${relPrefix}/${it.name}` : it.name;
      if (it.isDirectory()) walk(full, depth + 1, rel);
      else if (it.isFile()) {
        const ext = extname(it.name).toLowerCase();
        if (IGNORED_EXTS.has(ext) || IGNORED_BASENAMES.has(it.name.toLowerCase())) continue;
        allFiles.push(rel);
      }
    }
  };

  for (let i = 0; i < topEntries.length; i++) {
    const entry = topEntries[i];
    const full = join(wsPath, entry.name);
    if (entry.isDirectory()) {
      let subNames = [];
      let subEntries = [];
      try { subEntries = readdirSync(full, { withFileTypes: true }).filter(s => !IGNORED_DIRS.has(s.name)); } catch {}
      if (i < 32) {
        subNames = subEntries.slice(0, 8).map(s => (s.isDirectory() ? `${s.name}/` : s.name));
        if (subEntries.length > 8) subNames.push(`+${subEntries.length - 8}`);
        treeLines.push(`${entry.name}/${subNames.length ? ` (${subNames.join(', ')})` : ''}`);
      }
      let hasMarker = false;
      for (const s of subEntries) {
        if (allFiles.length < 450) {
          const sFull = join(full, s.name);
          const sRel = `${entry.name}/${s.name}`;
          if (s.isDirectory()) walk(sFull, 2, sRel);
          else if (s.isFile()) {
            if (!hasMarker && SUBPROJECT_MARKERS.has(s.name)) hasMarker = true;
            const ext = extname(s.name).toLowerCase();
            if (!IGNORED_EXTS.has(ext) && !IGNORED_BASENAMES.has(s.name.toLowerCase())) allFiles.push(sRel);
          }
        } else if (!hasMarker && s.isFile() && SUBPROJECT_MARKERS.has(s.name)) {
          hasMarker = true;
        }
      }
      if (hasMarker && subProjectDirs.length < 6) subProjectDirs.push(entry.name);
    } else if (entry.isFile()) {
      if (i < 32) treeLines.push(entry.name);
      const ext = extname(entry.name).toLowerCase();
      if (!IGNORED_EXTS.has(ext) && !IGNORED_BASENAMES.has(entry.name.toLowerCase())) allFiles.push(entry.name);
    }
  }

  let { techStack, projectRules, testCommand } = detectTechStackAndRules(wsPath);
  const subProjects = [];
  for (const dirName of subProjectDirs) {
    const info = detectTechStackAndRules(join(wsPath, dirName));
    subProjects.push(`${dirName}/ [${info.techStack}]`);
    if (!projectRules && info.projectRules) projectRules = `${dirName}/${info.projectRules}`;
    if (!testCommand && info.testCommand) testCommand = info.testCommand;
  }
  if (subProjects.length) {
    const rootGeneric = techStack === '通用代码/文档工作区';
    techStack = `${rootGeneric ? '多项目工作区' : techStack}；子项目: ${subProjects.join('；')}`;
  }
  const record = { at: now, treeLines, allFiles, techStack, projectRules, testCommand, subProjectDirs };
  setBoundedCache(workspaceIndexCache, wsPath, record);
  return record;
}

const GIT_SAFE_ARGS = ['-c', 'core.quotepath=false', '-c', 'safe.directory=*'];

function runGitArgs(cwd, args, timeoutMs = 900) {
  return new Promise(resolvePromise => {
    execFile('git', [...GIT_SAFE_ARGS, ...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    }, (err, stdout) => {
      resolvePromise(err ? '' : String(stdout || ''));
    });
  });
}

function findAncestorGitRoot(dir) {
  let cur = resolve(dir);
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(cur, '.git'))) return cur;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return '';
}

function discoverGitTargets(wsPath, subProjectDirs = []) {
  const ancestor = findAncestorGitRoot(wsPath);
  if (ancestor) {
    const rel = relative(ancestor, wsPath).replace(/\\/g, '/');
    return [{ root: ancestor, wsPrefix: '', subPrefix: rel && rel !== '.' ? `${rel}/` : '', label: basename(ancestor) }];
  }
  const seen = new Set();
  const targets = [];
  const pushChild = name => {
    if (!name || seen.has(name)) return;
    const full = join(wsPath, name);
    if (existsSync(join(full, '.git'))) {
      seen.add(name);
      targets.push({ root: full, wsPrefix: `${name}/`, subPrefix: '', label: name });
    }
  };
  for (const d of subProjectDirs) pushChild(d);
  if (targets.length < 6) {
    try {
      for (const it of readdirSync(wsPath, { withFileTypes: true })) {
        if (targets.length >= 6) break;
        if (it.isDirectory() && !IGNORED_DIRS.has(it.name)) pushChild(it.name);
      }
    } catch {}
  }
  return targets;
}

function parseGitStatusZ(raw) {
  const tokens = String(raw || '').split('\0');
  let branch = '';
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    if (tok.startsWith('## ')) {
      const b = tok.slice(3).split('...')[0].trim();
      branch = b.replace(/^No commits yet on\s+/i, '').replace(/\s+\[.*\]$/, '');
      continue;
    }
    if (tok.length < 4) continue;
    const xy = tok.slice(0, 2);
    const code = xy === '??' ? '?' : (xy[0] !== ' ' ? xy[0] : xy[1]);
    const path = tok.slice(3).replace(/\\/g, '/');
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      i++; // git status -z emits newPath\0oldPath\0 for renames/copies
    }
    if (path) entries.push({ path, status: code });
  }
  return { branch, entries };
}

function normalizeNumstatPath(rawPath) {
  return String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\{[^}]*?\s*=>\s*([^}]*)\}/g, '$1')
    .replace(/^.*\s=>\s/, '')
    .replace(/\/+/g, '/');
}

function parseGitNumstat(raw) {
  const stats = new Map();
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const added = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
    const deleted = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
    const p = normalizeNumstatPath(parts.slice(2).join('\t'));
    if (p) stats.set(p, { added, deleted });
  }
  return stats;
}

function mapRepoRelToWs(repoRelPath, wsPrefix, subPrefix) {
  const clean = repoRelPath.replace(/\\/g, '/');
  if (subPrefix) {
    if (clean.startsWith(subPrefix)) return clean.slice(subPrefix.length);
    return clean;
  }
  return wsPrefix ? `${wsPrefix}${clean}` : clean;
}

async function readSingleRepoGit(target, timeoutMs = 900) {
  const scopeArgs = target.subPrefix ? ['--', target.subPrefix.replace(/\/$/, '')] : [];
  const [statusRaw, diffRaw, logRaw] = await Promise.all([
    runGitArgs(target.root, ['status', '--porcelain=v1', '-z', '-b', '-u', ...scopeArgs], timeoutMs),
    runGitArgs(target.root, ['diff', '--numstat', 'HEAD', ...scopeArgs], timeoutMs),
    runGitArgs(target.root, ['log', '-n', '3', '--pretty=format:%s'], Math.min(timeoutMs, 650)),
  ]);
  const { branch, entries } = parseGitStatusZ(statusRaw);
  const statsMap = parseGitNumstat(diffRaw);
  const dirty = entries.slice(0, 12).map(e => {
    const st = statsMap.get(e.path);
    return {
      path: mapRepoRelToWs(e.path, target.wsPrefix, target.subPrefix),
      status: e.status,
      added: st?.added || 0,
      deleted: st?.deleted || 0,
    };
  });
  const recentCommits = String(logRaw || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 3);
  return { name: target.label, branch, dirty, recentCommits };
}

async function readGitContext(wsPath, subProjectDirs = [], timeoutMs = 900) {
  const cached = gitDirtyCache.get(wsPath);
  if (cached && Date.now() - cached.at < 2500) return cached.data;
  const targets = discoverGitTargets(wsPath, subProjectDirs);
  if (!targets.length) return { dirtyFiles: [], repos: [] };

  const repos = (await Promise.all(targets.map(t => readSingleRepoGit(t, timeoutMs))))
    .filter(r => r.branch || r.dirty.length || r.recentCommits.length);
  const dirtyFiles = [];
  const seen = new Set();
  for (const r of repos) {
    for (const d of r.dirty) {
      if (!seen.has(d.path)) {
        seen.add(d.path);
        dirtyFiles.push(d.path);
        if (dirtyFiles.length >= 16) break;
      }
    }
    if (dirtyFiles.length >= 16) break;
  }
  const data = { dirtyFiles, repos };
  setBoundedCache(gitDirtyCache, wsPath, { at: Date.now(), data });
  return data;
}

const EXT_NOISE_TOKENS = new Set(['mjs', 'cjs', 'jsx', 'tsx', 'json', 'yaml', 'yml', 'toml', 'html', 'css', 'scss', 'md', 'txt', 'py', 'go', 'rs', 'ts', 'js', 'java', 'ps1', 'sh']);

export function extractFileSymbols(wsPath, relPaths, maxFiles = 2) {
  const out = [];
  for (const rel of (relPaths || [])) {
    if (out.length >= maxFiles) break;
    if (!/\.(m?js|cjs|ts|tsx|jsx|py|go|rs|java|cs)$/i.test(rel)) continue;
    const rawHead = readTextHead(join(wsPath, rel), 8192);
    if (!rawHead) continue;
    // Drop possibly truncated trailing line when hitting the 8KB prefix boundary so symbols like `splitL` never appear.
    const head = (Buffer.byteLength(rawHead) >= 8100 && rawHead.includes('\n'))
      ? rawHead.slice(0, rawHead.lastIndexOf('\n'))
      : rawHead;
    const syms = [];
    const seen = new Set();
    const re = /^(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const)\s+|(?:async\s+)?function\s+|def\s+|class\s+|pub\s+(?:async\s+)?fn\s+|func\s+)([a-zA-Z_$][\w$]*)/gm;
    for (const m of head.matchAll(re)) {
      if (m[1] && !seen.has(m[1])) {
        seen.add(m[1]);
        syms.push(m[1]);
        if (syms.length >= 8) break;
      }
    }
    if (syms.length) out.push({ file: rel, symbols: syms });
  }
  return out;
}

export function matchRelevantFiles(allFiles, rawPrompt, gitDirtyFiles = [], maxHits = 8) {
  if (!Array.isArray(allFiles) || !allFiles.length) return [];
  const text = String(rawPrompt || '');
  const lowerPrompt = text.toLowerCase();

  const rawTokens = new Set();
  for (const m of text.matchAll(/[a-zA-Z0-9_./\\-]{2,}/g)) {
    const tok = m[0].replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (tok.length >= 2 && !EXT_NOISE_TOKENS.has(tok)) rawTokens.add(tok);
    for (const part of tok.split(/[/_.-]+/)) {
      if (part.length >= 3 && !EXT_NOISE_TOKENS.has(part)) rawTokens.add(part);
    }
  }

  const hintTokens = new Set();
  for (const [re, words] of CN_KEYWORD_HINTS) {
    if (re.test(text)) for (const w of words) hintTokens.add(w);
  }

  const dirtySet = new Set((gitDirtyFiles || []).map(f => f.toLowerCase()));
  const wantsDocsOrMeta = /readme|changelog|license|markdown|plugin\.json|package\.json|文档|说明|手册|更新日志/i.test(text);
  const wantsGitFocus = /刚刚|刚才|改动|修改|未提交|暂存|diff|git|变更|最近改/i.test(text);
  const scored = [];

  for (const file of allFiles) {
    const lf = file.toLowerCase();
    const base = basename(lf);
    const stem = base.replace(/\.[^.]+$/, '');
    const isDocOrMeta = /\.(md|txt|rst)$/i.test(lf) || /^(readme|changelog|license|contributing)/i.test(base) || /^(plugin|package)\.json$/i.test(base);
    let score = 0;

    if (lowerPrompt.includes(lf)) score += 30;
    if (base.length >= 4 && lowerPrompt.includes(base)) score += 22;
    if (stem.length >= 3 && rawTokens.has(stem)) score += 16;

    for (const tok of rawTokens) {
      if (tok.length < 3) continue;
      if (base.includes(tok)) score += 6;
      else if (lf.includes(tok)) score += 5;
    }
    let hintScore = 0;
    for (const ht of hintTokens) {
      if (stem === ht || stem.includes(ht)) hintScore += 4;
      else if (lf.includes(`/${ht}/`) || lf.startsWith(`${ht}/`)) hintScore += 2.5;
    }
    score += Math.min(hintScore, 8);
    if (!wantsDocsOrMeta && isDocOrMeta && score > 0) score *= 0.45;
    if (dirtySet.has(lf)) {
      if (!isDocOrMeta) score += wantsGitFocus ? 6 : 3.5;
      else if (wantsDocsOrMeta || score >= 4) score += 2;
    }

    if (score >= 3.5) scored.push({ file, score });
  }

  scored.sort((a, b) => b.score - a.score || a.file.length - b.file.length);
  return scored.slice(0, maxHits).map(x => x.file);
}

export async function listProjectConversationIds({ projectId = '', limit = 6, timeoutMs = 1500 } = {}) {
  const pid = String(projectId || '').trim();
  if (!pid) return [];
  const res = await callConvService('ListConversations', { pageSize: 20, includeArchived: false }, timeoutMs);
  const out = [];
  for (const c of (Array.isArray(res?.conversations) ? res.conversations : [])) {
    const cid = String(c?.id || '').trim();
    if (cid && String(c?.metadata?.projectId || '').trim() === pid) {
      out.push(cid);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export async function collectEnhancementContext({
  rawPrompt = '',
  convId = '',
  workspaceHint = '',
  projectId = '',
  explicitWorkspace = '',
  includeWorkspaceContext = true,
  includeRecentTurns = true,
  allowRecentFallback = false,
  productRoots = getProductRoots(),
} = {}) {
  let turnsConvId = String(convId || '').trim();
  let turnsSource = turnsConvId ? 'active' : 'none';
  let recentTurns = includeRecentTurns && turnsConvId ? readRecentConversationTurns(turnsConvId, 4, productRoots) : [];
  if (includeRecentTurns && !recentTurns.length && projectId) {
    for (const candidate of await listProjectConversationIds({ projectId })) {
      if (candidate === turnsConvId) continue;
      const turns = readRecentConversationTurns(candidate, 4, productRoots);
      if (turns.length) {
        recentTurns = turns;
        turnsConvId = candidate;
        turnsSource = 'project_recent';
        break;
      }
    }
  }

  const baseEmpty = (workspaceLabel, source) => ({
    hasWorkspace: false, workspacePath: '', workspaceLabel, source,
    techStack: '', treeLines: [], matchedFiles: [], gitDirtyFiles: [], git: { repos: [] },
    projectRules: '', testCommand: '', fileSymbols: [],
    recentTurns, recentTurnsSource: turnsSource, totalIndexedFiles: 0,
  });

  if (!includeWorkspaceContext) return baseEmpty('全局对话 (已关闭工作区感知)', 'disabled');

  const ws = await resolveWorkspaceForSession({ convId, workspaceHint, projectId, explicitWorkspace, productRoots, allowRecentFallback });
  if (!ws.workspacePath || !existsSync(ws.workspacePath)) return baseEmpty('全局对话', ws.source);

  const idx = scanDirectoryIndex(ws.workspacePath);
  const git = await readGitContext(ws.workspacePath, idx.subProjectDirs);
  const gitDirtyFiles = git.dirtyFiles;
  const matchedFiles = matchRelevantFiles(idx.allFiles, rawPrompt, gitDirtyFiles, 8);
  const symbolCandidates = [...new Set([...matchedFiles, ...gitDirtyFiles])];
  const fileSymbols = extractFileSymbols(ws.workspacePath, symbolCandidates, 3);

  return {
    hasWorkspace: true,
    workspacePath: ws.workspacePath,
    workspaceLabel: ws.workspaceLabel,
    source: ws.source,
    techStack: idx.techStack,
    treeLines: idx.treeLines,
    matchedFiles,
    gitDirtyFiles,
    git: { repos: git.repos },
    projectRules: idx.projectRules,
    testCommand: idx.testCommand,
    fileSymbols,
    recentTurns,
    recentTurnsSource: turnsSource,
    totalIndexedFiles: idx.allFiles.length,
  };
}

export function formatContextBlockForLlm(ctx) {
  if (!ctx) return '';
  const lines = [];
  if (ctx.hasWorkspace) {
    lines.push(`- 当前工作区路径: \`${ctx.workspacePath}\` (${ctx.workspaceLabel})`);
    if (ctx.techStack) lines.push(`- 识别到的技术栈: ${ctx.techStack}`);
    if (ctx.testCommand) lines.push(`- 项目验证/测试命令: \`${ctx.testCommand}\``);
    if (ctx.treeLines?.length) lines.push(`- 顶层目录结构概览:\n  ${ctx.treeLines.slice(0, 20).join('\n  ')}`);
    if (ctx.matchedFiles?.length) {
      lines.push(`- 与用户草稿高相关的真实工作区文件路径 (仅引用确实相关的路径，切勿捏造不存在的路径):\n  ${ctx.matchedFiles.map(f => `\`${f}\``).join(', ')}`);
    }
    if (ctx.fileSymbols?.length) {
      lines.push(`- 关键文件导出/顶层符号摘要: ${ctx.fileSymbols.map(s => `\`${s.file}\` (${s.symbols.join(', ')})`).join('；')}`);
    }
    if (ctx.git?.repos?.length) {
      const repoNotes = [];
      for (const r of ctx.git.repos.slice(0, 4)) {
        const prefix = ctx.git.repos.length > 1 ? `${r.name}` : '';
        const head = [prefix, r.branch ? `(${r.branch})` : ''].filter(Boolean).join('');
        const changes = r.dirty.slice(0, 8).map(d => {
          const stat = (d.added || d.deleted) ? ` +${d.added}/-${d.deleted}` : '';
          return `\`${d.path}\`[${d.status}${stat}]`;
        }).join(', ');
        const commits = r.recentCommits?.length ? `；最近提交: ${r.recentCommits.slice(0, 2).join(' | ')}` : '';
        repoNotes.push(`${head ? head + ': ' : ''}${changes || '工作区干净'}${commits}`);
      }
      lines.push(`- Git 仓库动态: ${repoNotes.join(' ； ')}`);
    } else if (ctx.gitDirtyFiles?.length) {
      lines.push(`- 当前 Git 未提交变更文件: ${ctx.gitDirtyFiles.map(f => `\`${f}\``).join(', ')}`);
    }
    if (ctx.projectRules) lines.push(`- 工作区规范摘要: ${ctx.projectRules}`);
  } else {
    lines.push('- 当前处于通用全局对话（未绑定特定本地项目目录）');
  }

  if (ctx.recentTurns?.length) {
    lines.push('- 当前对话最近上下文摘要（用于消解“刚才那个/上面的”等指代，勿重复已完成内容）:');
    for (const t of ctx.recentTurns) {
      lines.push(`  - [${t.role === 'user' ? '用户前序消息' : '助手前序回复'}]: ${t.text}`);
    }
  }
  return lines.join('\n');
}
