# `@rgc/game-kit` 项目交接与维护手册（Handoff & Operations）

> 本手册面向后续接手开发、维护底座或批量迁移游戏的工程师与 AI Agent，汇总仓库现状、版本发布流程、各子项目接入台账与演进路线。

---

## 1. 仓库与环境信息

| 项目 | 信息 |
| :--- | :--- |
| **包名** | `@rgc/game-kit` |
| **本地路径** | `E:\AI\google\rgc-game-kit`（WSL 路径 `/mnt/e/AI/google/rgc-game-kit`） |
| **GitHub 远端** | `https://github.com/rgc-projects/rgc-game-kit`（Public） |
| **当前基线版本** | `v0.1.6` |
| **运行要求** | Node.js `>= 18.18.0`（实测 `v20.12.0`），Vite `>= 5.0.0` |
| **远端推送方式** | 遵循工作区规范，一律在 WSL 下使用 `gh` + `git push`（已登录账号 `rgc318`） |

---

## 2. 工作区全部游戏项目接入状态台账

截至 2026-12-29，`E:\AI\google` 下现有游戏仓库与本底座的关系如下：

| 游戏仓库 | 当前状态 | 接入与实测摘要 |
| :--- | :--- | :--- |
| **`titan-serpent`** | **已接入 `v0.1.6` 并已 TapTap 正式上线** | 1 核 + 双壳（Web / TapTap H5 + 微信无 DOM 壳）；293/293 单测全绿，TapTap 首版 `V-20261228` 已上线、`V-20261229` 审核中，微信 `4065.52 KiB / 4096 KiB` |
| **`cat-blade-brawl`** | **已接入 `v0.1.1` 并推送 `main`** | 净删 290 行重复代码；106/106 单测、`build:web`（6.83 MB）、`pack:h5`（5673 KB ZIP）与浏览器实拍全过 |
| **`taba-squishy-lab`** | **已接入 `v0.1.1` 并推送 `main`** | 7/7 单测、`build`（0.77 MB）、`pack:taptap`（314 KB ZIP）全过，无损继承老存档 Key |
| **`mozhen-word-td`** | **已接入 `v0.1.1`（本地 `main` 已提交）** | 8/8 单测、`build:web`（0.08 MB）、`pack:taptap`（31.24 KB ZIP）全过 |
| **`neon-apex`** | **已接入 `v0.1.1`（本地验证通过，保留原有未提交 WIP）** | `doctor`、`build`（7.41 MB）、`build:taptap`（7.42 MB）全过，未动原有未提交玩法改动 |
| **`starlight-story`** | **已接入 `v0.1.1` 并推送 `main`** | `doctor`、`build`（0.20 MB）、`pack:taptap`（71.74 KB ZIP）全过 |
| **`chrono-hop`** | **已接入 `v0.1.1` 并推送 `main`** | 保留原 Cloudflare Workers `public/` 直出兼容；新增 `build`（0.13 MB）与 `pack:taptap`（42.50 KB ZIP）全过 |
| **`starblade-survivors`** | **已接入 `v0.1.1`（本地 `main` 已提交）** | 保留原 `server.js` 零依赖模式；新增 Vite + `rgc` 多端打包，`build:web`（1.07 MB）与 `pack:taptap`（943.48 KB ZIP）全过 |
| **`azure-horizon`** | **已接入 `v0.1.1`（本地非 Git 目录验证通过）** | `doctor`、`build`（41.88 MB / 50 MB）、`build:taptap` 全过 |
| **所有未来新游戏** | **默认基于 `@rgc/game-kit` 启动** | 直接运行 `rgc init <dir>` 开坑，享受完整 1 核多壳、多云切换与打包门禁 |

---

## 3. 版本发布与下游升级 SOP

### 发布底座新版本（如 `v0.2.0`）
1. 在 `rgc-game-kit` 完成开发、更新 `CHANGELOG.md` 与 `docs/PROTOCOLS.md`；
2. 本地执行 `npm run check` 确认 `typecheck + test + build` 全绿；
3. 更新 `package.json` 中的 `version` 字段并提交；
4. 通过 WSL 推送主干与版本 Tag：
   ```powershell
   wsl bash -lc "cd /mnt/e/AI/google/rgc-game-kit && gh auth setup-git && git tag -a v0.2.0 -m 'v0.2.0' && git push origin main && git push origin v0.2.0"
   ```

### 下游游戏升级方式
- **本地联调阶段**：游戏 `package.json` 保持 `"@rgc/game-kit": "file:../rgc-game-kit"`，底座 `npm run build` 后下游立即生效；
- **稳定发版 / CI 锁版**：游戏 `package.json` 改为 `"@rgc/game-kit": "github:rgc-projects/rgc-game-kit#v0.2.0"`（因底座配置了 `"prepare": "npm run build"`，安装时自动编译，不向 Git 提交 `dist/`）。

---

## 4. 已知边界与交接注意事项

1. **微信/抖音小游戏 DOM 限制**：`@rgc/game-kit` 解决了微信 SDK、云开发与 `game.js / game.json` 打包，但**微信原生小游戏运行时不支持 HTML/CSS DOM**。因此发微信原生包的游戏必须在 `src/shells/minigame/` 中使用 Canvas/WebGL UI，复用 `src/core/` 与 `src/render/`。
2. **Windows 沙箱 Symlink 权限**：使用 `file:../rgc-game-kit` 执行 `npm install` 时，Windows 需要允许创建目录符号链接/联接（若在受限沙箱环境报 `EPERM symlink`，在正常宿主机终端执行即可）。
3. **旧项目老玩家存档保护**：任何现有游戏接入时，务必在 `sdk.storage.createLocalStore` 中显式填写 `legacyStorageKeys`，严禁更改或丢失线上玩家本地存档。

---

## 5. 后续演进路线图（Roadmap）

- **v0.2.x**：
  - 补齐 `adapter-douyin`（抖音小游戏）与 `adapter-playgama`（一键出海 Poki / CrazyGames / Telegram）；
  - 为 `templates/cloud-worker` 增加 Cloudflare D1 SQL 排行榜与可选频道签名校验（TapTap/WeChat 服务端 code 换取 OpenID）。
- **v0.3.x**：
  - 提供可选的 `rgc-ui-kit` 无框架轻量合规模态框（开屏忠告、适龄提示、存档码导入导出、广告加载防误触遮罩）；
  - 支持资源自动分包清单与 Cloudflare R2 CDN 上传命令（`rgc assets push`）。
