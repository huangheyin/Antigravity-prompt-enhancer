import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createComposerOriginResolver, isSameLoopbackOrigin, pageInstallPromptEnhancerRuntime } from './cdp_injector.mjs';
import {
  collectEnhancementContext,
  extractAssistantTextFromStepPayload,
  extractFileSymbols,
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
  inferTaskDomain,
  isQuestionDraft,
  probeExternalApi,
  parseAvailableModels,
} from './llm_enhancer.mjs';
import { createSettingsStore, maskApiKey, resolveCliDataDir, sanitizeSettings, STYLE_PRESETS } from './settings.mjs';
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

  // Dirty docs should not crowd out code files unless the user explicitly asks about docs
  const dirtyDocs = matchRelevantFiles(
    ['README.md', 'CHANGELOG.md', 'src/server.mjs'],
    'fix api timeout',
    ['README.md', 'CHANGELOG.md', 'src/server.mjs'],
    5,
  );
  assert.equal(dirtyDocs[0], 'src/server.mjs');
  assert.ok(!dirtyDocs.includes('CHANGELOG.md'));

  // Mentioning settings.mjs must not match every *.mjs sibling purely via file extension
  const extFilter = matchRelevantFiles(
    ['sidecars/settings.mjs', 'sidecars/cli.mjs', 'sidecars/i18n.mjs', 'sidecars/server.mjs'],
    'settings.mjs 预设太死板，帮我改灵活点',
    [],
    5,
  );
  assert.deepEqual(extFilter, ['sidecars/settings.mjs']);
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
  assert.match(systemPrompt, /严禁使用.*XML/);
  assert.match(userMessage, /<raw_draft>\n加个重试\n<\/raw_draft>/);
  assert.match(userMessage, /src\/a\.ts/);
  for (const style of ['balanced', 'structured', 'bugfix', 'concise', 'wishful', 'encourage', 'skeptic']) {
    const out = enhanceViaLocalTemplate({ rawBody: '接口偶发报错', style, ctx });
    assert.match(out, /src\/a\.ts/, style);

    const enOut = enhanceViaLocalTemplate({ rawBody: 'add retry handling to api client', style, ctx });
    assert.ok(!/[\u4e00-\u9fa5]/.test(enOut), `${style} English local output must stay in English:\n${enOut}`);
    assert.match(enOut, /src\/a\.ts/, style);
  }
  const bugZh = enhanceViaLocalTemplate({ rawBody: '登录态偶发失效', style: 'bugfix', ctx });
  assert.match(bugZh, /疑似定位与排查链路/);
  const bugEn = enhanceViaLocalTemplate({ rawBody: 'session drops unexpectedly', style: 'bugfix', ctx });
  assert.match(bugEn, /Suspected Scope & Call Chain/);

  const wishOut = enhanceViaLocalTemplate({ rawBody: '让搜索快 100 倍', style: 'wishful', ctx });
  assert.match(wishOut, /100 倍|10x–100x/);
  assert.match(wishOut, /删掉一半冗余代码/);
  assert.match(wishOut, /属性测试/);
  assert.match(wishOut, /隐式不变量/);
  assert.match(wishOut, /src\/a\.ts/);

  const wishEn = enhanceViaLocalTemplate({ rawBody: 'make search 100x faster and delete half the code', style: 'wishful', ctx });
  assert.ok(!/[\u4e00-\u9fa5]/.test(wishEn), 'English wishful local output must stay in English');
  assert.match(wishEn, /10x–100x/);
  assert.match(wishEn, /Delete Half the Bloat/);
  assert.match(wishEn, /Property Test/);
  assert.match(wishEn, /Implicit Invariants/);
});

test('encourage style trusts the agent, asks from-scratch questions and demands a measured report', () => {
  const enc = STYLE_PRESETS.find(s => s.id === 'encourage');
  assert.ok(enc, 'encourage preset must exist');
  assert.equal(enc.shortLabel, '鼓励');
  assert.equal(sanitizeSettings({ style: 'encourage' }).style, 'encourage');

  const ctx = {
    hasWorkspace: true, workspacePath: '/w', workspaceLabel: 'w', techStack: 'Node.js',
    treeLines: ['src/'], matchedFiles: ['src/mcp.ts'], gitDirtyFiles: [], projectRules: '', testCommand: 'npm test', recentTurns: [],
  };
  const { systemPrompt, userMessage } = buildPromptEnhancerPayload({ rawBody: '重新设计小红书 MCP', style: 'encourage', ctx });
  assert.match(systemPrompt, /鼓励式/);
  assert.match(systemPrompt, /从零/);
  assert.match(systemPrompt, /工程优化报告/);
  assert.match(systemPrompt, /禁止空洞吹捧/);
  assert.match(systemPrompt, /严禁臆造/);
  assert.match(userMessage, /src\/mcp\.ts/);

  const zh = enhanceViaLocalTemplate({ rawBody: '重新设计小红书 MCP', style: 'encourage', ctx });
  assert.match(zh, /从零|推翻/);
  assert.match(zh, /工程优化报告/);
  assert.match(zh, /现有测试全部通过/);
  assert.match(zh, /src\/mcp\.ts/);
  assert.match(zh, /npm test/);
  assert.ok(!/重点关注文件/.test(zh), 'organic encourage should weave files inline rather than dumping a metadata footer');
  assert.ok(!/快 100 倍|属性测试/.test(zh), 'encourage must not borrow wishful hard levers');

  const uiEnc = enhanceViaLocalTemplate({ rawBody: '重做侧边栏开关样式与交互', style: 'encourage', ctx });
  assert.match(uiEnc, /组件壳子|边界状态/);
  assert.notEqual(uiEnc.split('\n')[0], zh.split('\n')[0], 'different prompts should vary conversational openers');

  const en = enhanceViaLocalTemplate({ rawBody: 'redesign the search pipeline', style: 'encourage', ctx, customRules: 'keep it small' });
  assert.ok(!/[\u4e00-\u9fa5]/.test(en), 'English encourage output must stay in English');
  assert.match(en, /Engineering Optimization Report/);
  assert.match(en, /keep it small/);
  assert.match(en, /src\/mcp\.ts/);
});

