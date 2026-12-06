import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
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
    const existing = String(process.env[key] || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const merged = [...new Set([...existing, ...mustHave])];
    process.env[key] = merged.join(',');
  }
}

export function loopbackHttpJson(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 4000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      rejectPromise(err);
      return;
    }
    const payload = body == null
      ? null
      : (typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));

    const reqHeaders = { ...headers };
    if (payload != null && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: reqHeaders,
        agent: false,
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = raw ? JSON.parse(raw) : null;
          } catch {}
          resolvePromise({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode || 0,
            raw,
            data,
          });
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Loopback request timeout (${timeoutMs}ms)`));
    });
    req.on('error', err => rejectPromise(err));
    if (payload != null) req.write(payload);
    req.end();
  });
}

export function fileUriToPath(uri) {
  const s = String(uri || '').trim();
  if (!s) return '';
  if (!/^file:\/\//i.test(s)) {
    return existsSync(s) ? resolve(s) : s;
  }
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
  const push = d => {
    if (d && !out.includes(d)) out.push(d);
  };
  if (dataDir) {
    const root = resolve(dataDir);
    for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir) === 'sidecar_data') {
        push(dirname(dir));
        break;
      }
    }
    push(root);
  }
  for (const d of defaults) push(d);
  return out;
}

// ---------------- Lightweight Protobuf Reader for SQLite Conversation DB ----------------

function decodeVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  let i = pos;
  while (i < buf.length) {
    const b = BigInt(buf[i]);
    i++;
    result |= (b & 0x7fn) << shift;
    if ((b & 0x80n) === 0n) {
      return [Number(result), i];
    }
    shift += 7n;
    if (shift > 63n) break;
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
    try {
      [tag, pos] = decodeVarint(u8, pos);
    } catch {
      break;
    }
    const fieldNo = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNo <= 0) break;
    if (wireType === 0) {
      try {
        const [val, next] = decodeVarint(u8, pos);
        pos = next;
        out.push([fieldNo, wireType, val]);
      } catch {
        break;
      }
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
      } catch {
        break;
      }
    } else if (wireType === 5) {
      if (pos + 4 > u8.length) break;
      out.push([fieldNo, wireType, u8.subarray(pos, pos + 4)]);
      pos += 4;
    } else {
      break;
    }
  }
  return out;
}

function safeUtf8(buf) {
  try {
    return Buffer.from(buf).toString('utf8');
  } catch {
    return '';
  }
}

export function extractUserTextFromStepPayload(payload) {
  for (const [fn, wt, v] of parsePbFields(payload)) {
    if (fn === 19 && wt === 2) {
      let f2 = '';
      let f3 = '';
      for (const [sfn, swt, sv] of parsePbFields(v)) {
        if (sfn === 2 && swt === 2 && !f2) f2 = safeUtf8(sv);
        else if (sfn === 3 && swt === 2 && !f3) {
          for (const [ssfn, sswt, ssv] of parsePbFields(sv)) {
            if (ssfn === 1 && sswt === 2) {
              f3 = safeUtf8(ssv);
              break;
            }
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

export function extractLatestAssistantReply(convId, productRoots = getProductRoots()) {
  const dbPath = findConversationDbPath(convId, productRoots);
  if (!dbPath) return '';
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT idx, step_type, step_payload FROM steps WHERE step_type = 15 ORDER BY idx DESC LIMIT 5').all();
    for (const row of rows) {
      if (!row?.step_payload) continue;
      const txt = extractAssistantTextFromStepPayload(row.step_payload);
      if (txt) return txt;
    }
  } catch {}
  finally {
    try { db?.close(); } catch {}
  }
  return '';
}

/**
 * A failed ephemeral run never produces a step_type=15 assistant message; the upstream
 * error is written into a sibling step instead. Surface it so the caller can report the
 * real cause (quota / rate limit / permission) instead of a bogus "timeout".
 */
const RUN_ERROR_HINTS = [
  [/credits balance is too low|INSUFFICIENT_[A-Z0-9_]+/i, '该模型通道额度已用尽，请切换其它模型或改用自定义 API'],
  [/RESOURCE_EXHAUSTED|HTTP 429|"code"\s*:\s*429/i, '模型调用被限流或额度不足 (429)，请切换其它模型或改用自定义 API'],
  [/PERMISSION_DENIED|"code"\s*:\s*403/i, '当前账号无权调用该模型，请切换其它模型'],
  [/unknown model/i, '该模型 ID 在当前版本不可用，请刷新模型列表后重选'],
];

export function extractRunError(convId, productRoots = getProductRoots()) {
  const dbPath = findConversationDbPath(convId, productRoots);
  if (!dbPath) return '';
  let db;
  let blob = '';
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT step_payload FROM steps WHERE step_type NOT IN (14, 15) ORDER BY idx DESC LIMIT 6').all();
    for (const row of rows) {
      if (row?.step_payload) blob += `${Buffer.from(row.step_payload).toString('utf8')}\n`;
    }
  } catch {
    return '';
  } finally {
    try { db?.close(); } catch {}
  }
  if (!blob) return '';
  const clean = blob.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, ' ');
  for (const [re, msg] of RUN_ERROR_HINTS) {
    if (re.test(clean)) return msg;
  }
  const jsonMsg = /"message"\s*:\s*"([^"]{6,240})"/.exec(clean);
  return jsonMsg ? jsonMsg[1].replace(/\s+/g, ' ').trim() : '';
}

export function readRecentConversationTurns(convId, maxTurns = 4, productRoots = getProductRoots()) {
  const dbPath = findConversationDbPath(convId, productRoots);
  if (!dbPath) return [];
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT idx, step_type, step_payload FROM steps WHERE step_type IN (14, 15) ORDER BY idx DESC LIMIT 10').all();
    const items = [];
    for (const row of rows) {
      if (!row?.step_payload) continue;
      if (row.step_type === 14) {
        const txt = extractUserTextFromStepPayload(row.step_payload);
        if (txt) items.push({ role: 'user', text: txt.replace(/\s+/g, ' ').slice(0, 260) });
      } else if (row.step_type === 15) {
        const txt = extractAssistantTextFromStepPayload(row.step_payload);
        if (txt) items.push({ role: 'assistant', text: txt.replace(/\s+/g, ' ').slice(0, 260) });
      }
      if (items.length >= maxTurns) break;
    }
    return items.reverse();
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch {}
  }
}

// ---------------- Project & Active Workspace Discovery ----------------

// Antigravity 2.3x moved the project registry to ~/.gemini/config/projects while older
// builds kept it under each product root. Probe both so resolution keeps working after
// the storage layout changes.
function getProjectDirs(productRoots = getProductRoots()) {
  const dirs = [];
  const push = d => {
    if (d && !dirs.includes(d)) dirs.push(d);
  };
  push(join(homedir(), '.gemini', 'config', 'projects'));
  for (const root of productRoots) push(join(root, 'projects'));
  return dirs;
}

// conversation_summaries.db sits at the product root on current builds and under
// conversations/ on older ones.
function getSummaryDbPaths(root) {
  return [join(root, 'conversation_summaries.db'), join(root, 'conversations', 'conversation_summaries.db')];
}

function loadProjectsMap(productRoots = getProductRoots()) {
  const byId = new Map();
  const list = [];
  for (const pDir of getProjectDirs(productRoots)) {
    if (!existsSync(pDir)) continue;
    let files = [];
    try {
      files = readdirSync(pDir).filter(f => f.endsWith('.json'));
    } catch {
      continue;
    }
    for (const f of files) {
      try {
        const data = JSON.parse(readFileSync(join(pDir, f), 'utf8'));
        const id = String(data.id || f.replace(/\.json$/i, '')).trim();
        if (!id || byId.has(id)) continue;
        const resources = data?.projectResources?.resources || [];
        const folderPaths = [];
        for (const r of resources) {
          const uri = r?.folderUri || r?.gitFolder?.folderUri || '';
          const fp = fileUriToPath(uri);
          if (fp && existsSync(fp)) folderPaths.push(fp);
        }
        const entry = {
          id,
          name: String(data.name || id).trim(),
          folderPaths,
          isSidecar: Boolean(data.sidecar),
        };
        byId.set(id, entry);
        list.push(entry);
      } catch {}
    }
  }
  return { byId, list };
}

function readConvWorkspaceFromLocalDb(convId, projectsById, productRoots = getProductRoots()) {
  const cid = String(convId || '').trim();
  if (!cid) return '';

  // 1. Check conversation_summaries.db
  for (const root of productRoots) {
    for (const sumDb of getSummaryDbPaths(root)) {
      if (!existsSync(sumDb)) continue;
      let db;
      try {
        db = new DatabaseSync(sumDb, { readOnly: true });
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
        if (row?.project_id && projectsById.has(String(row.project_id))) {
          const p = projectsById.get(String(row.project_id));
          if (p?.folderPaths?.[0]) return p.folderPaths[0];
        }
      } catch {}
      finally {
        try { db?.close(); } catch {}
      }
    }
  }

  // 2. Check <convId>.db trajectory_metadata_blob
  const dbPath = findConversationDbPath(cid, productRoots);
  if (dbPath) {
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main' LIMIT 1").get();
      if (row?.data) {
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
        if (projectId && projectsById.has(projectId)) {
          const p = projectsById.get(projectId);
          if (p?.folderPaths?.[0]) return p.folderPaths[0];
        }
      }
    } catch {}
    finally {
      try { db?.close(); } catch {}
    }
  }
  return '';
}

async function callConvService(method, body = {}, timeoutMs = 2500) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) return null;
  try {
    const res = await loopbackHttpJson(`http://${addr}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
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
  const cid = String(convId || '').trim();

  // 0. 当前选中的项目（客户端 URL ?project=<id>）最权威：它就是用户眼前这个项目
  const pid = String(projectId || '').trim();
  if (pid && byId.has(pid) && byId.get(pid).folderPaths?.[0]) {
    const fp = byId.get(pid).folderPaths[0];
    if (existsSync(fp)) {
      return { workspacePath: fp, workspaceLabel: basename(fp), source: 'project_id' };
    }
  }

  // 1. Resolve from active conversation DB / summaries
  if (cid) {
    const fromDb = readConvWorkspaceFromLocalDb(cid, byId, productRoots);
    if (fromDb) {
      return { workspacePath: fromDb, workspaceLabel: basename(fromDb), source: 'conversation_db' };
    }
    const official = await callConvService('GetConversation', { conversationId: cid }, 2000);
    const convPid = String(official?.conversation?.metadata?.projectId || official?.metadata?.projectId || '').trim();
    if (convPid && byId.has(convPid) && byId.get(convPid).folderPaths[0]) {
      const fp = byId.get(convPid).folderPaths[0];
      return { workspacePath: fp, workspaceLabel: basename(fp), source: 'conversation_service' };
    }
  }

  // 2. Match DOM workspaceHint (e.g. window title "Title - <ProjectName>" on new unsent conversation)
  const hint = String(workspaceHint || '').trim();
  if (hint && !/^(全局对话|Outside of Project|Antigravity)$/i.test(hint)) {
    const lowerHint = hint.toLowerCase();
    for (const p of list) {
      if (p.isSidecar || !p.folderPaths.length) continue;
      if (
        p.name.toLowerCase() === lowerHint
        || basename(p.folderPaths[0]).toLowerCase() === lowerHint
        || p.folderPaths[0].replace(/\\/g, '/').toLowerCase().endsWith('/' + lowerHint)
      ) {
        return { workspacePath: p.folderPaths[0], workspaceLabel: basename(p.folderPaths[0]), source: 'ui_hint' };
      }
    }
  }

  // 3. Fallback: most recent non-archived conversation. This is a guess — it silently borrows
  // another project's workspace, so it is opt-in (CLI) and never used for UI-triggered enhances.
  if (allowRecentFallback) {
    const recent = await callConvService('ListConversations', { pageSize: 8, includeArchived: false }, 2000);
    const convs = Array.isArray(recent?.conversations) ? recent.conversations : [];
    for (const c of convs) {
      const rpid = String(c?.metadata?.projectId || '').trim();
      if (rpid && byId.has(rpid) && byId.get(rpid).folderPaths[0]) {
        const fp = byId.get(rpid).folderPaths[0];
        return { workspacePath: fp, workspaceLabel: basename(fp), source: 'recent_conversation' };
      }
      if (c?.id) {
        const fp = readConvWorkspaceFromLocalDb(c.id, byId, productRoots);
        if (fp) {
          return { workspacePath: fp, workspaceLabel: basename(fp), source: 'recent_db' };
        }
      }
    }
  }

  return { workspacePath: '', workspaceLabel: '全局对话', source: 'none' };
}

