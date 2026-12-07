import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { pageInstallPromptEnhancerRuntime } from './cdp_injector.mjs';
import {
  collectEnhancementContext,
  extractAssistantTextFromStepPayload,
  extractRunError,
  extractUserTextFromStepPayload,
  fileUriToPath,
  formatContextBlockForLlm,
  matchRelevantFiles,
  parsePbFields,
  resolveWorkspaceForSession,
} from './context_scanner.mjs';
import {
  buildPromptEnhancerPayload,
  cleanEnhancedOutput,
  enhancePrompt,
  enhanceViaLocalTemplate,
  probeExternalApi,
  parseAvailableModels,
} from './llm_enhancer.mjs';
import { createSettingsStore, maskApiKey, sanitizeSettings, STYLE_PRESETS } from './settings.mjs';
import { createPanelHtml } from './ui_panel.mjs';

function varint(n) {
  const out = [];
  let v = n >>> 0;
  while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
  out.push(v);
  return Buffer.from(out);
}

function pbLen(field, buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8');
  return Buffer.concat([varint((field << 3) | 2), varint(b.length), b]);
}

function makeWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), 'agy-pe-ws-'));
  mkdirSync(join(dir, 'src', 'components'), { recursive: true });
  mkdirSync(join(dir, 'node_modules', 'junk'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', dependencies: { react: '^18', vite: '^5' }, scripts: { dev: 'vite', test: 'vitest' } }));
  writeFileSync(join(dir, 'AGENTS.md'), '# Rules\n所有注释使用中文。');
  writeFileSync(join(dir, 'src', 'server.mjs'), 'export {}');
  writeFileSync(join(dir, 'src', 'components', 'SettingsPanel.tsx'), 'export {}');
  writeFileSync(join(dir, 'src', 'retry_client.ts'), 'export {}');
  writeFileSync(join(dir, 'node_modules', 'junk', 'index.js'), '');
  return dir;
}

test('settings sanitize, mask and persistence', () => {
  const s = sanitizeSettings({ style: 'nope', engine: 'api', timeoutSec: 999, apiBaseUrl: 'https://x.com/v1///' });
  assert.equal(s.style, 'balanced');
  assert.equal(s.engine, 'api');
  assert.equal(s.timeoutSec, 60);
  assert.equal(s.apiBaseUrl, 'https://x.com/v1');
  assert.equal(maskApiKey('sk-1234567890abcd'), 'sk-1****abcd');

  // Model ids come from the live catalogue, so any well-formed id must survive sanitising
  assert.equal(sanitizeSettings({ builtinModel: 'claude-sonnet-5-5-low' }).builtinModel, 'claude-sonnet-5-5-low');
  assert.equal(sanitizeSettings({ builtinModel: 'gemini-4-hydrogen-xhigh' }).builtinModel, 'gemini-4-hydrogen-xhigh');
  assert.equal(sanitizeSettings({ builtinModel: 'bad id; rm -rf' }).builtinModel, 'flash_lite');
  assert.equal(sanitizeSettings({}).builtinModel, 'flash_lite');

  // 跨项目保护默认关闭兜底，必须显式开启
  assert.equal(sanitizeSettings({}).recentFallback, false);
  assert.equal(sanitizeSettings({ recentFallback: true }).recentFallback, true);

  const dir = mkdtempSync(join(tmpdir(), 'agy-pe-data-'));
  try {
    const store = createSettingsStore({ dataDir: dir });
    store.update({ style: 'bugfix' });
    store.saveApiKey('sk-secret-xyz-9876');
    const pub = store.getPublicSettings();
    assert.equal(pub.style, 'bugfix');
    assert.equal(pub.hasApiKey, true);
    assert.ok(!JSON.stringify(pub).includes('sk-secret-xyz-9876'), 'public settings must not leak api key');
    store.appendHistory({ rawPrompt: 'a', enhancedPrompt: 'b' });
    assert.equal(store.readHistory().length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('protobuf step payload parsing (user + assistant)', () => {
  const userPayload = pbLen(19, pbLen(2, '给项目加重试'));
  assert.equal(extractUserTextFromStepPayload(userPayload), '给项目加重试');
  const asstPayload = pbLen(20, Buffer.concat([pbLen(3, 'thinking...'), pbLen(8, '增强后的指令')]));
  assert.equal(extractAssistantTextFromStepPayload(asstPayload), '增强后的指令');
  assert.equal(parsePbFields(Buffer.from([0xff])).length, 0);
});

test('file uri to path', () => {
  if (process.platform === 'win32') {
    assert.match(fileUriToPath('file:///d%3A/%E6%8F%92%E4%BB%B6'), /^d:\\插件$/i);
  } else {
    assert.equal(fileUriToPath('file:///tmp/a%20b'), '/tmp/a b');
  }
});

test('relevance matcher maps chinese intent + explicit names to real files', () => {
  const files = ['src/server.mjs', 'src/components/SettingsPanel.tsx', 'src/retry_client.ts', 'README.md', 'docs/guide.md'];
  const hits = matchRelevantFiles(files, '给设置面板加一个快捷键配置项', [], 5);
  assert.ok(hits.includes('src/components/SettingsPanel.tsx'), JSON.stringify(hits));
  const hits2 = matchRelevantFiles(files, '修一下 retry_client 的超时重试', [], 5);
  assert.equal(hits2[0], 'src/retry_client.ts');
  const hits3 = matchRelevantFiles(files, '今天天气不错', [], 5);
  assert.equal(hits3.length, 0);
});

test('collectEnhancementContext scans explicit workspace and skips ignored dirs', async () => {
  const ws = makeWorkspace();
  try {
    const ctx = await collectEnhancementContext({
      rawPrompt: '给设置面板加个开关',
      explicitWorkspace: ws,
      includeRecentTurns: false,
      productRoots: [],
    });
    assert.equal(ctx.hasWorkspace, true);
    assert.match(ctx.techStack, /Node\.js \(ESM\).*react/);
    assert.ok(ctx.matchedFiles.includes('src/components/SettingsPanel.tsx'));
    assert.ok(ctx.treeLines.some(l => l.startsWith('src/')));
    assert.ok(!ctx.treeLines.some(l => l.startsWith('node_modules')));
    assert.match(ctx.projectRules, /AGENTS\.md/);
    const block = formatContextBlockForLlm(ctx);
    assert.match(block, /SettingsPanel\.tsx/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test('cleanEnhancedOutput strips fences, preambles and keeps slash prefix', () => {
  assert.equal(cleanEnhancedOutput('```markdown\n实现 X\n```'), '实现 X');
  assert.equal(cleanEnhancedOutput('好的，以下是增强后的提示词：\n实现 Y'), '实现 Y');
  assert.equal(cleanEnhancedOutput('重构模块 Z', '/plan '), '/plan 重构模块 Z');
  // 内置模型偶发把注入的执行规则行一起返回
  assert.equal(
    cleanEnhancedOutput('[IMPORTANT EXECUTION RULE: DO NOT CALL ANY TOOLS. Respond in plain text ONLY.]\n\n实现 W'),
    '实现 W',
  );
  assert.equal(cleanEnhancedOutput('实现 V', '/plan '), '/plan 实现 V');
});

test('payload builder embeds draft and context; local template references matched files', () => {
  const ctx = {
    hasWorkspace: true, workspacePath: '/w', workspaceLabel: 'w', techStack: 'Node.js',
    treeLines: ['src/'], matchedFiles: ['src/a.ts'], gitDirtyFiles: [], projectRules: '', recentTurns: [],
  };
  const { systemPrompt, userMessage } = buildPromptEnhancerPayload({ rawBody: '加个重试', style: 'structured', ctx });
  assert.match(systemPrompt, /任务目标/);
  assert.match(userMessage, /<raw_draft>\n加个重试\n<\/raw_draft>/);
  assert.match(userMessage, /src\/a\.ts/);
  for (const style of ['balanced', 'structured', 'bugfix', 'concise', 'wishful']) {
    const out = enhanceViaLocalTemplate({ rawBody: '接口偶发报错', style, ctx });
    assert.match(out, /src\/a\.ts/, style);
  }
  const wishOut = enhanceViaLocalTemplate({ rawBody: '让搜索快 100 倍', style: 'wishful', ctx });
  assert.match(wishOut, /极限目标（许愿模式）/);
  assert.match(wishOut, /不可破坏约束/);
  assert.match(wishOut, /可证伪验收/);
});

test('wishful style is selectable and translates into a falsifiable stretch prompt', () => {
  const wish = STYLE_PRESETS.find(s => s.id === 'wishful');
  assert.ok(wish, 'wishful preset must exist');
  assert.equal(wish.shortLabel, '许愿');
  assert.ok(wish.labelEn && wish.descEn, 'wishful preset needs English copy');
  for (const preset of STYLE_PRESETS) {
    assert.ok(preset.labelEn && preset.descEn, preset.id + ' needs English copy');
    assert.ok(!/[\u4e00-\u9fa5]/.test(preset.labelEn + preset.descEn), preset.id + ' English copy must not contain Chinese');
  }

  const ctx = {
    hasWorkspace: true, workspacePath: '/w', workspaceLabel: 'w', techStack: 'Node.js',
    treeLines: ['src/'], matchedFiles: ['src/search.ts'], gitDirtyFiles: [], projectRules: '', recentTurns: [],
  };
  const { systemPrompt, userMessage } = buildPromptEnhancerPayload({ rawBody: '让搜索快 100 倍', style: 'wishful', ctx });
  assert.match(systemPrompt, /妄想许愿式/);
  assert.match(systemPrompt, /10x~100x/);
  assert.match(systemPrompt, /严禁编造/);
  assert.match(systemPrompt, /属性测试/);
  assert.match(userMessage, /让搜索快 100 倍/);
  assert.match(userMessage, /src\/search\.ts/);
});

test('enhancePrompt local engine end-to-end with explicit workspace', async () => {
  const ws = makeWorkspace();
  try {
    const res = await enhancePrompt({
      rawPrompt: '/plan 给设置面板加个快捷键配置',
      explicitWorkspace: ws,
      settings: sanitizeSettings({ engine: 'local', includeRecentTurns: false }),
      productRoots: [],
    });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.engineUsed, 'local');
    assert.ok(res.enhancedPrompt.startsWith('/plan '));
    assert.match(res.enhancedPrompt, /SettingsPanel\.tsx/);
    const empty = await enhancePrompt({ rawPrompt: '   ', settings: sanitizeSettings({}), productRoots: [] });
    assert.equal(empty.ok, false);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test('built-in model catalogue parsing keeps chat models, sorts recommended first', () => {
  const payload = {
    response: {
      models: {
        tab_flash_lite_preview: { displayName: '' },
        'gemini-3.1-flash-image': { displayName: 'Gemini 3.1 Flash Image' },
        'gemini-4-neon-low': { displayName: 'Gemini 4 Neon (Low)', recommended: true, quotaInfo: { remainingFraction: 0.5 } },
        'claude-sonnet-5-5-low': { displayName: 'Claude Sonnet 5.5 (Low)', recommended: false, quotaInfo: { remainingFraction: 1 } },
        'no-name-model': { displayName: '', recommended: false },
      },
    },
  };
  const list = parseAvailableModels(payload);
  assert.deepEqual(list.map(m => m.id), ['gemini-4-neon-low', 'claude-sonnet-5-5-low', 'no-name-model']);
  assert.equal(list[0].quotaRemaining, 0.5);
  assert.equal(list[0].recommended, true);
  assert.equal(list[1].quotaRemaining, 1);
  assert.equal(list[2].label, 'no-name-model', 'falls back to the id when displayName is empty');
  assert.deepEqual(parseAvailableModels(null), []);
  assert.deepEqual(parseAvailableModels({ response: { models: [] } }), []);
});

test('extractRunError reports the upstream failure instead of a fake timeout', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-pe-runerr-'));
  const cid = 'testsession01';
  try {
    mkdirSync(join(dir, 'conversations'), { recursive: true });
    const db = new DatabaseSync(join(dir, 'conversations', `${cid}.db`));
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)');
    const insert = db.prepare('INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)');
    insert.run(0, 14, pbLen(19, pbLen(2, '你好')));
    insert.run(1, 17, Buffer.concat([
      pbLen(1, 'Your AI credits balance is too low to continue.'),
      pbLen(2, JSON.stringify({ error: { code: 429, message: 'Resource has been exhausted' } })),
    ]));
    db.close();

    assert.match(extractRunError(cid, [dir]), /额度已用尽/);
    assert.equal(extractRunError('nosuchsession', [dir]), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('payload builder embeds attachments as explicit context, not as body text', () => {
  const ctx = { hasWorkspace: false, recentTurns: [] };
  const plain = buildPromptEnhancerPayload({ rawBody: '加个重试', style: 'balanced', ctx });
  assert.ok(!plain.userMessage.includes('附带的'), 'no attachment block when none provided');

  const withAttach = buildPromptEnhancerPayload({
    rawBody: '按这份规格补上传进度',
    style: 'balanced',
    ctx,
    attachments: ['spec.md'],
  });
  assert.match(withAttach.userMessage, /用户在输入框里附带的文件/);
  assert.match(withAttach.userMessage, /- spec\.md/);
  assert.match(withAttach.userMessage, /「附带的 <文件名>」/);
  assert.ok(withAttach.userMessage.indexOf('附带的文件') < withAttach.userMessage.indexOf('<raw_draft>'));
  assert.match(withAttach.systemPrompt, /用户随输入框附带的文件只能以「附带的 <文件名>」形式提及/);
});

test('workspace resolution prefers the selected project and never borrows another project', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-pe-proj-'));
  const ws = join(root, '插件');
  mkdirSync(ws, { recursive: true });
  mkdirSync(join(root, 'projects'), { recursive: true });
  writeFileSync(join(root, 'projects', 'p1.json'), JSON.stringify({
    id: 'p1',
    name: '插件',
    projectResources: { resources: [{ folderUri: pathToFileURL(ws).href }] },
    settings: {},
    isWorkspaceOnly: false,
  }));

  try {
    const byProject = await resolveWorkspaceForSession({ projectId: 'p1', productRoots: [root] });
    assert.equal(byProject.source, 'project_id');
    assert.equal(resolve(byProject.workspacePath), resolve(ws));

    // 拿不到任何身份信息时不得猜测最近会话（历史上正是它把别的项目串进来）
    const nothing = await resolveWorkspaceForSession({ productRoots: [root] });
    assert.equal(nothing.source, 'none');
    assert.equal(nothing.workspacePath, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('probeExternalApi reports latency on success and maps auth failures', async () => {
  const { createServer } = await import('node:http');
  let mode = 'ok';
  const srv = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (mode === 'auth') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong' } }] }));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  const settings = sanitizeSettings({
    apiProvider: 'custom',
    apiProtocol: 'openai',
    apiBaseUrl: `http://127.0.0.1:${port}/v1`,
    apiModel: 'mock-model',
  });

  try {
    const okRes = await probeExternalApi({ settings, apiKey: 'sk-test' });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.reply, 'pong');
    assert.ok(okRes.latencyMs >= 0);

    mode = 'auth';
    const badRes = await probeExternalApi({ settings, apiKey: 'sk-test' });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.errorCode, 'API_HTTP_ERROR');
    assert.equal(badRes.errorParams.hintCode, 'API_HINT_AUTH');
    assert.match(badRes.error, /invalid api key/);
    assert.match(badRes.error, /401/);
    assert.match(badRes.error, /Key 无效或无权限/);

    const noKey = await probeExternalApi({
      settings: sanitizeSettings({ apiProvider: 'custom', apiProtocol: 'openai', apiBaseUrl: 'https://api.deepseek.com/v1', apiModel: 'deepseek-chat' }),
      apiKey: '',
    });
    assert.equal(noKey.ok, false);
    assert.equal(noKey.errorCode, 'NO_API_KEY');
    assert.match(noKey.error, /API Key/);
  } finally {
    srv.close();
  }
});

test('i18n: every panel marker and T() key has an English entry', async () => {
  const { readFileSync } = await import('node:fs');
  const { PANEL_EN, PAGE_EN, translateMarkers, resolveLocale } = await import('./i18n.mjs');
  const panelSrc = readFileSync(new URL('./ui_panel.mjs', import.meta.url), 'utf8');
  const injectorSrc = readFileSync(new URL('./cdp_injector.mjs', import.meta.url), 'utf8');

  const markerKeys = [...panelSrc.matchAll(/\{\{t:([^{}]+)\}\}/g)].map(m => m[1].trim());
  const tCalls = [...panelSrc.matchAll(/\bT\('([^']+)'/g)].map(m => m[1]);
  const trCalls = [...injectorSrc.matchAll(/\btr\('([^']+)'/g)].map(m => m[1]);

  const missing = [];
  for (const k of new Set([...markerKeys, ...tCalls])) if (!PANEL_EN[k]) missing.push('panel: ' + k);
  for (const k of new Set(trCalls)) if (!PAGE_EN[k]) missing.push('page: ' + k);
  assert.deepEqual(missing, [], 'missing English entries:\n' + missing.join('\n'));

  assert.equal(resolveLocale('auto', 'en-US'), 'en');
  assert.equal(resolveLocale('auto', 'zh-CN'), 'zh');
  assert.equal(resolveLocale('zh', 'en-US'), 'zh');
  assert.equal(resolveLocale('en', 'zh-CN'), 'en');

  assert.equal(translateMarkers('{{t:运行状态}}', 'en'), 'Status');
  assert.equal(translateMarkers('{{t:运行状态}}', 'zh'), '运行状态');
});

test('i18n: English panel renders without leftover Chinese', async () => {
  const { createPanelHtml } = await import('./ui_panel.mjs');
  const en = createPanelHtml({ locale: 'en' });
  const body = en.replace(/<script[\s\S]*?<\/script>/, '');
  assert.ok(!/\{\{t:/.test(en), 'unresolved markers');
  // 「中文」是语言选项的原生名称，允许保留
  const leftover = [...body.matchAll(/[^\n<>]*[\u4e00-\u9fa5][^\n<>]*/g)]
    .map(m => m[0].trim())
    .filter(Boolean)
    .filter(s => s !== '中文');
  assert.deepEqual(leftover, [], 'leftover Chinese in EN panel:\n' + leftover.join('\n'));
  assert.match(en, /<html lang="en">/);
});

test('i18n: engine errors carry codes and render in both locales', async () => {
  const { ERROR_ZH, ERROR_EN, errorText } = await import('./i18n.mjs');
  assert.deepEqual(Object.keys(ERROR_ZH).sort(), Object.keys(ERROR_EN).sort(), 'error tables must have identical keys');

  assert.match(errorText('NO_API_KEY', {}, 'zh'), /尚未填写外部 API Key/);
  assert.match(errorText('NO_API_KEY', {}, 'en'), /No API key yet/);
  assert.equal(
    errorText('NET_REFUSED', { url: 'http://x/v1' }, 'en'),
    'Connection refused — service not running or wrong port (http://x/v1)',
  );
  assert.equal(errorText('API_HTTP_ERROR', { detail: 'bad key', status: 401, url: 'u' }, 'en'), 'bad key (HTTP 401 · u)');
  const hintParams = { detail: 'bad key', status: 401, url: 'u', hintCode: 'API_HINT_AUTH' };
  assert.match(errorText('API_HTTP_ERROR', hintParams, 'zh'), /Key 无效或无权限/);
  assert.match(errorText('API_HTTP_ERROR', hintParams, 'en'), /invalid or unauthorized key/);
  assert.equal(errorText('FALLBACK_TO_LOCAL', {}, 'en'), 'Using the offline workspace enhancer');
  assert.equal(errorText('FALLBACK_TO_BUILTIN', {}, 'en'), 'External API unavailable — using the built-in model');
  assert.ok(Object.values(ERROR_EN).every(v => !/[\u4e00-\u9fa5]/.test(v)), 'English error table must not contain Chinese');
  assert.equal(errorText('NOPE', {}, 'en', 'fallback'), 'fallback');

  // 展示层必须同时接上错误码，code 才不会在英文界面里回退成中文原文
  const { createPanelHtml } = await import('./ui_panel.mjs');
  const { readFileSync } = await import('node:fs');
  const panelHtml = createPanelHtml({ locale: 'en' });
  const injectorSrc = readFileSync(new URL('./cdp_injector.mjs', import.meta.url), 'utf8');
  assert.match(panelHtml, /function E\(code, params, fallback\)/);
  assert.match(panelHtml, /params\.hintCode/);
  assert.match(panelHtml, /r\.fallbackCode \? E\(/);
  assert.match(injectorSrc, /errorMessages: \{ zh: ERROR_ZH, en: ERROR_EN \}/);
  assert.match(injectorSrc, /params\?\.hintCode/);
  assert.match(injectorSrc, /res\.fallbackCode \? trErr\(/);

  const empty = await enhancePrompt({ rawPrompt: '   ', settings: sanitizeSettings({}), productRoots: [] });
  assert.equal(empty.ok, false);
  assert.equal(empty.errorCode, 'EMPTY_DRAFT');
});

test('page runtime and panel html are syntactically valid when serialized', () => {
  const src = `(${pageInstallPromptEnhancerRuntime.toString()})`;
  assert.doesNotThrow(() => new Function(`return ${src};`));
  const html = createPanelHtml();
  const script = html.split('<script>')[1].split('</script>')[0];
  assert.doesNotThrow(() => new Function(script));
  assert.ok(!html.includes('${'));
});