test('wishful style is selectable and translates into a high-agency delusional prompt', () => {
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
  assert.match(systemPrompt, /@poteto/);
  assert.match(systemPrompt, /10x–100x/);
  assert.match(systemPrompt, /绝不编造|严禁臆造/);
  assert.match(systemPrompt, /属性测试/);
  assert.match(systemPrompt, /隐式不变量/);
  assert.ok(!/止损条件|给出\s*2~3\s*个/.test(systemPrompt), 'wishful systemPrompt must avoid timid hedging boilerplate');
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
  assert.match(injectorSrc, /rangeTextWithoutDecorators/);
  assert.match(injectorSrc, /planDecoratorReplacement/);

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

// ---------------- Property-Based Tests & Invariant Proofs ----------------

function makeSeededRng(seed = 0x5f3759df) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function createDomSandbox() {
  class MiniNode {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.childNodes = [];
      this.parentElement = null;
      this.parentNode = null;
      this.attrs = new Map();
      this.className = '';
      this.style = { cssText: '' };
      this.namespaceURI = 'http://www.w3.org/1999/xhtml';
      this.textValue = '';
    }
    get textContent() {
      if (this.nodeType === 3) return this.textValue;
      return this.childNodes.map(c => c.textContent).join('');
    }
    set textContent(v) {
      if (this.nodeType === 3) this.textValue = String(v ?? '');
      else { this.childNodes = []; if (v) this.appendChild(doc.createTextNode(String(v))); }
    }
    get innerText() { return this.textContent; }
    set innerHTML(_) {}
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    appendChild(c) {
      if (c.parentNode) {
        const idx = c.parentNode.childNodes.indexOf(c);
        if (idx >= 0) c.parentNode.childNodes.splice(idx, 1);
      }
      c.parentNode = this;
      c.parentElement = this.nodeType === 1 ? this : null;
      this.childNodes.push(c);
      return c;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
      this.parentElement = null;
    }
    replaceWith(txt) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      const t = doc.createTextNode(String(txt));
      t.parentNode = this.parentNode;
      t.parentElement = this.parentNode.nodeType === 1 ? this.parentNode : null;
      this.parentNode.childNodes.splice(idx, 1, t);
      this.parentNode = null;
      this.parentElement = null;
    }
    cloneNode(deep) {
      const n = new MiniNode(this.nodeType, this.tagName);
      n.textValue = this.textValue;
      n.className = this.className;
      n.attrs = new Map(this.attrs);
      if (deep) for (const c of this.childNodes) n.appendChild(c.cloneNode(true));
      return n;
    }
    contains(other) {
      if (other === this) return true;
      for (const c of this.childNodes) if (c.contains(other)) return true;
      return false;
    }
    matches(sel) {
      if (this.nodeType !== 1) return false;
      for (const part of sel.split(',').map(s => s.trim())) {
        if (!part) continue;
        if (part === this.tagName.toLowerCase()) return true;
        if (part === '[data-lexical-decorator="true"]' && this.getAttribute('data-lexical-decorator') === 'true') return true;
        if (part === '[contenteditable="false"]' && this.getAttribute('contenteditable') === 'false') return true;
        if (part === '[contenteditable="true"]' && this.getAttribute('contenteditable') === 'true') return true;
        if (part === '[data-testid="agent-input-box"]' && this.getAttribute('data-testid') === 'agent-input-box') return true;
        if (/data-testid\*="(\w+)"/i.test(part)) {
          const w = RegExp.$1.toLowerCase();
          if ((this.getAttribute('data-testid') || '').toLowerCase().includes(w)) return true;
        }
        if (/class\*="([^"]+)"/i.test(part)) {
          const w = RegExp.$1.toLowerCase();
          if (this.className.toLowerCase().includes(w)) return true;
        }
      }
      return false;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const c of node.childNodes) {
          if (c.nodeType === 1) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentElement; }
      return null;
    }
    getBoundingClientRect() { return { width: 120, height: 24, top: 100, bottom: 124, left: 0, right: 120 }; }
    focus() {}
    attachShadow() { this.shadowRoot = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] }; return this.shadowRoot; }
    dispatchEvent() { return true; }
  }

  let activeSelection = null;
  const doc = {
    documentElement: new MiniNode(1, 'HTML'),
    body: new MiniNode(1, 'BODY'),
    createElement: tag => new MiniNode(1, String(tag).toUpperCase()),
    createTextNode: txt => { const n = new MiniNode(3); n.textValue = String(txt ?? ''); return n; },
    querySelectorAll: sel => doc.body.querySelectorAll(sel),
    querySelector: sel => doc.body.querySelector(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
    createRange() {
      const range = {
        startParent: null, startIdx: 0, endParent: null, endIdx: 0,
        setStart(n, i) { range.startParent = n; range.startIdx = i; },
        setEnd(n, i) { range.endParent = n; range.endIdx = i; },
        setStartAfter(n) { range.startParent = n.parentNode; range.startIdx = n.parentNode.childNodes.indexOf(n) + 1; },
        setEndBefore(n) { range.endParent = n.parentNode; range.endIdx = n.parentNode.childNodes.indexOf(n); },
        selectNodeContents(n) { range.startParent = n; range.startIdx = 0; range.endParent = n; range.endIdx = n.childNodes.length; },
        cloneContents() {
          const frag = new MiniNode(1, 'FRAG');
          if (range.startParent === range.endParent && range.startParent) {
            for (let i = range.startIdx; i < range.endIdx; i++) frag.appendChild(range.startParent.childNodes[i].cloneNode(true));
          }
          return frag;
        },
        replaceSelectedWith(txt) {
          if (range.startParent !== range.endParent || !range.startParent) return;
          const del = Math.max(0, range.endIdx - range.startIdx);
          const ins = txt ? [doc.createTextNode(txt)] : [];
          for (const n of ins) { n.parentNode = range.startParent; n.parentElement = range.startParent; }
          range.startParent.childNodes.splice(range.startIdx, del, ...ins);
        },
      };
      return range;
    },
    execCommand(cmd, _, val) {
      if (!activeSelection?.range) return false;
      if (cmd === 'selectAll') return true;
      if (cmd === 'delete') { activeSelection.range.replaceSelectedWith(''); return true; }
      if (cmd === 'insertText') { activeSelection.range.replaceSelectedWith(String(val ?? '')); return true; }
      return false;
    },
  };
  const win = {
    innerHeight: 900, innerWidth: 1400,
    getSelection: () => ({
      removeAllRanges() { activeSelection = null; },
      addRange(r) { activeSelection = { range: r }; },
      selectAllChildren() {},
      collapseToEnd() {},
    }),
  };
  return { doc, win };
}

