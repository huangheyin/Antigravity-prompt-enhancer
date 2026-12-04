# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## 1.1.0 — 2026-12-05

### 新增

- **内置模型实时切换**：面板「增强引擎 → 内置模型」改为动态下拉框，列表来自客户端自身的
  `LanguageServerService/GetAvailableModels` 接口，与 Antigravity 模型选择器同源，版本升级无需改代码。
  - 按「兼容别名 / 推荐 / 全部可用」分组，展示模型展示名、ID 与剩余额度
  - 自动剔除 `tab_*` 补全模型与纯图像模型
  - 90 秒缓存 + 手动刷新；语言服务不可达时退回内置兜底列表并标注
  - 所选模型同样作用于 `auto` 引擎
- **额度可见**：Google 系列显示剩余百分比（低于 5% 变橙色告警）；Anthropic 系列走独立的 credits
  体系，只标注来源、不再谎报额度。
- CLI 支持临时指定模型：`cli.mjs enhance --model <id>`。

### 修复

- **失败原因误判**：内置通道调用失败（额度耗尽 / 限流 / 权限）时原先统一报「响应超时」并静默降级。
  现在从会话库中提取上游真实错误并如实提示。
- **安装脚本无法覆盖升级**：`Remove-Item` 被安全软件或宿主占用拦截时安装中断。改为删除失败即就地覆盖。
- **PowerShell 脚本编码**：`.ps1` 补写 UTF-8 BOM，避免 Windows PowerShell 5.1 按 ANSI 解析导致中文语法错误。
- **模型 ID 白名单过期**：`builtinModel` 不再限定 `flash_lite|flash`，改为接受任意合法 ID。

## 1.0.0 — 2026-12-05

首个可用版本。

### 功能

- 输入框旁的 `✨ 增强` 按钮（CDP 注入影子 DOM，跟随主题，避开侧边面板与子代理输入框）
- 原地改写的草稿，支持一键还原与 `Alt+E` / `Ctrl+Shift+E`
- 工作区上下文感知：会话归属解析、目录树、技术栈、中英文关键词映射到真实文件、Git 未提交改动、
  `AGENTS.md` / `GEMINI.md` 规范摘要、最近若干轮对话
- 四种增强风格：标准均衡、深度结构化、排错修复专项、极简高密
- 三种引擎：免 Key 内置通道（临时会话用完即删）、OpenAI/Gemini 兼容 API、0 延迟离线模板，`auto` 逐级降级
- 侧边面板：运行状态、开关、风格、引擎与 Key、附加约束、上下文预览、试跑、最近 30 条记录
- `/enhance` 斜杠技能与 CLI（`context` / `enhance` / `fill` / `status`）
- 兼容 Antigravity 2.38（项目注册表与 `conversation_summaries.db` 的新旧路径）