// ---------------- Fast Workspace File Tree, Stack & Relevance Scanner ----------------

const workspaceIndexCache = new Map(); // workspacePath -> { at, treeLines, allFiles, techStack, projectRules }

function readTextHead(filePath, maxChars = 1500) {
  try {
    if (!existsSync(filePath)) return '';
    const st = statSync(filePath);
    if (!st.isFile() || st.size > 512 * 1024) return '';
    return readFileSync(filePath, 'utf8').slice(0, maxChars);
  } catch {
    return '';
  }
}

function detectTechStackAndRules(wsPath) {
  const stack = [];
  const pkgRaw = readTextHead(join(wsPath, 'package.json'), 8000);
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw);
      const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
      const notable = deps.filter(d => /^(react|vue|svelte|next|nuxt|vite|typescript|tailwindcss|express|fastify|koa|electron|vitest|jest|playwright|prisma|drizzle-orm)$/i.test(d));
      const scripts = Object.keys(pkg.scripts || {}).slice(0, 6);
      stack.push(`Node.js${pkg.type === 'module' ? ' (ESM)' : ''}${notable.length ? ': ' + notable.join(', ') : ''}${scripts.length ? ` [scripts: ${scripts.join(', ')}]` : ''}`);
    } catch {
      stack.push('Node.js (package.json)');
    }
  }
  if (existsSync(join(wsPath, 'tsconfig.json'))) stack.push('TypeScript');
  if (existsSync(join(wsPath, 'pyproject.toml')) || existsSync(join(wsPath, 'requirements.txt'))) stack.push('Python');
  if (existsSync(join(wsPath, 'Cargo.toml'))) stack.push('Rust (Cargo)');
  if (existsSync(join(wsPath, 'go.mod'))) stack.push('Go');
  if (existsSync(join(wsPath, 'pom.xml')) || existsSync(join(wsPath, 'build.gradle'))) stack.push('Java / JVM');

  const pluginRaw = readTextHead(join(wsPath, 'plugin.json'), 3000);
  if (pluginRaw) {
    try {
      const pm = JSON.parse(pluginRaw);
      if (pm.name) stack.push(`Antigravity Plugin (${pm.name})`);
    } catch {}
  }

  let rulesSnippet = '';
  for (const rf of ['AGENTS.md', 'GEMINI.md', '.agents/rules/AGENTS.md', 'CLAUDE.md']) {
    const txt = readTextHead(join(wsPath, rf), 900).trim();
    if (txt) {
      rulesSnippet = `[${rf}] ` + txt.replace(/\r?\n+/g, ' ').slice(0, 420);
      break;
    }
  }

  return {
    techStack: stack.join(' · ') || '通用代码/文档工作区',
    projectRules: rulesSnippet,
  };
}