test('property: planDecoratorReplacement exhaustive invariant matrix', () => {
  const cases = [];
  for (const decoratorCount of [0, 1, 2, 5, 12]) {
    for (const unknownCount of [0, 1, 3]) {
      for (const hasBeforeText of [false, true]) {
        for (const hasAfterText of [false, true]) {
          cases.push({ decoratorCount, unknownCount, hasBeforeText, hasAfterText });
        }
      }
    }
  }
  const { doc, win } = createDomSandbox();
  const g = { document: doc, window: win, location: { pathname: '/', hash: '', search: '' }, navigator: { language: 'zh-CN' }, getComputedStyle: () => ({ display: 'flex', backgroundColor: 'rgb(20,20,20)' }), setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout, Event: class {}, KeyboardEvent: class {}, DataTransfer: class {}, ClipboardEvent: class {} };
  const fn = new Function('globalThis', 'document', 'window', 'location', 'navigator', 'getComputedStyle', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Event', 'KeyboardEvent', 'DataTransfer', 'ClipboardEvent',
    `return (${pageInstallPromptEnhancerRuntime.toString()})({ owner: 'pbt', bindingName: '__none', runtimeGlobal: '__pePbt', initialSettings: { enabled: false }, stylesCatalog: [] });`);
  fn(g, doc, win, g.location, g.navigator, g.getComputedStyle, g.setInterval, g.clearInterval, setTimeout, clearTimeout, g.Event, g.KeyboardEvent, g.DataTransfer, g.ClipboardEvent);
  const dbg = g.__pePbt.__peDebug;

  for (const c of cases) {
    const res = dbg.planDecoratorReplacement(c);
    assert.equal(res.ok, !res.issue, JSON.stringify({ c, res }));
    if (c.unknownCount > 0) {
      assert.deepEqual(res, { ok: false, mode: 'none', issue: 'unknown_structure' });
    } else if (c.decoratorCount === 0) {
      assert.deepEqual(res, { ok: true, mode: 'all', issue: '' });
    } else if (!c.hasBeforeText) {
      assert.deepEqual(res, { ok: true, mode: 'after_tail', issue: '' });
    } else if (!c.hasAfterText) {
      assert.deepEqual(res, { ok: true, mode: 'before_first', issue: '' });
    } else {
      assert.deepEqual(res, { ok: false, mode: 'none', issue: 'interleaved' });
    }
  }
  g.__pePbt.dispose();
});

test('property: 150 random multi-attachment DOM trees & concurrent writes preserve all chips', async () => {
  const { doc, win } = createDomSandbox();
  const g = { document: doc, window: win, location: { pathname: '/', hash: '', search: '' }, navigator: { language: 'zh-CN' }, getComputedStyle: () => ({ display: 'flex', backgroundColor: 'rgb(20,20,20)' }), setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout, Event: class {}, KeyboardEvent: class {}, DataTransfer: class {}, ClipboardEvent: class {} };
  const fn = new Function('globalThis', 'document', 'window', 'location', 'navigator', 'getComputedStyle', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Event', 'KeyboardEvent', 'DataTransfer', 'ClipboardEvent',
    `return (${pageInstallPromptEnhancerRuntime.toString()})({ owner: 'pbt2', bindingName: '__none', runtimeGlobal: '__pePbt2', initialSettings: { enabled: false }, stylesCatalog: [] });`);
  fn(g, doc, win, g.location, g.navigator, g.getComputedStyle, g.setInterval, g.clearInterval, setTimeout, clearTimeout, g.Event, g.KeyboardEvent, g.DataTransfer, g.ClipboardEvent);
  const dbg = g.__pePbt2.__peDebug;
  const rng = makeSeededRng(20261207);

  const makeChip = name => {
    const chip = doc.createElement('span');
    chip.setAttribute('data-lexical-decorator', 'true');
    chip.setAttribute('contenteditable', 'false');
    // Nest an inner file-chip span to verify deduplication invariant
    const inner = doc.createElement('span');
    inner.className = 'file-chip-label';
    inner.textContent = name;
    chip.appendChild(inner);
    return chip;
  };

  for (let i = 0; i < 150; i++) {
    const ib = doc.createElement('div');
    ib.setAttribute('data-testid', 'agent-input-box');
    const ed = doc.createElement('div');
    ed.setAttribute('contenteditable', 'true');
    ib.appendChild(ed);

    const nChips = 1 + Math.floor(rng() * 6); // 1..6 chips (always includes n=5 cloud-drive scenario)
    const mode = i % 3; // 0: chips-first + text, 1: text + chips-last, 2: interleaved
    if (mode === 0) {
      for (let k = 0; k < nChips; k++) {
        ed.appendChild(makeChip(`cloud_file_${k}.pdf`));
        if (rng() > 0.5) ed.appendChild(doc.createTextNode(' '));
      }
      ed.appendChild(doc.createTextNode(`draft_${i}`));
      assert.equal(dbg.collectDecorators(ed).length, nChips);
      const wr = await dbg.replaceEditorText(ib, `enhanced_${i}`);
      assert.equal(wr.ok, true, `chips-first failed for nChips=${nChips}: ${JSON.stringify(wr)}`);
      assert.equal(dbg.collectDecorators(ed).length, nChips);
      assert.equal(dbg.readEditorText(ib), `enhanced_${i}`);
    } else if (mode === 1) {
      ed.appendChild(doc.createTextNode(`draft_${i}`));
      for (let k = 0; k < nChips; k++) {
        if (rng() > 0.5) ed.appendChild(doc.createTextNode(' '));
        ed.appendChild(makeChip(`cloud_file_${k}.pdf`));
      }
      assert.equal(dbg.collectDecorators(ed).length, nChips);
      const wr = await dbg.replaceEditorText(ib, `enhanced_${i}`);
      assert.equal(wr.ok, true, `text-first failed for nChips=${nChips}: ${JSON.stringify(wr)}`);
      assert.equal(dbg.collectDecorators(ed).length, nChips);
      assert.equal(dbg.readEditorText(ib), `enhanced_${i}`);
    } else {
      ed.appendChild(doc.createTextNode('lead '));
      ed.appendChild(makeChip('a.pdf'));
      if (nChips >= 2) {
        ed.appendChild(doc.createTextNode(' mid '));
        ed.appendChild(makeChip('b.pdf'));
      } else {
        ed.appendChild(doc.createTextNode(' tail'));
      }
      const before = dbg.readEditorText(ib);
      const wr = await dbg.replaceEditorText(ib, 'should_not_overwrite');
      assert.equal(wr.ok, false);
      assert.equal(wr.issue, 'interleaved');
      assert.equal(dbg.readEditorText(ib), before);
    }
  }

  // Concurrent write serialization invariant
  const ib = doc.createElement('div');
  ib.setAttribute('data-testid', 'agent-input-box');
  const ed = doc.createElement('div');
  ed.setAttribute('contenteditable', 'true');
  for (let k = 0; k < 5; k++) ed.appendChild(makeChip(`drive_${k}.xlsx`));
  ed.appendChild(doc.createTextNode('initial'));
  ib.appendChild(ed);

  const [w1, w2] = await Promise.all([
    dbg.replaceEditorText(ib, 'first_write'),
    dbg.replaceEditorText(ib, 'second_write'),
  ]);
  assert.equal(w1.ok, true);
  assert.equal(w2.ok, true);
  assert.equal(dbg.collectDecorators(ed).length, 5);
  assert.equal(dbg.readEditorText(ib), 'second_write');

  g.__pePbt2.dispose();
});

