#!/usr/bin/env node
// CLI used by the /enhance skill (and handy for debugging):
//   node cli.mjs context  --workspace <dir> --prompt "粗糙想法" [--json]
//   node cli.mjs enhance  --workspace <dir> --prompt "粗糙想法" [--style balanced|structured|bugfix|concise|wishful|encourage|skeptic] [--engine auto|builtin|api|local] [--json]
//   node cli.mjs fill     --text "要填入主输入框的内容"   (需要 Sidecar 正在运行)
//   node cli.mjs status
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  collectEnhancementContext,
  ensureNoProxyLoopback,
  formatContextBlockForLlm,
  getProductRoots,
  loopbackHttpJson,
} from './context_scanner.mjs';
import { enhancePrompt } from './llm_enhancer.mjs';
import { createSettingsStore, resolveCliDataDir } from './settings.mjs';

for (const stream of [process.stdout, process.stderr]) {
  if (typeof stream?.setDefaultEncoding === 'function') stream.setDefaultEncoding('utf8');
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const body = a.slice(2);
      const eq = body.indexOf('=');
      if (eq > 0) {
        out[body.slice(0, eq)] = body.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) out[body] = true;
        else { out[body] = next; i++; }
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function readPromptArg(args) {
  if (typeof args.prompt === 'string') return args.prompt;
  if (typeof args['prompt-file'] === 'string' && existsSync(args['prompt-file'])) {
    return readFileSync(args['prompt-file'], 'utf8');
  }
  return args._.slice(1).join(' ');
}

async function callSidecar(store, path, body) {
  const rtFile = join(store.dataDir, 'runtime.json');
  if (!existsSync(rtFile)) throw new Error('未检测到正在运行的指令增强 Sidecar（请在 Customizations 中启用插件）');
  const rt = JSON.parse(readFileSync(rtFile, 'utf8'));
  const res = await loopbackHttpJson(`http://127.0.0.1:${rt.port}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body || null,
    timeoutMs: 65_000,
  });
  if (!res.data) throw new Error(`Sidecar 响应异常 (HTTP ${res.status})`);
  return res.data;
}

async function main() {
  ensureNoProxyLoopback();
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'help';
  const productRoots = getProductRoots(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR);
  const store = createSettingsStore({ dataDir: resolveCliDataDir({ roots: productRoots }) });
  const workspace = typeof args.workspace === 'string' ? args.workspace : process.cwd();
  const convId = typeof args.conv === 'string' ? args.conv : (process.env.ANTIGRAVITY_CONVERSATION_ID || '');

  if (cmd === 'context') {
    const s = store.read();
    const ctx = await collectEnhancementContext({
      rawPrompt: readPromptArg(args),
      convId,
      explicitWorkspace: workspace,
      includeWorkspaceContext: true,
      includeRecentTurns: s.includeRecentTurns !== false && !args['no-turns'],
      productRoots,
    });
    if (args.json) {
      process.stdout.write(JSON.stringify(ctx, null, 2) + '\n');
    } else {
      process.stdout.write(formatContextBlockForLlm(ctx) + '\n');
      process.stdout.write(`- 已索引文件数: ${ctx.totalIndexedFiles}\n`);
    }
    return 0;
  }

  if (cmd === 'enhance') {
    const settings = store.read();
    if (typeof args.engine === 'string') settings.engine = args.engine;
    if (typeof args.model === 'string') settings.builtinModel = args.model;
    if (args.style === true) {
      const errRes = { ok: false, error: '缺少 --style 参数值', errorCode: 'INVALID_STYLE', errorParams: { style: '' } };
      if (args.json) process.stdout.write(JSON.stringify(errRes, null, 2) + '\n');
      else process.stderr.write(`增强失败: ${errRes.error}\n`);
      return 1;
    }
    const res = await enhancePrompt({
      rawPrompt: readPromptArg(args),
      convId,
      explicitWorkspace: workspace,
      styleOverride: typeof args.style === 'string' ? args.style : '',
      scope: args.scope === 'selection' ? 'selection' : 'draft',
      // CLI 场景没有页面可选择项目，允许退回最近会话，避免完全丢上下文
      allowRecentFallback: true,
      settings,
      apiKey: store.readApiKey(),
      productRoots,
    });
    if (args.json) {
      process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    } else if (res.ok) {
      process.stdout.write(res.enhancedPrompt + '\n');
      process.stderr.write(`[engine=${res.engineUsed} ${res.durationMs}ms${res.fallbackNotice ? ' · ' + res.fallbackNotice : ''}]\n`);
    } else {
      process.stderr.write(`增强失败: ${res.error}\n`);
      return 1;
    }
    return res.ok ? 0 : 1;
  }

  if (cmd === 'fill') {
    const text = typeof args.text === 'string' ? args.text : readPromptArg(args);
    const res = await callSidecar(store, '/api/fill', { text });
    process.stdout.write(JSON.stringify(res) + '\n');
    return res.ok ? 0 : 1;
  }

  if (cmd === 'status') {
    try {
      const res = await callSidecar(store, '/api/state', {});
      process.stdout.write(JSON.stringify({
        version: res.version,
        injector: res.injector,
        engine: res.settings?.engine,
        style: res.settings?.style,
        hasApiKey: res.settings?.hasApiKey,
        builtinAvailable: res.builtinAvailable,
        stats: res.stats,
      }, null, 2) + '\n');
      return 0;
    } catch (err) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
  }

  process.stdout.write([
    'AGY Prompt Enhancer CLI',
    '  context --workspace <dir> --prompt "..." [--json] [--no-turns]',
    '  enhance --workspace <dir> --prompt "..." [--style balanced|structured|bugfix|concise|wishful|encourage|skeptic] [--engine auto|builtin|api|local] [--model <id>] [--json]',
    '  fill --text "..."',
    '  status',
  ].join('\n') + '\n');
  return 0;
}

main().then(code => process.exit(code || 0)).catch(err => {
  process.stderr.write(`[agy-prompt-enhancer] ${err?.message || err}\n`);
  process.exit(1);
});