function scanDirectoryIndex(wsPath) {
  const now = Date.now();
  const cached = workspaceIndexCache.get(wsPath);
  if (cached && now - cached.at < 8000) return cached;

  const treeLines = [];
  const allFiles = [];

  let topEntries = [];
  try {
    topEntries = readdirSync(wsPath, { withFileTypes: true })
      .filter(d => !IGNORED_DIRS.has(d.name) && !d.name.startsWith('.DS_Store'))
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  } catch {
    return { at: now, treeLines: [], allFiles: [], techStack: '', projectRules: '' };
  }

  for (const entry of topEntries.slice(0, 32)) {
    const full = join(wsPath, entry.name);
    if (entry.isDirectory()) {
      let subNames = [];
      try {
        const subs = readdirSync(full, { withFileTypes: true })
          .filter(s => !IGNORED_DIRS.has(s.name));
        subNames = subs.slice(0, 8).map(s => (s.isDirectory() ? `${s.name}/` : s.name));
        if (subs.length > 8) subNames.push(`+${subs.length - 8}`);
      } catch {}
      treeLines.push(`${entry.name}/${subNames.length ? ` (${subNames.join(', ')})` : ''}`);
    } else {
      treeLines.push(entry.name);
    }
  }

  const walk = (dir, depth) => {
    if (depth > 4 || allFiles.length >= 450) return;
    let items = [];
    try {
      items = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      if (allFiles.length >= 450) break;
      if (IGNORED_DIRS.has(it.name)) continue;
      const full = join(dir, it.name);
      if (it.isDirectory()) {
        walk(full, depth + 1);
      } else if (it.isFile()) {
        const ext = extname(it.name).toLowerCase();
        if (IGNORED_EXTS.has(ext) || IGNORED_BASENAMES.has(it.name.toLowerCase())) continue;
        const rel = relative(wsPath, full).replace(/\\/g, '/');
        allFiles.push(rel);
      }
    }
  };
  walk(wsPath, 0);

  let { techStack, projectRules } = detectTechStackAndRules(wsPath);
  // Multi-project root (e.g. a folder holding several plugins/repos): summarize first-level sub-projects
  const subProjects = [];
  for (const entry of topEntries) {
    if (!entry.isDirectory() || subProjects.length >= 6) continue;
    const sub = join(wsPath, entry.name);
    if (['package.json', 'plugin.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'pom.xml'].some(f => existsSync(join(sub, f)))) {
      const info = detectTechStackAndRules(sub);
      subProjects.push(`${entry.name}/ [${info.techStack}]`);
      if (!projectRules && info.projectRules) projectRules = `${entry.name}/${info.projectRules}`;
    }
  }
  if (subProjects.length) {
    const rootGeneric = techStack === '通用代码/文档工作区';
    techStack = `${rootGeneric ? '多项目工作区' : techStack}；子项目: ${subProjects.join('；')}`;
  }
  const record = { at: now, treeLines, allFiles, techStack, projectRules };
  workspaceIndexCache.set(wsPath, record);
  return record;
}

function readGitDirtyFiles(wsPath, timeoutMs = 800) {
  if (!existsSync(join(wsPath, '.git'))) return Promise.resolve([]);
  return new Promise(resolvePromise => {
    let stdout = '';
    let done = false;
    const finish = list => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise(list);
    };
    const child = spawn('git', ['status', '--porcelain', '-u'], {
      cwd: wsPath,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish([]);
    }, timeoutMs);
    child.stdout?.on('data', d => { stdout += d.toString('utf8'); });
    child.on('error', () => finish([]));
    child.on('close', code => {
      if (code !== 0) return finish([]);
      const files = stdout
        .split(/\r?\n/)
        .map(l => l.slice(3).trim().replace(/^"(.*)"$/, '$1').replace(/\\/g, '/'))
        .filter(Boolean)
        .slice(0, 12);
      finish(files);
    });
  });
}

