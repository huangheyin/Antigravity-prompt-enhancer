# AGY Prompt Enhancer · 指令增强

[![test](https://github.com/huangheyin/Antigravity-prompt-enhancer/actions/workflows/test.yml/badge.svg)](https://github.com/huangheyin/Antigravity-prompt-enhancer/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

为 Antigravity 桌面端补上 WorkBuddy 同款的 **「✨ 一键指令增强」**：在对话输入框里写一句口语化草稿，点击按钮（或 `Alt+E`）即可**原地**改写为结构化、可直接执行的研发指令。改写时会自动结合当前会话绑定的工作区目录树、技术栈、高相关源码路径、Git 未提交改动与前序对话摘要。

- 输入框旁的 `✨ 增强` 按钮由 Sidecar 通过 CDP 注入，支持一键还原、风格切换、深浅色自适应
- 对话内版本 `/enhance <想法>`，由主模型亲自改写，质量更高且可先确认再执行
- 三种增强引擎：免 Key 的 Antigravity 内置模型（可实时切换模型）、自定义极速 API、0 延迟离线模板，失败自动降级
- 零第三方依赖：后端仅用 Node.js 内置模块，前端为原生 HTML/CSS/JS

**版本 1.8.1** · 变更记录见 [CHANGELOG](./CHANGELOG.md)

已验证环境：Antigravity 2.38.0（Electron 44 / Chromium 152）/ Windows。

---

## 功能

### 输入框按钮（主要交互）

| 能力 | 说明 |
| --- | --- |
| 原地增强 | 读取当前输入框草稿 → 增强 → 替换回同一个输入框，不弹窗、不打断输入 |
| 局部选区增强 | 先高亮选中输入框内部分文字，再点 `✨ 增强` / `Alt+E` /「立即增强」，仅原地改写选中片段 |
| 一键还原 | 增强后可点 `↩ 还原` 恢复原始草稿；切换会话或清空输入后快照自动失效 |
| 快捷键 | 光标在输入框内按 `Alt+E`（macOS 为 `Option+E`）或 `Ctrl/Cmd+Shift+E` |
| 风格切换 | 按钮右侧 `▾` 打开风格菜单，可选择默认风格或对本次草稿「立即增强」 |
| 工作区感知开关 | 菜单内可临时关闭工作区上下文，只做纯语义增强 |
| 失败兜底 | 写回输入框失败时自动复制到剪贴板并提示 |
| 自适应 | 跟随 Antigravity 浅色/深色主题，按钮仅在主对话输入框旁注入（避开侧边面板与子代理输入框） |

### 侧边栏面板

状态（注入连接、内置通道、当前工作区、本次运行统计）、开关、默认风格、**增强引擎与内置模型切换**、API Key（含「测试连接」）、附加全局约束、试跑与上下文预览、最近 30 条增强记录。界面支持中文 / English / 跟随系统（默认跟随系统）；引擎与网络错误也会按当前语言显示。

### `/enhance` 斜杠技能

`/enhance 给这个插件加个设置页` → 先用 CLI 采集工作区上下文 → 由主模型改写 → **停下来等确认** → 用户回复「执行」或「填入」后再动作。

---

## 环境要求

- Windows / macOS / Linux
- **Node.js 22.5+**（依赖 `node:sqlite` 与全局 `WebSocket`）
- Google Antigravity Desktop
- 输入框按钮需要桌面端开启远程调试端口（正常情况下 `DevToolsActivePort` 文件已由客户端维护）

## 安装

### Windows (PowerShell)

```powershell
git clone https://github.com/huangheyin/Antigravity-prompt-enhancer.git
cd Antigravity-prompt-enhancer
.\install.ps1
```

开发者可用 `.\install.ps1 -Symlink` 做软链接安装（改代码即时生效）。卸载：`.\uninstall.ps1`，加 `-Purge` 一并清除设置与历史。

### macOS / Linux

```bash
git clone https://github.com/huangheyin/Antigravity-prompt-enhancer.git
cd Antigravity-prompt-enhancer
./install.sh            # 或 ./install.sh --symlink
./uninstall.sh          # 或 ./uninstall.sh --purge
```

安装脚本会把插件复制到 `${AGY_PLUGINS_DIR:-~/.gemini/config/plugins}/agy-prompt-enhancer`，并把 `sidecar.json` 的 `command` 固定为本机 Node 绝对路径（避免 PATH 差异导致 Sidecar 起不来），同时剔除测试文件。

安装后：

1. 打开 Antigravity → **Customizations**，启用 `AGY Prompt Enhancer` 及其 Sidecar。
2. 输入框右下角（发送按钮左侧）出现 `✨ 增强`。

## 使用

| 入口 | 用法 |
| --- | --- |
| 输入框按钮 | 写草稿 → 点 `✨ 增强` → 直接发送或先手动微调 |
| 快捷键 | 输入框内 `Alt+E`，再按一次可取消进行中的增强 |
| 风格菜单 | 点 `▾` 切换默认风格，或对当前草稿「立即增强」 |
| 侧边面板 | 状态、引擎、Key、约束、试跑、历史 |
| 斜杠命令 | `/enhance <想法>`（先增强、再确认、后执行） |

会话内链接：

- 侧边面板：`sidecar://agy-prompt-enhancer/prompt-enhancer/`
- 插件开关：`customization://agy-prompt-enhancer`

## 增强引擎

| 引擎 | 说明 | 典型耗时 |
| --- | --- | --- |
| `auto`（默认） | 已配 API → 内置模型 → 离线模板，逐级降级 | 1–4 s |
| `builtin` | 免 Key 调用 Antigravity 内置模型：新建临时会话 → 轮询状态 → 从本地 SQLite 取回复 → 立即删除该会话 | 2–5 s |
| `api` | OpenAI 兼容 `/chat/completions` 或 Gemini `generateContent` | 1–3 s |
| `local` | 纯本地规则模板，结合扫描结果做结构化改写 | < 50 ms |

内置通道需要在 Antigravity 进程环境中拿到 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN`（由客户端注入 Sidecar，无需手工配置）。

API 预设：DeepSeek、Gemini、硅基流动、OpenRouter、OpenAI 兼容反代、Ollama（本地免 Key）、自定义。API Key 仅保存在本机插件数据目录的 `secrets.json`（`0600`），不会回传到面板或日志。

### 内置模型切换

面板「增强引擎 → 内置模型」是一个**实时下拉框**，列表来自客户端自身的模型目录：

- 通过 `exa.language_server_pb.LanguageServerService/GetAvailableModels` 读取，与 Antigravity 模型选择器完全同源，版本升级后无需改代码
- 按「兼容别名 / 推荐 / 全部可用」分组，展示模型展示名、ID 与剩余额度；刷新按钮可强制重取（默认缓存 90 秒）
- 自动剔除 `tab_*` 补全模型与纯图像模型
- 额度按账号体系区分：Google 系列显示剩余百分比（低于 5% 变橙色告警），Anthropic 系列走独立的 credits 体系、不谎报额度
- 语言服务不可达时退回内置兜底列表，面板标注「离线兜底列表」
- 所选模型仅作用于「内置模型」通道，`auto` 模式同样生效

> 内置通道的失败原因会被真实还原：额度耗尽会提示「该模型通道额度已用尽，请切换其它模型或改用自定义 API」，而不是笼统的「超时」。

## 增强风格

| 风格 | 结构 |
| --- | --- |
| ✨ 标准均衡 | 一段主旨 + 3~5 条执行要点，按需融入真实文件路径 |
| 📐 深度结构化 | 任务目标 / 工作区定位 / 实施细则与约束 / 验收标准 |
| 🐛 排错修复专项 | 现象 → 优先排查的文件与调用链 → 根因定位 → 最小化修复 → 回归验证 |
| ⚡ 极简高密 | 1~3 句高信息密度指令，只保留关键路径与约束 |
| 🌌 妄想许愿 | 土豆姐（@poteto）许愿式：10x–100x 提速与 ≥1/3 降耗 / 删半冗余零破坏 / 缺陷全转属性测试 / 隐式不变量证明或找反例 |
| 🌱 鼓励探索 | 鼓励式教育：充分信任放手探索 / 从零重新设计的开放式追问 / 自主研究实验与举一反三 / 以实测「工程优化报告」交付并正向收尾 |
| ⚔️ 其他 AI 和我说…… | 红队找茬质询：完整保留转述观点，改写为发给下游 AI 的对抗性质询提示词，禁止和稀泥、逐条要求反例与独立验证 |

**关于「其他 AI 和我说……」**：当你把另一家 AI 的方案/结论贴进输入框想让当前 AI 找漏洞时使用。增强器**不会替你直接反驳**，而是把你的草稿升级成逻辑严密的红队审视指令，逼下游 AI 给出可验证反例、源码对照或替代方案。

**关于「鼓励探索」**：灵感来自《论鼓励式教育在软件工程中的应用》。与「妄想许愿」的硬指标施压相反，它用信任与期待放开代理的手脚（允许推翻原有设计、自主选择方向），但同样要求以改造前后的实测数据、发现的缺陷与测试结果证明价值，避免变成空洞吹捧。

**关于「妄想许愿」**：灵感来自 @poteto（土豆姐）的 *“你的提示词应该有点妄想”*。重点不是写免责声明或保守方案对比，而是直接以高张力工程硬要求逼出第一性原理级重设计——删掉冗余抽象、拿下数量级性能/内存收益、把每个 bug 锁进属性测试、挖出隐式不变量并证明或击穿反例。

草稿以 `/plan`、`/boost` 等斜杠命令开头时，前缀会被保留，只增强其后的正文。

## 工作原理

```
对话页 (https://127.0.0.1:<port>/?project=<projectId>)
    │  CDP (Runtime.addBinding)          ▲ 原地写回 contenteditable
    ▼                                    │
Sidecar: cdp_injector.mjs ──► server.mjs ──► llm_enhancer.mjs
    │                context_scanner.mjs        │
    │      工作区/技术栈/相关文件/Git/前序对话    │
    ▼                                           ▼
DevToolsActivePort ◄── 端口发现         内置模型 / 外部 API / 本地模板
```

1. **端口发现**：读取 `DevToolsActivePort`（或 Linux 下 `/proc/*/cmdline`），`/json/list` 找到对话页，仅接管同源 loopback 页面。
2. **注入**：把页面运行时函数序列化后经 `Runtime.evaluate` 注入，挂载 Shadow DOM 按钮；输入/路由变化由 650ms 轮询兜底重挂。
3. **上下文采集**：会话 → 工作区解析，顺序为 显式路径 → **URL 上的项目 ID** → 会话摘要库/会话数据库 protobuf → 项目注册表名称匹配 → 窗口标题匹配（「最近会话」兜底默认关闭，可在面板开启）；再扫描目录树、技术栈、`AGENTS.md`/`GEMINI.md` 规范、`git status` 改动，用中英文关键词把草稿映射到真实文件。
4. **增强**：拼装系统提示词与上下文块（含输入框附件文件名），走选定引擎；输出经清洗（去代码围栏、去「以下是增强后的提示词」前缀、补回斜杠前缀）后写回输入框，**写入时保留附件与引用节点**。
5. **临时会话**：内置通道用完即删，失败时尝试归档，避免污染会话列表。

## 配置与数据

| 路径 | 内容 |
| --- | --- |
| `~/.gemini/config/plugins/agy-prompt-enhancer/` | 插件本体 |
| `${PLUGIN_DATA:-~/.gemini/config/plugin-data/agy-prompt-enhancer}/settings.json` | 设置 |
| `.../secrets.json` | API Key（`0600`） |
| `.../history.json` | 最近 30 条增强记录（原文 + 增强结果） |
| `.../runtime.json` | Sidecar 运行端口，供 CLI 定位 |

环境变量：

| 变量 | 说明 |
| --- | --- |
| `AGY_PROMPT_ENHANCER_DATA_DIR` | 覆盖数据目录 |
| `AGY_PROMPT_ENHANCER_PORT` / `ANTIGRAVITY_SIDECAR_WEB_PORT` | 面板 HTTP 端口（未设置则不启动 Web UI） |
| `ANTIGRAVITY_EXECUTABLE_DATA_DIR` | 覆盖 Antigravity 数据根目录 |

## CLI

```bash
node sidecars/prompt-enhancer/cli.mjs status
node sidecars/prompt-enhancer/cli.mjs context --workspace "D:/proj" --prompt "给设置面板加个开关"
node sidecars/prompt-enhancer/cli.mjs enhance --workspace "D:/proj" --prompt "修一下偶发超时" --style bugfix
node sidecars/prompt-enhancer/cli.mjs fill --text "要填入主输入框的内容"
```

`enhance` 为无状态调用，不影响输入框；`fill` 需要 Sidecar 正在运行。

## 项目结构

```
agy-prompt-enhancer/
├── plugin.json                     # 插件清单（名称/版本/入口/建议指令）
├── install.ps1 · install.sh        # 安装（复制 + 固定 Node 路径 + 剔除测试文件）
├── uninstall.ps1 · uninstall.sh    # 卸载（--purge 同时清设置与历史）
├── assets/logo.svg
├── skills/enhance/SKILL.md         # /enhance 斜杠技能（先增强、再确认、后执行）
└── sidecars/prompt-enhancer/
    ├── sidecar.json                # Sidecar 声明（web UI / 侧边面板入口）
    ├── server.mjs                  # HTTP API + 生命周期 + 请求来源校验
    ├── cdp_injector.mjs            # 端口发现 / CDP 连接 / 注入输入框按钮与页面运行时
    ├── context_scanner.mjs         # 工作区解析、目录索引、相关性匹配、会话 protobuf 解析
    ├── llm_enhancer.mjs            # 引擎编排、提示词构造、模型目录、输出清洗
    ├── settings.mjs                # 设置 / 密钥 / 历史持久化
    ├── ui_panel.mjs                # 侧边面板（原生 HTML/CSS/JS）
    ├── cli.mjs                     # CLI（context / enhance / fill / status）
    └── enhancer.test.mjs           # 单元测试
```

## 开发与测试

```bash
cd sidecars/prompt-enhancer
node --test enhancer.test.mjs     # 31 个用例：设置/密钥脱敏、protobuf 解析、多仓 Git 与相关性匹配、
                                  # 选区/提问视角/双轨路由、CLI/Server E2E、属性测试与面板语法
node --check *.mjs                # 语法检查
```

调试建议：先 `node cli.mjs context --workspace <dir> --prompt <草稿>` 确认上下文采集正确，再排查引擎；面板「运行状态」里的 `cdpState`（`ok` / `missing_port` / `unreachable`）直接指向注入链路的断点。

## 常见问题

**输入框没有出现 `✨ 增强`**
1. 面板「运行状态」看 `cdpState`；`missing_port` 表示读不到 `DevToolsActivePort`（客户端未开远程调试端口）。
2. 确认插件与 Sidecar 都已启用；Sidecar 退出后按钮会自动移除，重启后需重新注入。
3. 仍不出现可重载窗口（`Ctrl+R`）后等待约 3 秒。

**内置通道显示「不可用」**
Sidecar 未拿到 `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`。请从 Customizations 里重启 Sidecar，不要在普通终端直接启动。

**增强结果没写入输入框**
编辑器可能是非 Lexical/ProseMirror 实现。此时会提示并自动把结果复制到剪贴板。

**配了 Key 但不确定对不对**
点面板「增强引擎 → API」里的 **🔌 测试连接**，它会用 8 个 token 发一次最小请求并显示耗时；401/403 是 Key 问题，404 是 Base URL 或模型名写错，429 是额度或限流。

**提示「该模型通道额度已用尽」**
内置通道的额度按模型体系独立计算（Google 与 Anthropic 各一套）。在面板里换成额度充足的模型，或改用自定义 API 通道。

**内置模型下拉框是空的**
点「↻ 刷新」。仍为空说明 Sidecar 拿不到语言服务凭据，请从 Customizations 重启 Sidecar 而不是在终端里直接运行。

## 已知限制

- 依赖 Antigravity 本地存储结构与 DOM 选择器（`data-testid="agent-input-box"`、`send-button` 等）；官方改版后可能需要适配，`context_scanner.mjs` 已同时兼容旧版 `projects/`、旧版 `conversations/conversation_summaries.db` 与新版的路径。
- 内置模型列表与额度来自客户端自身接口，若该接口改签名，下拉框会退回兜底列表并给出提示。
- 仅监听 `127.0.0.1`，并校验 Origin 与可选 token。
- 增强质量取决于所选引擎；`local` 模板只做规则化重组，不做语义推理。

## License

[MIT](./LICENSE)