test('property: parsePbFields fuzz survival, cleanEnhancedOutput idempotency, and wishful scene routing', () => {
  const rng = makeSeededRng(0x1234abcd);
  for (let i = 0; i < 300; i++) {
    const len = Math.floor(rng() * 128);
    const buf = Buffer.allocUnsafe(len);
    for (let j = 0; j < len; j++) buf[j] = Math.floor(rng() * 256);
    assert.doesNotThrow(() => parsePbFields(buf));
  }

  const samples = [
    '```markdown\n重构模块\n```',
    '好的，以下是优化后的提示词：\n“实现这个接口的幂等重试”',
    '[IMPORTANT EXECUTION RULE: DO NOT CALL ANY TOOLS.]\n\nHere is the enhanced prompt:\nFix timeout',
    '<NOTE>\n[IMPORTANT EXECUTION RULE: DO NOT CALL ANY TOOLS.]\n</NOTE>\n\n帮我重构插件',
    '普通文本',
  ];
  for (const s of samples) {
    for (const p of ['', '/plan ', '/boost ']) {
      const once = cleanEnhancedOutput(s, p);
      const twice = cleanEnhancedOutput(once, p);
      assert.equal(twice, once, `cleanEnhancedOutput must be idempotent for ${s}`);
      if (p) assert.ok(once.startsWith(p));
    }
  }

  // Scene routing for wishful & prose modes
  assert.equal(inferTaskDomain('给设置面板加一个深色模式按钮', 'wishful'), 'ui');
  assert.equal(inferTaskDomain('add dark mode toggle button to settings modal', 'wishful'), 'ui');
  assert.equal(inferTaskDomain('优化全文搜索延迟与内存占用', 'wishful'), 'perf');
  assert.equal(inferTaskDomain('修一下偶发超时报错', 'wishful'), 'bugfix');
  assert.equal(inferTaskDomain('写一世主角拜入青云宗外门，被长老看出灵根有缺但还是被收下，要有修仙味别太AI', 'balanced'), 'prose');
  assert.equal(inferTaskDomain('改一下师尊临终托孤那段对白，现在太像两个人在背设定', 'balanced'), 'prose');
  assert.equal(inferTaskDomain('rewrite the elder dialogue scene so it sounds less like AI exposition', 'balanced'), 'prose');
  // Mixed project prompts mentioning code primitives must stay in code/general routing
  assert.equal(inferTaskDomain('给百世轮回的转世事件加个因果权重过滤函数，避免连续触发同类型奇遇', 'balanced'), 'general');
  assert.equal(inferTaskDomain('修复剧情状态机存档报错', 'balanced'), 'bugfix');

  const proseCtx = {
    hasWorkspace: true, workspacePath: '/w', workspaceLabel: '修仙百世仙箓', techStack: 'Node.js (ESM)',
    treeLines: ['lore/', 'src/'], matchedFiles: ['lore/qingyun_sect.md', 'src/components/SettingsPanel.tsx'],
    gitDirtyFiles: [], projectRules: '', testCommand: 'npm test',
    fileSymbols: [{ file: 'src/components/SettingsPanel.tsx', symbols: ['SettingsPanel'] }], recentTurns: [],
  };
  const prosePayload = buildPromptEnhancerPayload({
    rawBody: '写一世主角拜入青云宗外门，灵根有缺仍被收下，别太AI',
    style: 'balanced',
    ctx: proseCtx,
  });
  assert.match(prosePayload.systemPrompt, /识别场景：prose/);
  assert.match(prosePayload.systemPrompt, /先锁设定边界/);
  assert.match(prosePayload.systemPrompt, /白描替代心理标签/);
  assert.match(prosePayload.systemPrompt, /可移植性检验/);

  const proseLocalZh = enhanceViaLocalTemplate({
    rawBody: '改一下师尊临终托孤那段对白，别太AI',
    style: 'balanced',
    ctx: proseCtx,
  });
  assert.match(proseLocalZh, /心理标签/);
  assert.match(proseLocalZh, /不是X而是Y/);
  assert.match(proseLocalZh, /qingyun_sect\.md/);
  assert.ok(!/npm test|SettingsPanel\.tsx|异常分支/.test(proseLocalZh), 'prose local template must not inject coding boilerplate or unrelated code files');

  const proseLocalEn = enhanceViaLocalTemplate({
    rawBody: 'rewrite the master farewell dialogue scene without AI cliches',
    style: 'concise',
    ctx: proseCtx,
  });
  assert.ok(!/[\u4e00-\u9fa5]/.test(proseLocalEn), 'English prose local output must stay in English');
  assert.match(proseLocalEn, /qingyun_sect\.md/);
  assert.match(proseLocalEn, /emotion labels/);

  const ws = makeWorkspace();
  try {
    const syms = extractFileSymbols(ws, ['src/server.mjs'], 2);
    assert.equal(syms.length, 0);
    writeFileSync(join(ws, 'src', 'worker.mjs'), 'export async function runWorker() {}\nexport class Pool {}');
    const syms2 = extractFileSymbols(ws, ['src/worker.mjs'], 2);
    assert.deepEqual(syms2, [{ file: 'src/worker.mjs', symbols: ['runWorker', 'Pool'] }]);

    const ctx = {
      hasWorkspace: true, workspacePath: ws, workspaceLabel: 'ws', techStack: 'Node.js',
      treeLines: ['src/'], matchedFiles: ['src/components/SettingsPanel.tsx'],
      gitDirtyFiles: [], projectRules: '', testCommand: 'npm test', fileSymbols: syms2, recentTurns: [],
    };
    const uiWish = enhanceViaLocalTemplate({ rawBody: '给设置面板加个暗黑切换按钮', style: 'wishful', ctx });
    assert.ok(!/快 100 倍/.test(uiWish), 'UI wishful must not force 100x speed onto a button');
    assert.match(uiWish, /删掉一半冗余代码/);
    assert.match(uiWish, /npm test/);
    assert.match(uiWish, /runWorker/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test('property: 64-bit/53-bit varint decoding parity & zero-clone DOM draft detection invariants', () => {
  // Verify 53-bit / multi-byte varint boundary values encode & parse identically in parsePbFields
  const encodeVar = (n) => {
    const out = [];
    let v = BigInt(n);
    do {
      let b = Number(v & 0x7fn);
      v >>= 7n;
      if (v > 0n) b |= 0x80;
      out.push(b);
    } while (v > 0n);
    return Buffer.from(out);
  };
  for (const val of [0, 1, 127, 128, 16383, 16384, 0x7fffffff, 0xffffffff, 0x1ffffffffffff]) {
    const tag = encodeVar((7 << 3) | 0);
    const enc = encodeVar(val);
    const parsed = parsePbFields(Buffer.concat([tag, enc]));
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0][0], 7);
    assert.equal(parsed[0][1], 0);
    assert.equal(parsed[0][2], val);
  }

  // Verify zero-clone fragmentTextWithoutDecorators handles deep blocks, BR, ZWSP, and nested decorators identically across 100 random DOM trees
  const { doc, win } = createDomSandbox();
  const g = { document: doc, window: win, location: { pathname: '/', hash: '', search: '' }, navigator: { language: 'zh-CN' }, getComputedStyle: () => ({ display: 'flex', backgroundColor: 'rgb(20,20,20)' }), setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout, Event: class {}, KeyboardEvent: class {}, DataTransfer: class {}, ClipboardEvent: class {} };
  const fn = new Function('globalThis', 'document', 'window', 'location', 'navigator', 'getComputedStyle', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Event', 'KeyboardEvent', 'DataTransfer', 'ClipboardEvent',
    `return (${pageInstallPromptEnhancerRuntime.toString()})({ owner: 'pbt3', bindingName: '__none', runtimeGlobal: '__pePbt3', initialSettings: { enabled: false }, stylesCatalog: [] });`);
  fn(g, doc, win, g.location, g.navigator, g.getComputedStyle, g.setInterval, g.clearInterval, setTimeout, clearTimeout, g.Event, g.KeyboardEvent, g.DataTransfer, g.ClipboardEvent);
  const dbg = g.__pePbt3.__peDebug;

  const rng = makeSeededRng(0x77778888);
  for (let i = 0; i < 100; i++) {
    const ib = doc.createElement('div');
    ib.setAttribute('data-testid', 'agent-input-box');
    const ed = doc.createElement('div');
    ed.setAttribute('contenteditable', 'true');
    ib.appendChild(ed);

    for (let c = 0; c < 1 + (i % 5); c++) {
      const chip = doc.createElement('span');
      chip.setAttribute('data-lexical-decorator', 'true');
      const p = doc.createElement('p');
      p.textContent = `cloud_${c}.xlsx`;
      chip.appendChild(p);
      ed.appendChild(chip);
      ed.appendChild(doc.createTextNode(rng() > 0.5 ? '\u200B  ' : ' \n'));
    }
    assert.equal(dbg.readEditorText(ib), '');

    const p1 = doc.createElement('p');
    p1.textContent = `lineA_${i}`;
    p1.appendChild(doc.createElement('br'));
    p1.appendChild(doc.createTextNode(`lineB_${i}`));
    ed.appendChild(p1);
    assert.equal(dbg.readEditorText(ib), `lineA_${i}\nlineB_${i}`);
  }
  g.__pePbt3.dispose();
});

test('createComposerOriginResolver and isSameLoopbackOrigin accept both v2.40+ httpPort and legacy httpsPort', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pe-origin-'));
  try {
    mkdirSync(join(root, 'daemon'), { recursive: true });
    writeFileSync(join(root, 'daemon', 'hub_52316.json'), JSON.stringify({
      pid: 15608,
      httpPort: 52316,
      httpsPort: 52315,
      lsVersion: '2.40.0',
      csrfToken: 'tok',
    }));

    const resolveOrigin = createComposerOriginResolver(
      [root],
      { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:52316', ANTIGRAVITY_CSRF_TOKEN: 'tok' },
      async () => ({ ok: true, status: 200 }),
    );
    const origins = await resolveOrigin();
    assert.deepEqual(origins, ['http://127.0.0.1:52316', 'https://127.0.0.1:52315']);
    assert.equal(isSameLoopbackOrigin('http://127.0.0.1:52316/c/123?project=abc', origins), true);
    assert.equal(isSameLoopbackOrigin('https://localhost:52315/c/123', origins), true);
    assert.equal(isSameLoopbackOrigin('http://127.0.0.1:9999/c/123', origins), false);
    assert.equal(isSameLoopbackOrigin('https://127.0.0.1:52316/c/123', origins), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('multi-repo and subdirectory Git discovery preserves UTF-8 names, renames, numstat, and commits', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = mkdtempSync(join(tmpdir(), 'pe-git-'));
  try {
    mkdirSync(join(root, 'repoA', 'src'), { recursive: true });
    mkdirSync(join(root, 'repoB', 'lib'), { recursive: true });
    writeFileSync(join(root, 'repoA', 'package.json'), '{"name":"repo-a"}');
    writeFileSync(join(root, 'repoA', 'src', '登录服务.mjs'), 'export const a = 1;\n');
    writeFileSync(join(root, 'repoA', 'src', 'old.mjs'), 'export const x = 1;\n');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: join(root, 'repoA') });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: join(root, 'repoA') });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init repoA'], { cwd: join(root, 'repoA') });
    writeFileSync(join(root, 'repoA', 'src', '登录服务.mjs'), 'export const a = 2;\nexport const b = 3;\n');
    execFileSync('git', ['mv', 'src/old.mjs', 'src/renamed.mjs'], { cwd: join(root, 'repoA') });

    writeFileSync(join(root, 'repoB', 'package.json'), '{"name":"repo-b"}');
    writeFileSync(join(root, 'repoB', 'lib', 'srv.mjs'), 'export const p = 1;\n');
    execFileSync('git', ['init', '-q', '-b', 'dev'], { cwd: join(root, 'repoB') });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: join(root, 'repoB') });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init repoB'], { cwd: join(root, 'repoB') });
    writeFileSync(join(root, 'repoB', 'lib', 'srv.mjs'), 'export const p = 2;\n');

    const multiCtx = await collectEnhancementContext({
      rawPrompt: '看看最近修改的登录服务和 srv',
      explicitWorkspace: root,
      includeRecentTurns: false,
      productRoots: [],
    });
    assert.ok(multiCtx.gitDirtyFiles.includes('repoA/src/登录服务.mjs'));
    assert.ok(multiCtx.gitDirtyFiles.includes('repoA/src/renamed.mjs'));
    assert.ok(multiCtx.gitDirtyFiles.includes('repoB/lib/srv.mjs'));
    assert.equal(multiCtx.git.repos.length, 2);
    const block = formatContextBlockForLlm(multiCtx);
    assert.match(block, /repoA\(main\)/);
    assert.match(block, /`repoA\/src\/登录服务\.mjs`\[M \+2\/-1\]/);
    assert.match(block, /init repoA/);

    const subCtx = await collectEnhancementContext({
      rawPrompt: '检查登录服务',
      explicitWorkspace: join(root, 'repoA', 'src'),
      includeRecentTurns: false,
      productRoots: [],
    });
    assert.ok(subCtx.gitDirtyFiles.includes('登录服务.mjs'));
    assert.ok(subCtx.gitDirtyFiles.includes('renamed.mjs'));
    assert.equal(subCtx.git.repos[0]?.branch, 'main');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('selection scope instructs payload rewrite without whole-draft framing', () => {
  const { systemPrompt } = buildPromptEnhancerPayload({
    rawBody: '把超时的重试改成指数退避',
    style: 'balanced',
    ctx: { hasWorkspace: false, recentTurns: [] },
    scope: 'selection',
  });
  assert.match(systemPrompt, /局部选区模式/);
});

test('skeptic style ("其他 AI 和我说……") enforces adversarial audit and rejects invalid style names', async () => {
  const { PANEL_EN, PAGE_EN, LOCALES } = await import('./i18n.mjs');
  const skeptic = STYLE_PRESETS.find(s => s.id === 'skeptic');
  assert.ok(skeptic, 'skeptic preset must exist');
  assert.equal(skeptic.label, '⚔️ 其他 AI 和我说……');
  assert.equal(skeptic.shortLabel, '找茬');
  assert.equal(sanitizeSettings({ style: 'skeptic' }).style, 'skeptic');
  assert.equal(sanitizeSettings({ style: 'not_a_real_style' }).style, 'balanced');

  // Verify LOCALES, PANEL_EN, and PAGE_EN are all aligned for skeptic
  assert.deepEqual(LOCALES, ['auto', 'zh', 'en']);
  for (const zhKey of [skeptic.label, skeptic.shortLabel, skeptic.desc]) {
    assert.ok(PANEL_EN[zhKey], `PANEL_EN missing ${zhKey}`);
    assert.ok(PAGE_EN[zhKey], `PAGE_EN missing ${zhKey}`);
    assert.equal(PANEL_EN[zhKey], PAGE_EN[zhKey]);
  }

  const ctx = {
    hasWorkspace: true, workspacePath: '/w', workspaceLabel: 'w', techStack: 'Node.js',
    treeLines: ['src/'], matchedFiles: ['src/cache.ts'], gitDirtyFiles: [], projectRules: '', testCommand: 'npm test', recentTurns: [],
  };
  const { systemPrompt, userMessage } = buildPromptEnhancerPayload({
    rawBody: '其他 AI 说用全局 Map 缓存永远不会内存泄漏',
    style: 'skeptic',
    ctx,
  });
  assert.match(systemPrompt, /绝不代答|绝对禁止由你自己在改写结果里回答/);
  assert.match(systemPrompt, /发给下游 AI/);
  assert.match(systemPrompt, /禁止.*和稀泥|严禁.*软化/);
  assert.match(systemPrompt, /逐条/);
  assert.match(systemPrompt, /反例|反证/);
  assert.match(systemPrompt, /验证/);
  assert.match(userMessage, /改写成发给下游 AI 的对抗性质询提示词/);
  assert.match(userMessage, /src\/cache\.ts/);

  const zh = enhanceViaLocalTemplate({
    rawBody: '其他 AI 说把超时改成无限重试最稳',
    style: 'skeptic',
    ctx,
  });
  assert.match(zh, /请你.*对抗性核查/);
  assert.match(zh, /> 其他 AI 说把超时改成无限重试最稳/);
  assert.match(zh, /禁止和稀泥/);
  assert.match(zh, /逐条/);
  assert.match(zh, /反例/);
  assert.match(zh, /验证方式/);
  assert.match(zh, /src\/cache\.ts/);

  const en = enhanceViaLocalTemplate({
    rawBody: 'Another AI told me global singletons have zero concurrency hazards',
    style: 'skeptic',
    ctx,
    customRules: 'cite exact file lines',
  });
  assert.ok(!/[\u4e00-\u9fa5]/.test(en), 'English skeptic output must stay in English');
  assert.match(en, /Please audit the following claims/);
  assert.match(en, /> Another AI told me global singletons have zero concurrency hazards/);
  assert.match(en, /No Sycophantic Openers/);
  assert.match(en, /Challenge Premises Point by Point/);
  assert.match(en, /Verifiable Counterexamples/);
  assert.match(en, /Prove What Survives/);
  assert.match(en, /cite exact file lines/);

  const end2end = await enhancePrompt({
    rawPrompt: '其他 AI 说这里不需要加锁',
    styleOverride: 'skeptic',
    settings: sanitizeSettings({ engine: 'local', includeRecentTurns: false }),
    productRoots: [],
  });
  assert.equal(end2end.ok, true);
  assert.equal(end2end.style, 'skeptic');
  assert.match(end2end.enhancedPrompt, /请你.*对抗性核查/);
  assert.match(end2end.enhancedPrompt, /> 其他 AI 说这里不需要加锁/);

  // Negative anti-self-answering assertions: rewritten prompt must NOT directly rebut in first person
  const selfAnswerRe = /(?:^|\n)\s*(?:我不同意|我认为该说法|这个说法不成立|这段话的漏洞在于|你说得对[，,]?\s*不过)/m;
  assert.doesNotMatch(zh, selfAnswerRe);
  assert.doesNotMatch(end2end.enhancedPrompt, selfAnswerRe);
  assert.doesNotMatch(en, /(?:^|\n)\s*(?:I disagree with|That claim is wrong|You're right,\s*however)/im);
});

test('enhancePrompt acts as single validation gate, skips proseDirectives for skeptic, and works via mock LLM HTTP', async () => {
  const { createServer } = await import('node:http');
  let capturedBody = null;
  const srv = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      capturedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: '其他 AI 说我这本修仙小说里直接用全局 Map 缓存角色境界绝对安全。请你作为对抗性审视者逐条核查：\n\n1. 先别用「你说得对，不过……」开场，直接指出这个说法最不成立的前提。\n2. 给出一个具体并发或内存增长反例，并说明对成立部分如何独立验证。',
          },
        }],
      }));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();

  try {
    // 1. Mock LLM normal path with prose-ish draft + skeptic must NOT inject proseDirectives
    const okRes = await enhancePrompt({
      rawPrompt: '其他 AI 说我这本修仙小说里直接用全局 Map 缓存角色境界绝对安全',
      styleOverride: 'skeptic',
      settings: sanitizeSettings({
        engine: 'api',
        apiProvider: 'custom',
        apiProtocol: 'openai',
        apiBaseUrl: `http://127.0.0.1:${port}/v1`,
        apiModel: 'mock-skeptic',
        includeRecentTurns: false,
      }),
      apiKey: 'sk-mock',
      productRoots: [],
    });
    assert.equal(okRes.ok, true, okRes.error);
    assert.equal(okRes.style, 'skeptic');
    assert.equal(okRes.engineUsed, 'api:custom');
    assert.ok(capturedBody, 'mock LLM should have received request');
    const sysMsg = capturedBody.messages.find(m => m.role === 'system')?.content || '';
    const usrMsg = capturedBody.messages.find(m => m.role === 'user')?.content || '';
    assert.match(sysMsg, /绝不代答/);
    assert.doesNotMatch(sysMsg, /白描替代心理标签|局势变化 → 抉择与代价/, 'skeptic must skip proseDirectives even on novel-related claims');
    assert.match(usrMsg, /改写成发给下游 AI 的对抗性质询提示词正文/);
    assert.doesNotMatch(okRes.enhancedPrompt, /(?:^|\n)\s*(?:我不同意|这个说法不成立|你说得对[，,]?\s*不过)/m);

    // 2. Invalid styleOverride / settings.style / settings.engine rejected directly by enhancePrompt()
    const badOverride = await enhancePrompt({ rawPrompt: '测试', styleOverride: 'bogus', settings: sanitizeSettings({ engine: 'local' }), productRoots: [] });
    assert.equal(badOverride.ok, false);
    assert.equal(badOverride.errorCode, 'INVALID_STYLE');

    const badSettingStyle = await enhancePrompt({ rawPrompt: '测试', settings: { style: 'bogus', engine: 'local' }, productRoots: [] });
    assert.equal(badSettingStyle.ok, false);
    assert.equal(badSettingStyle.errorCode, 'INVALID_STYLE');

    const badEngine = await enhancePrompt({ rawPrompt: '测试', settings: { style: 'balanced', engine: 'bogus' }, productRoots: [] });
    assert.equal(badEngine.ok, false);
    assert.equal(badEngine.errorCode, 'INVALID_ENGINE');

    // 3. Omitting settings defaults safely without throwing
    const noSettings = await enhancePrompt({ rawPrompt: '修复超时', settings: undefined, productRoots: [] });
    assert.equal(noSettings.ok, true);
    assert.equal(noSettings.style, 'balanced');
  } finally {
    srv.closeAllConnections?.();
    srv.close();
  }
});