export function matchRelevantFiles(allFiles, rawPrompt, gitDirtyFiles = [], maxHits = 8) {
  if (!Array.isArray(allFiles) || !allFiles.length) return [];
  const text = String(rawPrompt || '');
  const lowerPrompt = text.toLowerCase();

  // Extract explicit identifier/path tokens from user draft
  const rawTokens = new Set();
  for (const m of text.matchAll(/[a-zA-Z0-9_./\\-]{2,}/g)) {
    const tok = m[0].replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (tok.length >= 2) rawTokens.add(tok);
    for (const part of tok.split(/[/_.-]+/)) {
      if (part.length >= 3) rawTokens.add(part);
    }
  }

  // Expand Chinese domain hints into structural file tokens
  const hintTokens = new Set();
  for (const [re, words] of CN_KEYWORD_HINTS) {
    if (re.test(text)) {
      for (const w of words) hintTokens.add(w);
    }
  }

  const dirtySet = new Set((gitDirtyFiles || []).map(f => f.toLowerCase()));
  const scored = [];

  for (const file of allFiles) {
    const lf = file.toLowerCase();
    const base = basename(lf);
    const stem = base.replace(/\.[^.]+$/, '');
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
    if (dirtySet.has(lf)) score += 3.5;

    if (score >= 3.5) {
      scored.push({ file, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.file.length - b.file.length);
  return scored.slice(0, maxHits).map(x => x.file);
}

/**
 * 新版客户端 URL 不再暴露当前会话 ID，导致“参考最近几轮对话”恒为空。
 * 退一步：列出该项目下的会话，由调用方挑第一个真正有消息的作为上下文代理。
 */
export async function listProjectConversationIds({ projectId = '', limit = 6, timeoutMs = 1500 } = {}) {
  const pid = String(projectId || '').trim();
  if (!pid) return [];
  const res = await callConvService('ListConversations', { pageSize: 20, includeArchived: false }, timeoutMs);
  const list = Array.isArray(res?.conversations) ? res.conversations : [];
  const out = [];
  for (const c of list) {
    const cid = String(c?.id || '').trim();
    if (!cid) continue;
    if (String(c?.metadata?.projectId || '').trim() !== pid) continue;
    out.push(cid);
    if (out.length >= limit) break;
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
  let recentTurns = includeRecentTurns && turnsConvId
    ? readRecentConversationTurns(turnsConvId, 4, productRoots)
    : [];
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


  if (!includeWorkspaceContext) {
    return {
      hasWorkspace: false,
      workspacePath: '',
      workspaceLabel: '全局对话 (已关闭工作区感知)',
      source: 'disabled',
      techStack: '',
      treeLines: [],
      matchedFiles: [],
      gitDirtyFiles: [],
      projectRules: '',
      recentTurns,
      recentTurnsSource: turnsSource,
      totalIndexedFiles: 0,
    };
  }

  const ws = await resolveWorkspaceForSession({
    convId,
    workspaceHint,
    projectId,
    explicitWorkspace,
    productRoots,
    allowRecentFallback,
  });

  if (!ws.workspacePath || !existsSync(ws.workspacePath)) {
    return {
      hasWorkspace: false,
      workspacePath: '',
      workspaceLabel: '全局对话',
      source: ws.source,
      techStack: '',
      treeLines: [],
      matchedFiles: [],
      gitDirtyFiles: [],
      projectRules: '',
      recentTurns,
      recentTurnsSource: turnsSource,
      totalIndexedFiles: 0,
    };
  }

  const idx = scanDirectoryIndex(ws.workspacePath);
  const gitDirtyFiles = await readGitDirtyFiles(ws.workspacePath);
  const matchedFiles = matchRelevantFiles(idx.allFiles, rawPrompt, gitDirtyFiles, 8);

  return {
    hasWorkspace: true,
    workspacePath: ws.workspacePath,
    workspaceLabel: ws.workspaceLabel,
    source: ws.source,
    techStack: idx.techStack,
    treeLines: idx.treeLines,
    matchedFiles,
    gitDirtyFiles,
    projectRules: idx.projectRules,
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
    if (ctx.treeLines?.length) {
      lines.push(`- 顶层目录结构概览:\n  ${ctx.treeLines.slice(0, 20).join('\n  ')}`);
    }
    if (ctx.matchedFiles?.length) {
      lines.push(`- 与用户草稿高相关的真实工作区文件路径 (仅引用确实相关的路径，切勿捏造不存在的路径):\n  ${ctx.matchedFiles.map(f => `\`${f}\``).join(', ')}`);
    }
    if (ctx.gitDirtyFiles?.length) {
      lines.push(`- 当前 Git 未提交变更文件: ${ctx.gitDirtyFiles.map(f => `\`${f}\``).join(', ')}`);
    }
    if (ctx.projectRules) {
      lines.push(`- 工作区规范摘要: ${ctx.projectRules}`);
    }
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
