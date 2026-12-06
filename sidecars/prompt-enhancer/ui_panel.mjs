// Sidecar side-pane UI. Kept as String.raw so the inline script can use backslash escapes freely.
// NOTE: never use backticks or "${" inside the HTML/script below.
// 静态文案写成双花括号 t 标记（见下），由 createPanelHtml() 按语言替换；动态文案走脚本里的 T()。
import { ERROR_EN, ERROR_ZH, PANEL_EN, translateMarkers } from './i18n.mjs';

const PANEL_HTML = String.raw`<!doctype html>
<html lang="__PE_HTML_LANG__">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{{t:指令增强}}</title>
<style>
  :root {
    --bg: #0f1422; --card: rgba(255,255,255,0.045); --border: rgba(148,163,184,0.18);
    --fg: #e2e8f0; --muted: #94a3b8; --accent: #8b5cf6; --accent2: #6366f1;
    --ok: #34d399; --warn: #fbbf24; --err: #f87171; --input: rgba(255,255,255,0.06);
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f7f8fc; --card: #ffffff; --border: rgba(15,23,42,0.10);
      --fg: #1e293b; --muted: #64748b; --input: #f1f5f9;
      --ok: #059669; --warn: #d97706; --err: #dc2626;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 14px 14px 40px; background: var(--bg); color: var(--fg);
    font: 12.5px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  h1 { font-size: 15px; margin: 0 0 2px; display: flex; align-items: center; gap: 6px; }
  .sub { color: var(--muted); font-size: 11.5px; margin-bottom: 12px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 12px; margin-bottom: 12px; }
  .card h2 { font-size: 12.5px; margin: 0 0 9px; display: flex; align-items: center; justify-content: space-between; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 7px 0; }
  .row label { color: var(--fg); }
  .hint { color: var(--muted); font-size: 11px; margin-top: 3px; }
  .pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid var(--border); }
  .pill.ok { color: var(--ok); border-color: currentColor; }
  .pill.warn { color: var(--warn); border-color: currentColor; }
  .pill.err { color: var(--err); border-color: currentColor; }
  .seg { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
  .seg button, .styles button {
    text-align: left; padding: 7px 9px; border-radius: 9px; border: 1px solid var(--border);
    background: transparent; color: var(--fg); cursor: pointer; font: inherit;
  }
  .seg button.active, .styles button.active { border-color: var(--accent); background: rgba(139,92,246,0.13); }
  .seg b, .styles b { display: block; font-size: 12px; }
  .seg span, .styles span { display: block; color: var(--muted); font-size: 10.8px; line-height: 1.35; margin-top: 2px; }
  .styles { display: grid; gap: 6px; }
  input[type=text], input[type=password], input[type=number], select, textarea {
    width: 100%; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--border);
    background: var(--input); color: var(--fg); font: inherit;
  }
  textarea { resize: vertical; min-height: 64px; }
  .field { margin: 8px 0; }
  .field > div:first-child { color: var(--muted); font-size: 11px; margin-bottom: 3px; }
  .btn {
    display: inline-flex; align-items: center; gap: 5px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--border);
    background: transparent; color: var(--fg); cursor: pointer; font: inherit; font-weight: 600;
  }
  .btn.primary { background: linear-gradient(135deg, var(--accent2), var(--accent)); color: #fff; border-color: transparent; }
  .btn:disabled { opacity: .55; cursor: not-allowed; }
  .btns { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  .switch { position: relative; width: 34px; height: 19px; flex: none; }
  .switch input { opacity: 0; width: 0; height: 0; }
  .switch i { position: absolute; inset: 0; border-radius: 999px; background: rgba(148,163,184,0.35); transition: .15s; cursor: pointer; }
  .switch i::after { content: ""; position: absolute; left: 2px; top: 2px; width: 15px; height: 15px; border-radius: 50%; background: #fff; transition: .15s; }
  .switch input:checked + i { background: var(--accent); }
  .switch input:checked + i::after { transform: translateX(15px); }
  pre.out {
    white-space: pre-wrap; word-break: break-word; margin: 8px 0 0; padding: 9px; border-radius: 9px;
    background: var(--input); border: 1px solid var(--border); font: 12px/1.55 ui-monospace, Consolas, "Microsoft YaHei", monospace; max-height: 340px; overflow: auto;
  }
  .ctx { font-size: 11.3px; color: var(--muted); }
  .ctx code { color: var(--fg); background: var(--input); padding: 0 4px; border-radius: 4px; }
  .hist-item { border-top: 1px solid var(--border); padding: 7px 0; cursor: pointer; }
  .hist-item:first-child { border-top: none; }
  .hist-item .t { font-size: 10.8px; color: var(--muted); }
  .hist-item .r { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hidden { display: none !important; }
  #toast { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); padding: 6px 14px; border-radius: 999px;
    background: rgba(30,41,59,0.94); color: #f1f5f9; font-size: 12px; opacity: 0; transition: opacity .18s; pointer-events: none; }
  #toast.show { opacity: 1; }
</style>
</head>
<body>
  <h1>✨ {{t:指令增强}} <span class="pill" id="ver">v1</span></h1>
  <div class="sub">{{t:还原 WorkBuddy 输入框「✨ 增强」交互 · 自动结合当前工作区上下文 · 快捷键}} <b>Alt+E</b></div>

  <div class="card">
    <h2>{{t:运行状态}} <button class="btn" id="refreshBtn" style="padding:2px 9px;font-weight:500">{{t:刷新}}</button></h2>
    <div class="row"><span>{{t:输入框按钮注入}}</span><span id="cdpPill" class="pill">{{t:检测中…}}</span></div>
    <div class="row"><span>{{t:内置模型通道（免 Key）}}</span><span id="builtinPill" class="pill">—</span></div>
    <div class="row"><span>{{t:当前识别工作区}}</span><span id="wsPill" class="pill">—</span></div>
    <div class="hint" id="statsLine"></div>
    <div class="hint" id="cdpHint"></div>
  </div>

  <div class="card">
    <h2>{{t:基础开关}}</h2>
    <div class="row"><label>{{t:在输入框显示「✨ 增强」按钮}}</label><label class="switch"><input type="checkbox" data-k="enabled"><i></i></label></div>
    <div class="row"><label>{{t:自动结合当前工作区上下文}}</label><label class="switch"><input type="checkbox" data-k="includeWorkspaceContext"><i></i></label></div>
    <div class="hint">{{t:目录树、技术栈、与草稿相关的真实文件路径、Git 未提交改动、AGENTS.md / GEMINI.md 规范摘要}}</div>
    <div class="row"><label>{{t:参考当前对话最近几轮内容}}</label><label class="switch"><input type="checkbox" data-k="includeRecentTurns"><i></i></label></div>
    <div class="row"><label>{{t:无项目时借用最近会话上下文}}</label><label class="switch"><input type="checkbox" data-k="recentFallback"><i></i></label></div>
    <div class="hint">{{t:关闭时，未归属任何项目的对话不会附带工作区信息（避免串到别的项目）；打开后会按最近一个会话推测工作区，仅供全局对话使用}}</div>
    <div class="row"><label>{{t:启用 Alt+E / Ctrl+Shift+E 快捷键}}</label><label class="switch"><input type="checkbox" data-k="shortcutEnabled"><i></i></label></div>
    <div class="row"><label>{{t:按钮仅显示图标}}</label><label class="switch"><input type="checkbox" id="iconOnly"><i></i></label></div>
    <div class="row"><label>{{t:界面语言}}</label><select id="locale" style="width:auto"><option value="auto">{{t:跟随系统}}</option><option value="zh">中文</option><option value="en">English</option></select></div>
  </div>

  <div class="card">
    <h2>{{t:默认增强风格}}</h2>
    <div class="styles" id="styles"></div>
  </div>

  <div class="card">
    <h2>{{t:增强引擎}}</h2>
    <div class="seg" id="engines">
      <button data-engine="auto"><b>{{t:🧭 自动（推荐）}}</b><span>{{t:已配 API 优先 → 内置模型 → 离线模板兜底}}</span></button>
      <button data-engine="builtin"><b>{{t:🪐 Antigravity 内置}}</b><span>{{t:免 Key，临时会话调用 Flash Lite，用完即删}}</span></button>
      <button data-engine="api"><b>{{t:⚡ 自定义极速 API}}</b><span>{{t:DeepSeek / Gemini / OpenAI 兼容，通常 1~3 秒}}</span></button>
      <button data-engine="local"><b>{{t:📴 离线模板}}</b><span>{{t:0 延迟，基于工作区扫描结果做规则化结构增强}}</span></button>
    </div>
    <div class="field" id="builtinBox">
      <div class="row" style="margin:0 0 4px"><span>{{t:内置模型}}</span><button class="btn" id="reloadModels" style="padding:1px 8px;font-weight:500">{{t:↻ 刷新}}</button></div>
      <select id="builtinModelSelect"></select>
      <div class="hint" id="modelHint"></div>
    </div>
    <div id="apiBox">
      <div class="field"><div>{{t:服务商预设}}</div><select id="provider"></select></div>
      <div class="field"><div>{{t:协议}}</div>
        <select data-k="apiProtocol"><option value="openai">{{t:OpenAI 兼容 (chat/completions)}}</option><option value="gemini">{{t:Google Gemini (generateContent)}}</option></select>
      </div>
      <div class="field"><div>Base URL</div><input type="text" data-k="apiBaseUrl" placeholder="https://api.deepseek.com/v1"></div>
      <div class="field"><div>{{t:模型名称}}</div><input type="text" data-k="apiModel" placeholder="deepseek-chat"></div>
      <div class="field"><div>API Key <span id="keyMask" class="hint"></span></div>
        <div style="display:flex;gap:6px"><input type="password" id="apiKey" placeholder="{{t:仅保存在本机插件数据目录（0600）}}"><button class="btn" id="saveKey">{{t:保存}}</button></div>
      </div>
      <div class="btns" style="margin-top:6px"><button class="btn" id="testApi">🔌 {{t:测试连接}}</button><span id="testApiResult" class="hint"></span></div>
    </div>
    <div class="field"><div>{{t:超时（秒）}}</div><input type="number" min="6" max="60" data-k="timeoutSec"></div>
  </div>

  <div class="card">
    <h2>{{t:附加全局约束（可选）}}</h2>
    <textarea data-k="customRules" placeholder="{{t:例如：所有改动必须附带单元测试；回复与注释一律使用简体中文；禁止引入新依赖}}"></textarea>
    <div class="btns"><button class="btn" id="saveRules">{{t:保存约束}}</button></div>
  </div>

  <div class="card">
    <h2>{{t:试一试}} <span class="hint" style="margin:0">{{t:与输入框按钮共用同一引擎}}</span></h2>
    <textarea id="draft" placeholder="{{t:输入一句粗糙想法，例如：给这个插件加个设置页，能改快捷键}}"></textarea>
    <div class="field"><div>{{t:指定工作区路径（留空则自动识别当前会话工作区）}}</div><input type="text" id="wsOverride" placeholder="D:\your\project"></div>
    <div class="btns">
      <button class="btn" id="ctxBtn">🔍 {{t:预览上下文}}</button>
      <button class="btn primary" id="enhBtn">✨ {{t:增强}}</button>
      <button class="btn hidden" id="copyBtn">{{t:复制}}</button>
      <button class="btn hidden" id="fillBtn">{{t:填入主输入框}}</button>
    </div>
    <div class="ctx" id="ctxOut"></div>
    <pre class="out hidden" id="out"></pre>
  </div>

  <div class="card">
    <h2>{{t:最近增强记录}} <button class="btn" id="clearHist" style="padding:2px 9px;font-weight:500">{{t:清空}}</button></h2>
    <div id="hist" class="hint">{{t:暂无记录}}</div>
  </div>

  <div id="toast"></div>

<script>
(function () {
  var qs = new URLSearchParams(location.search);
  var token = qs.get('token') || '';
  var LOCALE = "__PE_LOCALE__";
  var EN = __PE_I18N__;
  var ERR = __PE_ERR_I18N__;
  var state = null;
  var lastOutput = '';
  var $ = function (id) { return document.getElementById(id); };

  function T(source, vars) {
    var out = (LOCALE === 'en' && EN && EN[source]) ? EN[source] : source;
    if (vars) out = String(out).replace(/\{(\w+)\}/g, function (_, k) { return vars[k] == null ? '' : String(vars[k]); });
    return out;
  }

  function E(code, params, fallback) {
    var table = LOCALE === 'en' ? (ERR && ERR.en) : (ERR && ERR.zh);
    var tpl = code && table ? table[code] : '';
    if (!tpl) return fallback || '';
    var out = String(tpl).replace(/\{(\w+)\}/g, function (_, k) { return params && params[k] != null ? String(params[k]) : ''; });
    if (params && params.hintCode && table[params.hintCode]) out += ' ' + table[params.hintCode];
    return out;
  }

  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function api(path, body) {
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers['X-Sidecar-Token'] = token;
    return fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: headers, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; }); });
  }
  function saveSettings(patch, msg) {
    return api('/api/settings', patch).then(function (res) {
      if (res && res.settings) { state.settings = res.settings; render(); }
      if (msg) toast(msg);
    });
  }

  function renderStatus() {
    var inj = state.injector || {};
    var cdp = $('cdpPill');
    if (inj.cdpState === 'ok' && inj.attachedPages > 0) { cdp.className = 'pill ok'; cdp.textContent = T('已注入 {n} 个窗口', { n: inj.attachedPages }); }
    else if (inj.cdpState === 'ok') { cdp.className = 'pill warn'; cdp.textContent = T('已连接，等待窗口'); }
    else { cdp.className = 'pill err'; cdp.textContent = inj.cdpState || T('未连接'); }
    $('cdpHint').textContent = inj.cdpError ? T('提示：{err}', { err: inj.cdpError }) : '';
    var b = $('builtinPill');
    b.className = 'pill ' + (state.builtinAvailable ? 'ok' : 'warn');
    b.textContent = state.builtinAvailable ? T('可用') : T('不可用');
    var ap = inj.activePage || {};
    $('wsPill').textContent = ap.workspaceHint || (ap.convId ? T('会话 {id}', { id: ap.convId.slice(0, 8) }) : T('自动识别'));
    var st = state.stats || {};
    $('statsLine').textContent = T('本次运行已增强 {ok}/{total} 次', { ok: st.success || 0, total: st.total || 0 }) +
      (st.lastEngine ? T(' · 最近引擎 {engine} · {ms}ms', { engine: st.lastEngine, ms: st.lastDurationMs }) : '');
    $('ver').textContent = 'v' + state.version;
  }

  function providerShort(p) {
    if (/ANTHROPIC/i.test(p)) return 'Anthropic';
    if (/GOOGLE/i.test(p)) return 'Google';
    if (/OPENAI/i.test(p)) return 'OpenAI';
    return '';
  }

  function modelSuffix(m) {
    if (!m || m.quotaRemaining === null || m.quotaRemaining === undefined) return '';
    if (!m.quotaApplicable) {
      var p = providerShort(m.provider);
      return p ? ' · ' + p : '';
    }
    if (m.quotaRemaining >= 0.9995) return T(' · 额度充足');
    return T(' · 剩余 {p}%', { p: (m.quotaRemaining * 100).toFixed(m.quotaRemaining < 0.01 ? 2 : 1) });
  }

  function modelById(id) {
    var list = state.builtinModels || [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  function renderModels() {
    var s = state.settings;
    var cur = s.builtinModel || 'flash_lite';
    var rows = (state.builtinModels || []).filter(function (m) { return m && m.id; });
    var has = rows.some(function (m) { return m.id === cur; });
    var alias = rows.filter(function (m) { return m.alias; });
    var rec = rows.filter(function (m) { return !m.alias && m.recommended; });
    var rest = rows.filter(function (m) { return !m.alias && !m.recommended; });

    function opt(m) {
      var name = m.label && m.label !== m.id ? m.label + ' · ' : '';
      return '<option value="' + esc(m.id) + '">' + esc(name + m.id + modelSuffix(m)) + '</option>';
    }

    var sel = $('builtinModelSelect');
    var html = '';
    if (!has) html += '<option value="' + esc(cur) + '">' + esc(cur + T('（当前值，不在列表中）')) + '</option>';
    if (alias.length) html += '<optgroup label="' + esc(T('兼容别名')) + '">' + alias.map(opt).join('') + '</optgroup>';
    if (rec.length) html += '<optgroup label="' + esc(T('推荐（{n}）', { n: rec.length })) + '">' + rec.map(opt).join('') + '</optgroup>';
    if (rest.length) html += '<optgroup label="' + esc(T('全部可用（{n}）', { n: rest.length })) + '">' + rest.map(opt).join('') + '</optgroup>';
    if (!rows.length) html = '<option value="' + esc(cur) + '">' + esc(cur) + '</option>';
    sel.innerHTML = html;
    sel.value = cur;

    var m = modelById(cur);
    var hint = T('当前：{name}', { name: m ? (m.label || cur) : cur }) + (m && m.alias ? T('（自动映射到当前最快的 Flash 模型）') : '') + modelSuffix(m);
    if (!rows.length) hint += T(' · 尚未获取到模型列表，点「↻ 刷新」重试');
    else if (!has) hint += T(' · 该 ID 不在当前版本列表中，可能已失效');
    if (state.modelsMeta) {
      if (state.modelsMeta.stale) hint += T(' · 列表来自缓存');
      if (state.modelsMeta.source === 'fallback') hint += T(' · 离线兜底列表');
      if (state.modelsMeta.error) hint += ' · ' + state.modelsMeta.error;
    }
    var lowQuota = m && m.quotaApplicable && m.quotaRemaining !== null && m.quotaRemaining < 0.05;
    $('modelHint').textContent = (lowQuota ? T('⚠ 该模型额度接近耗尽，建议切换到其它模型或配置自定义 API · ') : '') + hint;
    $('modelHint').style.color = lowQuota ? 'var(--warn)' : '';
  }

  function render() {
    var s = state.settings;
    document.querySelectorAll('[data-k]').forEach(function (el) {
      var k = el.getAttribute('data-k');
      if (el.type === 'checkbox') el.checked = Boolean(s[k]);
      else if (document.activeElement !== el) el.value = s[k] == null ? '' : s[k];
    });
    $('iconOnly').checked = s.buttonLabelMode === 'icon_only';
    $('locale').value = s.locale || 'auto';
    document.querySelectorAll('#engines button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-engine') === s.engine);
    });
    $('apiBox').classList.toggle('hidden', !(s.engine === 'api' || s.engine === 'auto'));
    $('builtinBox').classList.toggle('hidden', !(s.engine === 'builtin' || s.engine === 'auto'));
    $('keyMask').textContent = s.maskedApiKey ? T('已保存 {key}', { key: s.maskedApiKey }) : (s.apiProvider === 'ollama' ? T('本地 Ollama 无需 Key') : T('未配置'));
    var sty = $('styles');
    sty.innerHTML = (state.styles || []).map(function (x) {
      var label = LOCALE === 'en' && x.labelEn ? x.labelEn : x.label;
      var desc = LOCALE === 'en' && x.descEn ? x.descEn : x.desc;
      return '<button data-style="' + esc(x.id) + '" class="' + (x.id === s.style ? 'active' : '') + '"><b>' + esc(label) + '</b><span>' + esc(desc) + '</span></button>';
    }).join('');
    var prov = $('provider');
    if (!prov.options.length) {
      prov.innerHTML = (state.providers || []).map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
    }
    prov.value = s.apiProvider;
    renderModels();
    renderStatus();
  }

  function renderHistory(items) {
    var box = $('hist');
    if (!items || !items.length) { box.innerHTML = esc(T('暂无记录')); return; }
    box.innerHTML = items.map(function (it, i) {
      return '<div class="hist-item" data-i="' + i + '"><div class="t">' + esc(new Date(it.timestamp).toLocaleString()) + ' · ' + esc(it.workspaceLabel) + ' · ' + esc(it.engineUsed) + '</div><div class="r">' + esc(it.rawPrompt) + '</div></div>';
    }).join('');
    box.querySelectorAll('.hist-item').forEach(function (el) {
      el.onclick = function () {
        var it = items[Number(el.getAttribute('data-i'))];
        $('draft').value = it.rawPrompt; showOutput(it.enhancedPrompt);
      };
    });
  }

  function showOutput(text) {
    lastOutput = text || '';
    var out = $('out');
    out.textContent = lastOutput;
    out.classList.toggle('hidden', !lastOutput);
    $('copyBtn').classList.toggle('hidden', !lastOutput);
    $('fillBtn').classList.toggle('hidden', !lastOutput);
  }

  function renderContext(ctx) {
    if (!ctx) { $('ctxOut').innerHTML = ''; return; }
    var parts = [];
    parts.push('📂 ' + (ctx.hasWorkspace ? ('<code>' + esc(ctx.workspacePath) + '</code>') : esc(ctx.workspaceLabel || T('全局对话'))) + (ctx.source ? ' <span>(' + esc(ctx.source) + ')</span>' : ''));
    if (ctx.techStack) parts.push('🧱 ' + esc(ctx.techStack));
    if (ctx.matchedFiles && ctx.matchedFiles.length) parts.push('🎯 ' + esc(T('关联文件：')) + ctx.matchedFiles.map(function (f) { return '<code>' + esc(f) + '</code>'; }).join(' '));
    if (ctx.gitDirtyFiles && ctx.gitDirtyFiles.length) parts.push('📝 ' + esc(T('Git 改动：')) + ctx.gitDirtyFiles.map(function (f) { return '<code>' + esc(f) + '</code>'; }).join(' '));
    var turns = ctx.recentTurns ? ctx.recentTurns.length : (ctx.recentTurnCount || 0);
    if (turns) parts.push('💬 ' + esc(T('已参考最近 {n} 条对话', { n: turns })));
    $('ctxOut').innerHTML = parts.map(function (p) { return '<div style="margin-top:4px">' + p + '</div>'; }).join('');
  }

  function applyModels(r) {
    if (!r || !r.ok) return;
    state.builtinModels = r.models || [];
    state.modelsMeta = { source: r.source, stale: r.stale, error: r.error };
    renderModels();
  }

  function loadModels(force) {
    var btn = $('reloadModels');
    if (btn && force) { btn.disabled = true; btn.textContent = T('刷新中…'); }
    return api(force ? '/api/models' : '/api/models?peek=1', force ? {} : undefined).then(function (r) {
      if (btn && force) { btn.disabled = false; btn.textContent = T('↻ 刷新'); }
      applyModels(r);
      if (force) toast(r && r.ok ? T('模型列表已更新 · {n} 个', { n: (r.models || []).length }) : ((r && r.error) || T('刷新失败')));
      return r;
    });
  }

  function load() {
    return api('/api/state', {}).then(function (res) {
      if (!res || !res.ok) { toast(T('加载失败：{err}', { err: (res && res.error) || T('未知错误') })); return; }
      state = res; render();
      if (!state.builtinModels || !state.builtinModels.length) loadModels(false);
    });
  }
  function loadHistory() { api('/api/history').then(function (r) { renderHistory(r && r.items); }); }

  document.addEventListener('change', function (ev) {
    var el = ev.target;
    if (el.id === 'iconOnly') { saveSettings({ buttonLabelMode: el.checked ? 'icon_only' : 'icon_text' }, T('已更新按钮样式')); return; }
    if (el.id === 'locale') {
      saveSettings({ locale: el.value }, '').then(function () { location.reload(); });
      return;
    }
    if (el.id === 'provider') {
      var p = (state.providers || []).filter(function (x) { return x.id === el.value; })[0];
      if (p) {
        var patch = { apiProvider: p.id, apiProtocol: p.protocol };
        if (p.baseUrl) patch.apiBaseUrl = p.baseUrl;
        if (p.defaultModel) patch.apiModel = p.defaultModel;
        saveSettings(patch, T('已切换到 {name}', { name: p.name }));
        $('apiKey').placeholder = p.placeholderKey || '';
      }
      return;
    }
    if (el.id === 'builtinModelSelect') {
      saveSettings({ builtinModel: el.value }, T('已切换内置模型'));
      return;
    }
    var k = el.getAttribute && el.getAttribute('data-k');
    if (!k || k === 'customRules') return;
    var v = el.type === 'checkbox' ? el.checked : (el.type === 'number' ? Number(el.value) : el.value);
    var patch2 = {}; patch2[k] = v;
    saveSettings(patch2, T('已保存'));
  });

  $('engines').addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-engine]');
    if (b) saveSettings({ engine: b.getAttribute('data-engine') }, T('已切换增强引擎'));
  });
  $('styles').addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-style]');
    if (b) saveSettings({ style: b.getAttribute('data-style') }, T('已切换默认风格'));
  });
  $('saveKey').onclick = function () {
    api('/api/apikey', { apiKey: $('apiKey').value }).then(function (r) {
      $('apiKey').value = ''; if (r && r.settings) { state.settings = r.settings; render(); }
      toast(T('API Key 已保存到本机'));
    });
  };
  $('testApi').onclick = function () {
    var btn = $('testApi'), out = $('testApiResult');
    btn.disabled = true; btn.textContent = T('测试中…');
    out.textContent = ''; out.style.color = '';
    api('/api/test-api', {}).then(function (r) {
      btn.disabled = false; btn.textContent = '🔌 ' + T('测试连接');
      if (!r) { out.textContent = T('无响应'); out.style.color = 'var(--warn)'; return; }
      if (r.ok) {
        out.textContent = T('✓ 连接正常 · {ms}ms', { ms: r.latencyMs }) + (r.model ? ' · ' + r.model : '') + (r.reply ? ' · ' + r.reply : '');
        out.style.color = 'var(--ok)';
      } else {
        out.textContent = T('✗ {err}', { err: (r.errorCode ? E(r.errorCode, r.errorParams, r.error) : r.error) || T('连接失败') }) + (r.latencyMs ? ' · ' + r.latencyMs + 'ms' : '');
        out.style.color = 'var(--warn)';
      }
    });
  };
  $('saveRules').onclick = function () {
    saveSettings({ customRules: document.querySelector('[data-k=customRules]').value }, T('附加约束已保存'));
  };
  $('refreshBtn').onclick = function () { load(); loadHistory(); };
  $('reloadModels').onclick = function () { loadModels(true); };
  $('ctxBtn').onclick = function () {
    $('ctxOut').textContent = T('扫描中…');
    api('/api/context', { prompt: $('draft').value, workspace: $('wsOverride').value.trim() }).then(function (r) {
      if (r && r.ok) renderContext(r.context); else $('ctxOut').textContent = (r && r.error) || T('扫描失败');
    });
  };
  $('enhBtn').onclick = function () {
    var draft = $('draft').value.trim();
    if (!draft) { toast(T('请先输入草稿')); return; }
    var btn = $('enhBtn'); btn.disabled = true; btn.textContent = T('✦ 增强中…');
    api('/api/enhance', { prompt: draft, workspace: $('wsOverride').value.trim() }).then(function (r) {
      btn.disabled = false; btn.textContent = '✨ ' + T('增强');
      if (!r || !r.ok) {
        toast(r && r.errorCode ? E(r.errorCode, r.errorParams, r.error) : ((r && r.error) || T('增强失败')));
        if (r && r.modelRejected) loadModels(true);
        return;
      }
      showOutput(r.enhancedPrompt); renderContext(r.context);
      toast(r && r.fallbackCode ? E(r.fallbackCode, r.fallbackParams, r.fallbackNotice) : ((r && r.fallbackNotice) || T('完成 · {engine} · {ms}ms', { engine: r.engineUsed, ms: r.durationMs })));
      load(); loadHistory();
    });
  };
  $('copyBtn').onclick = function () {
    (navigator.clipboard ? navigator.clipboard.writeText(lastOutput) : Promise.reject()).then(function () { toast(T('已复制')); }, function () { toast(T('复制失败，请手动选择')); });
  };
  $('fillBtn').onclick = function () {
    api('/api/fill', { text: lastOutput }).then(function (r) { toast(r && r.ok ? T('已填入主对话输入框') : ((r && r.error) || T('填入失败'))); });
  };
  $('clearHist').onclick = function () { api('/api/history/clear', {}).then(function () { renderHistory([]); }); };

  load(); loadHistory();
  setInterval(function () {
    if (!state) return;
    api('/api/state', {}).then(function (r) {
      if (!r || !r.ok) return;
      var prevModel = state.settings && state.settings.builtinModel;
      var prevCount = (state.builtinModels || []).length;
      state = r;
      renderStatus();
      var sel = $('builtinModelSelect');
      var drifted = (r.settings && r.settings.builtinModel) !== prevModel || (r.builtinModels || []).length !== prevCount;
      if (drifted && sel && document.activeElement !== sel) renderModels();
    });
  }, 5000);
})();
</script>
</body>
</html>`;

export function createPanelHtml({ locale = 'zh' } = {}) {
  const lang = locale === 'en' ? 'en' : 'zh-CN';
  return translateMarkers(PANEL_HTML, locale)
    .split('__PE_HTML_LANG__').join(lang)
    .split('__PE_LOCALE__').join(locale === 'en' ? 'en' : 'zh')
    .split('__PE_I18N__').join(JSON.stringify(locale === 'en' ? PANEL_EN : {}))
    .split('__PE_ERR_I18N__').join(JSON.stringify({ zh: ERROR_ZH, en: ERROR_EN }));
}