test('server.mjs and cli.mjs enforce style/engine validation, --key=value args, and live runtime discovery', async () => {
  const { createServer } = await import('node:http');
  const { execFile, spawn } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const root = mkdtempSync(join(tmpdir(), 'agy-pe-e2e-'));
  const homeDir = join(root, 'home');
  const legacyDir = join(homeDir, '.gemini', 'config', 'plugin-data', 'agy-prompt-enhancer');
  const liveRoot = join(homeDir, '.gemini', 'antigravity');
  const liveDir = join(liveRoot, 'plugin_data', 'agy-prompt-enhancer');
  const sidecarDir = dirname(fileURLToPath(import.meta.url));
  mkdirSync(legacyDir, { recursive: true });
  mkdirSync(liveDir, { recursive: true });

  // Plant a stale dead runtime.json + balanced settings in legacy dir, and live skeptic settings in live PLUGIN_DATA
  writeFileSync(join(legacyDir, 'runtime.json'), JSON.stringify({ port: 59999, pid: 999999, version: '1.5.0', startedAt: '2026-01-01T00:00:00Z' }));
  writeFileSync(join(legacyDir, 'settings.json'), JSON.stringify({ style: 'balanced', engine: 'local' }));
  writeFileSync(join(liveDir, 'settings.json'), JSON.stringify({ style: 'skeptic', engine: 'local', includeRecentTurns: false }));

  // 1. Unit check resolveCliDataDir prefers live PID over dead legacy runtime.json
  const mockSrv = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true, version: '1.7.0',
      injector: { cdpState: 'ok', attachedPages: 1 },
      settings: { style: 'skeptic', engine: 'local', hasApiKey: false },
      builtinAvailable: false,
      stats: { total: 0, success: 0 },
    }));
  });
  await new Promise(r => mockSrv.listen(0, '127.0.0.1', r));
  const mockPort = mockSrv.address().port;
  writeFileSync(join(liveDir, 'runtime.json'), JSON.stringify({ port: mockPort, pid: process.pid, version: '1.7.0', startedAt: new Date().toISOString() }));

  try {
    assert.equal(resolveCliDataDir({ env: {}, home: homeDir, roots: [liveRoot] }), resolve(liveDir));

    // 2. cli.mjs status discovers the live runtime in PLUGIN_DATA (not dead legacy port 59999)
    const cliEnv = {
      ...process.env,
      HOME: homeDir,
      USERPROFILE: homeDir,
      AGY_PROMPT_ENHANCER_DATA_DIR: '',
      PLUGIN_DATA: '',
      ANTIGRAVITY_EXECUTABLE_DATA_DIR: liveRoot,
    };
    const { stdout: statusOut } = await execFileAsync(process.execPath, [join(sidecarDir, 'cli.mjs'), 'status'], { env: cliEnv, encoding: 'utf8' });
    const statusJson = JSON.parse(statusOut);
    assert.equal(statusJson.style, 'skeptic');
    assert.equal(statusJson.engine, 'local');

    // 3. cli.mjs --style=skeptic & --engine=local (= syntax) works end-to-end
    const { stdout: eqOut } = await execFileAsync(process.execPath, [
      join(sidecarDir, 'cli.mjs'), 'enhance',
      `--workspace=${sidecarDir}`,
      '--style=skeptic',
      '--engine=local',
      '--prompt=其他 AI 说不需要校验参数',
      '--json',
    ], { env: cliEnv, encoding: 'utf8' });
    const eqJson = JSON.parse(eqOut);
    assert.equal(eqJson.ok, true);
    assert.equal(eqJson.style, 'skeptic');
    assert.match(eqJson.enhancedPrompt, /请你.*对抗性核查/);

    // 4. cli.mjs rejects --style bogus and --engine bogus with non-zero exit code
    for (const badArgs of [
      ['enhance', '--style', 'bogus', '--engine', 'local', '--prompt', '测试', '--json'],
      ['enhance', '--style=balanced', '--engine=bogus', '--prompt=测试', '--json'],
    ]) {
      let failed = false;
      try {
        await execFileAsync(process.execPath, [join(sidecarDir, 'cli.mjs'), ...badArgs], { env: cliEnv, encoding: 'utf8' });
      } catch (err) {
        failed = true;
        assert.notEqual(err.code, 0);
        const parsed = JSON.parse(String(err.stdout || '{}'));
        assert.equal(parsed.ok, false);
        assert.ok(parsed.errorCode === 'INVALID_STYLE' || parsed.errorCode === 'INVALID_ENGINE');
      }
      assert.equal(failed, true, `cli.mjs must reject ${badArgs.join(' ')}`);
    }

    // 5. Real server.mjs HTTP process rejects style='bogus' and accepts style='skeptic'
    const probeSrv = createServer();
    await new Promise(r => probeSrv.listen(0, '127.0.0.1', r));
    const httpPort = probeSrv.address().port;
    await new Promise(r => probeSrv.close(r));

    const child = spawn(process.execPath, [join(sidecarDir, 'server.mjs')], {
      env: {
        ...cliEnv,
        PLUGIN_DATA: liveDir,
        ANTIGRAVITY_SIDECAR_WEB_PORT: String(httpPort),
        APPDATA: join(root, 'empty_appdata'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    try {
      let ready = false;
      for (let i = 0; i < 40 && !ready; i++) {
        await new Promise(r => setTimeout(r, 100));
        try {
          const r = await fetch(`http://127.0.0.1:${httpPort}/api/health`);
          if (r.ok) ready = true;
        } catch {}
      }
      assert.equal(ready, true, 'server.mjs should boot on ephemeral port');

      const badHttp = await (await fetch(`http://127.0.0.1:${httpPort}/api/enhance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '测试', style: 'bogus' }),
      })).json();
      assert.equal(badHttp.ok, false);
      assert.equal(badHttp.errorCode, 'INVALID_STYLE');

      const okHttp = await (await fetch(`http://127.0.0.1:${httpPort}/api/enhance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '其他 AI 说 HTTP 入口不会漏校验', style: 'skeptic' }),
      })).json();
      assert.equal(okHttp.ok, true);
      assert.equal(okHttp.style, 'skeptic');
      assert.match(okHttp.enhancedPrompt, /请你.*对抗性核查/);
    } finally {
      child.kill();
      await new Promise(r => child.once('close', r));
    }
  } finally {
    mockSrv.closeAllConnections?.();
    mockSrv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('inferTaskDomain avoids prose false positives on technical terms and preserves prose routing for fiction', () => {
  assert.notEqual(inferTaskDomain('加个 webhook'), 'prose');
  assert.notEqual(inferTaskDomain('查看 history 记录'), 'prose');
  assert.notEqual(inferTaskDomain('优化登录页面的提示文案和角色权限'), 'prose');
  assert.notEqual(inferTaskDomain('整理 auth hook'), 'prose');
  assert.equal(inferTaskDomain('给修仙小说写一段金丹宗门对白去AI味'), 'prose');
  assert.equal(inferTaskDomain('继续第六章'), 'prose');
  assert.equal(inferTaskDomain('Write a character dialogue scene for a fantasy novel'), 'prose');
});

test('question-draft preservation prevents responder-voice inversion and keeps English drafts in English', async () => {
  const q1 = '1. 血池垃圾和矿山特产哪里对等了？\n2. 乙字账正经商道是和谁通商？';
  assert.equal(isQuestionDraft(q1), true);
  assert.equal(isQuestionDraft('为什么心跳检测会偶发失效？'), true);
  assert.equal(isQuestionDraft('研究一下当前的大纲和细纲看看有没有什么值得优化的'), false);
  assert.equal(isQuestionDraft('继续第六章'), false);

  const ctx = { hasWorkspace: true, workspacePath: '/w', workspaceLabel: 'proj', techStack: 'Node.js', treeLines: [], matchedFiles: ['src/a.ts'], gitDirtyFiles: [], projectRules: '', recentTurns: [] };
  const payload = buildPromptEnhancerPayload({ rawBody: q1, style: 'encourage', ctx });
  assert.match(payload.systemPrompt, /严守发问者视角/);
  assert.match(payload.userMessage, /严禁替下游 AI 回答/);

  const enPayload = buildPromptEnhancerPayload({ rawBody: 'add retry handling to the api client', style: 'balanced', ctx });
  assert.match(enPayload.systemPrompt, /strictly in natural, idiomatic English/i);
  assert.match(enPayload.userMessage, /do NOT translate it into Chinese/i);

  const localQ = enhanceViaLocalTemplate({ rawBody: q1, style: 'encourage', ctx });
  assert.match(localQ, /请正面帮我查清下面几个问题/);
  assert.doesNotMatch(localQ, /工程优化报告|按你列出的/);

  const localProse = enhanceViaLocalTemplate({ rawBody: '继续第六章', style: 'encourage', ctx });
  assert.doesNotMatch(localProse, /工程优化报告|公共 API|耗时|内存/);

  const localEn = enhanceViaLocalTemplate({ rawBody: 'add retry handling', style: 'balanced', ctx: { ...ctx, matchedFiles: [] } });
  assert.doesNotMatch(localEn, /\bIn in\b/);

  assert.equal(cleanEnhancedOutput('<p>第一段</p><p>第二段</p>'), '第一段\n\n第二段');
});
