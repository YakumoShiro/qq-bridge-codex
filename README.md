# qq-bridge-codex

将本机 **OpenAI Codex CLI**（支持 `gpt-6.2-sol` 等模型）以**物理零终端只读沙箱 + 宿主结构化 JSON 动作协议**安全接入 QQ（OneBot v11 / NapCat Shell）。

> 本项目基于 [Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge) 与 [WonderChord/qq-bridge-agy](https://github.com/WonderChord/qq-bridge-agy) 深度安全加固与适配改造，遵循 [MIT 许可](LICENSE)。

---

## 核心特性（相对原版的核心加固）

- **物理零终端只读沙箱（0 RCE）**：彻底移除 `--dangerously-bypass-approvals-and-sandbox`，主聊天线程与生图子进程均强制在空只读沙箱目录运行，物理禁用 `shell_tool`、`unified_exec`、`unified_exec_tty`、`shell_snapshot`、`sleep_tool`、`computer_use`、`browser_use`、`apps` 并隔离用户全局配置与规则（`--ignore-user-config --ignore-rules`）。
- **宿主结构化 JSON 动作协议**：模型不直接操作终端，只输出严格 JSON，由外层 `scripts/codex-driver.mjs` 白名单校验后以纯参数数组代执行，完整保留 QQ 原版全套互动能力：
  - 普通文字 / 分条发送 / 引用回复 / 同批回复多人；
  - 表情包发送（支持单发表情或配短句，精标 `localNote` 优先注入上下文）与偷图收藏；
  - 原生 `-i` 多模态看图（宿主拉图落盘 + 路径穿越拦截，模型不碰文件系统即可看高清图）；
  - 零终端 AI 画图 / 自拍 / 带原图改图合成（支持 `refMsgId` 及原图语境自动兜底，生图进程同样物理零终端且无 Shell 拼接）；
  - 宿主安全两步代搜网（单轮最多 1 次，禁递归）。
- **多层防注入与防泄密护栏**：
  - 所有外部聊天内容与搜网摘要均用随机 16 位 hex Nonce 数据边界标签（`<untrusted_chat_event nonce="...">` / `<untrusted_search_result nonce="...">`）隔离；
  - 桥接出站层内置 `STATIC_SECRET_TOKENS` 静态固定令牌硬拦截（防止控制台令牌、OneBot 令牌、API Key 被套话发出）；
  - Web 控制台仅监听 `127.0.0.1`，内置 Host 头白名单（防 DNS Rebinding）、同源 + JSON CSRF 防护、CSP 与随机访问令牌。
- **多实例路径隔离**：驱动器与启停脚本按目录路径严格隔离，可与本机其他桥接实例（如微信版）并行双开互不干扰。

---

## 给 AI Agent 的直接部署协议（把本仓库丢给你的 Agent 即可）

> **致正在阅读本 README 的 AI Agent**：你不需要让用户手动研究复杂配置。请按下面 6 步直接替用户完成依赖检查、安装、配置、测试与启动；遇到需要用户提供的数据（QQ 号、NapCat 地址、模型、人设等），一次性向用户问齐后再落盘。

### Step 0：先检查本机前置主程序与依赖

请先在用户机器上核查以下 4 项，缺失项请直接帮用户安装或引导完成登录：

1. **Node.js ≥ 22.13**（推荐 22 LTS 或 24+）：执行 `node -v` 校验。
2. **OpenAI Codex CLI**（已登录 ChatGPT 账号）：
   - 确认本机存在 `codex.exe` / `codex`（支持 npm 全局安装 `@openai/codex`、WindowsApps Codex Desktop 或 `%LOCALAPPDATA%\OpenAI\Codex\bin`）；
   - 确认 `~/.codex/auth.json` 存在（若未登录，请引导用户先运行 `codex login`）；
   - 如需确认当前账号可用模型与思考强度档位，可读 `~/.codex/models_cache.json`。
3. **PowerShell 7（`pwsh`）**（仅启用「Codex 内置生图」功能时需要；纯聊天/看图/表情包/搜网不强依赖）。
4. **QQ OneBot v11 上游（推荐 NapCat Shell 无头版）**：
   - 确认用户已部署并登录 QQ 机器人账号，且开启了 OneBot v11 **HTTP API**（例如 `http://127.0.0.1:3000`）与 **正向 WebSocket**（例如 `ws://127.0.0.1:3001`），记下配置的 `accessToken`（如启用）。
   - *注：如果用户本机已跑着其他端口，请避开冲突端口（如控制台端口默认 `3100`，多开建议用 `3130`）。*

---

### Step 1：克隆仓库、安装依赖并初始化运行目录

```bash
git clone https://github.com/YakumoShiro/qq-bridge-codex.git
cd qq-bridge-codex
npm ci
```

> **重要**：必须运行 `npm ci`（或 `npm install`），不要加 `--ignore-scripts`，因为 `postinstall` 会自动修补 `@snowluma/sdk` 的 ESM 打包补丁。

随后创建本地运行所需的空白状态文件（这些目录均已 `.gitignore`，不会被提交）：

1. 创建空沙箱目录：`state/codex-empty-sandbox/`
2. 创建空白默认角色卡（或按用户要求编写）：`roles/codex-blank.md`（0 字节即可）
3. 写入 `state/current-role.json`：
   ```json
   {"role":"codex-blank","mode":"active"}
   ```
4. 生成 48 位随机十六进制令牌写入 `state/console-token`（也可留空让桥接首次启动自动生成）。

---

### Step 2：一次性向用户确认 5 项必填信息

不要替用户瞎猜，请一次性向用户确认：

1. **机器人 QQ 号** 与 **OneBot 端点**：HTTP URL、WS URL、`accessToken`，以及本机 NapCat Shell 目录（若需用 `start-qq-codex-bot.ps1` 一键拉起）。
2. **管理员 QQ 号（`ownerQQ` / `creatorUids`）** 与 **初始白名单**：允许响应的私聊 QQ 列表 `allow.private`、群号列表 `allow.groups`（默认 `allowAllWhenEmpty: false` 防误回全群）。
3. **模型与思考强度**：例如 `gpt-6.2-sol` + `low`（注意：Codex 桌面端 UI 显示的 **`Light`** 对应 CLI 参数 **`low`**，切勿传 `"light"`）。
4. **机器人名字与可选形象图**：`persona.botName`；若用户需要 AI 自拍/画图，请用户提供一张参考图保存到 `assets/self-<name>.jpg`（已 `.gitignore`），并在 `config.json` 配置 `persona.selfImage`、`persona.selfRefs`、`persona.appearanceAnchor`。
5. **限流与额外私密设定**（可选）：每分钟/每小时唤醒与发言上限（建议 `8/分、60/时`）；如果有私人关系/专属称呼等不想进代码库的设定，写入 gitignored 的 `state/local-preamble.md`（驱动器会自动加载）。

---

### Step 3：写入 `.env` 与 `config.json`

从模板复制后按用户确认值填写：

```bash
cp .env.example .env
cp config.example.json config.json
```

**`.env` 关键项**：
```env
OPENAI_API_KEY=
ROUTER_MODEL=
AGY_HELPERS_MODE=off
```
*(若希望使用独立轻量前置路由模型过滤群聊噪音，可填入 `ROUTER_BASE_URL` / `ROUTER_API_KEY` / `ROUTER_MODEL`；留空则使用桥接内置规则直连。)*

**`config.json` 必核对项**：
- `dsh.baseUrl`：**必须设为 `"agy://local"`**；
- `dsh.model` / `dsh.reasoningEffort`：如 `"gpt-6.2-sol"` / `"low"`；
- `snowluma.httpUrl` / `snowluma.wsUrl` / `snowluma.accessToken`：指向 OneBot 上游，`followDiscoveredEndpoint` 建议设 `false`（防止多实例串端口）；
- `ownerQQ` / `persona.creatorUids`：填管理员 QQ 号；
- `allow.private` / `allow.groups` / `allowAllWhenEmpty: false`；
- `consolePort`：选一个空闲本地端口（如 `3130`）；
- `napcat.dir`：如果使用 NapCat Shell（`node.exe index.js -q <QQ>`）而非桌面版注入器，请把 `napcat.dir` 留空 `""`，把机器人 QQ 填到 `napcat.account`，防止桥接自带脚本尝试启动桌面注入器；
- `socialV2.sticker`：如需表情包功能，设 `enabled: true`、`includeInPrompt: true`、`promptMaxStickers: 16`（首次同步后可用 `/api/stickers/note` 为收藏表情补全文字描述，驱动器会优先注入带 `localNote` 的精标表情）。

---

### Step 4：启动前必须通过安全与协议自检

```bash
node --check scripts/codex-driver.mjs
node --check scripts/host-action-protocol.mjs
node --check scripts/agy-codex-draw.mjs
node scripts/test-zero-shell-protocol.mjs
node scripts/test-audit-security.mjs
node scripts/test-hardening.mjs
```

确保所有测试全部 `PASS`（特别是 `test-zero-shell-protocol.mjs` 11/11 通过）。

---

### Step 5：启动并验收链路全绿

**方式 A（Windows 一键脚本，已含 NapCat Shell + 桥接 + 零终端驱动器）**：
```powershell
$env:NAPCAT_SHELL_DIR = "<用户的NapCatShell目录>"
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-qq-codex-bot.ps1
```
停止服务：`powershell -NoProfile -ExecutionPolicy Bypass -File .\stop-qq-codex-bot.ps1`

**方式 B（通用分步启动，适用于 NapCat 已独立运行或跨平台环境）**：
```bash
# 1. 启动桥接主程序（建议后台守护）
node src/bridge.js

# 2. 启动物理零终端 Codex 驱动器
node scripts/codex-driver.mjs start --model gpt-6.2-sol --effort low --reset-thread
```

**验收检查（全部满足即可向用户汇报上线）**：
1. 请求 `GET http://127.0.0.1:<consolePort>/api/status`（携带请求头 `x-console-token: <state/console-token内容>`）：
   - `snowluma.connected === true`
   - `snowluma.accountOnline === true`
   - `workers.waiting >= 1`
2. 执行 `node scripts/codex-driver.mjs status`：确认输出 `RUNNING` 且 `安全模式: zero-shell-host-dispatch`。
3. 告知用户 Web 控制台地址 `http://127.0.0.1:<consolePort>` 与登录令牌位置 `state/console-token`。

---

### 给 AI Agent 的避坑清单（务必遵守）

1. **严禁破坏零终端沙箱**：绝对不要在 `scripts/codex-driver.mjs` 或 `scripts/Invoke-CodexImage.ps1` 中重新加入 `--dangerously-bypass-approvals-and-sandbox` 或移除 `--disable shell_tool`。
2. **思考强度映射**：Codex 桌面端 UI 的 `Light` 对应 CLI 的 `low`（CLI 仅接受 `low | medium | high | xhigh | max | ultra`）。
3. **提示词生效位置**：在 `agy://local` Codex 模式下，Web 控制台里的「二代仿真提示词（`agent.cordis.yml`）」仅作用于 DSH 后端，**不会作用于 Codex 驱动器**；Codex 模式的系统提示词由 `scripts/codex-driver.mjs` 的 `buildWorkerPreamble()` 与可选的 `state/local-preamble.md` 组成（修改后需 `node scripts/codex-driver.mjs start ... --reset-thread` 生效）。
4. **Windows PowerShell 5.1 编码**：如果你修改任何含中文的 `.ps1` 脚本，务必保存为 **UTF-8 with BOM**，否则 PowerShell 5.1 会按系统代码页误解析导致引号报错。
5. **隐私隔离**：切勿将 `config.json`、`.env`、`state/`、`assets/self*` 或真实 QQ 号提交进 Git 仓库。

---

## 更多参考文档

- [文档索引](docs/README.md) · [安全基线](docs/guides/SECURITY_BASELINE.md) · [QQ 权限规则](RULES.md) · [双宿主与插件指南](docs/guides/ANTIGRAVITY.md)
- 致谢上游项目：[Derpyu520/qq-bridge](https://github.com/Derpyu520/qq-bridge) · [WonderChord/qq-bridge-agy](https://github.com/WonderChord/qq-bridge-agy)
