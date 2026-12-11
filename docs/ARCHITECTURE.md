# `@rgc/game-kit` 架构设计文档（Architecture）

## 1. 设计目标与边界原则

`@rgc/game-kit` 解决多款自研 H5 / 小游戏 / 原生壳游戏在**平台接入、多云切换、构建裁剪与发版质检**上的重复建设问题，同时严格遵循「**做轻中台、不做重引擎**」原则：

- **统一收口（底座负责）**：平台能力桥接、广告防坑状态机、本地双槽防损存档、跨云同步引擎、远程配置热开关、埋点与崩溃捕获、分平台构建裁剪与包体门禁。
- **保持自由（各游戏自治）**：玩法逻辑、数值系统、渲染引擎（Canvas 2D / Three.js / WebGL）、美术管线、独立 Git 仓库与独立发版节奏。

---

## 2. 总体分层与多仓拓扑

### 2.1 多仓协作模型（Multi-Repo）
- 每个游戏保持**独立 Git 仓库**（避免大体积贴图/音频污染公共仓库，支持各游戏独立提审与分支管理）；
- `@rgc/game-kit` 为独立基础仓，采用**单一 npm 包 + ESM Subpath Exports**（`package.json` 的 `exports` 字段 + `"sideEffects": false`）；
- 开发期通过 `file:../rgc-game-kit` 实时联调；发版/CI 通过 Git Tag（`github:rgc-projects/rgc-game-kit#v0.1.0`）锁死版本。

### 2.2 游戏内「1 核 + 多壳（Core + Shells）」结构
同一款游戏绝不开长期平台分支，而是在单一 `main` 主干下按技术栈轨道拆分外壳：

```mermaid
flowchart TD
    Core["src/core/ (100% 共享 · 零 DOM 纯逻辑)"]
    Render["src/render/ (90%+ 共享 · Canvas 2D / WebGL)"]
    WebShell["src/shells/web/ (HTML+CSS 壳: Web / TapTap H5 / Capacitor App)"]
    MiniShell["src/shells/minigame/ (无 DOM 壳: 微信 / 抖音小游戏)"]
    VSdk["virtual:rgc-sdk (Vite 编译期按 target 静态生成)"]

    Core --> WebShell
    Render --> WebShell
    Core --> MiniShell
    Render --> MiniShell
    VSdk --> WebShell
    VSdk --> MiniShell
```

---

## 3. 平台与云服务正交解耦设计

将**分发渠道宿主（Platform）**与**后端云服务（Cloud Provider）**拆成两个正交插槽：

| 维度 | 负责能力 | 内置实现 |
| :--- | :--- | :--- |
| **`platform` 插槽** | 登录态、激励/插屏/横幅广告、震动、安全区与胶囊避让、分享、前后台与返回键生命周期 | `web` / `taptap` / `wechat` / `capacitor` |
| **`cloud` 插槽** | 云存档读写、远程配置、排行榜、埋点批量上报 | `local` / `taptap-cloud` / `wechat-cloud` / `custom-http` / `composite`（按能力混搭） |

### 典型自由组合示例
- **国内 TapTap 快速过审**：`platform: 'taptap'` + `cloud: 'taptap-cloud'`（零服务器成本、免域名备案）
- **国内微信小游戏快速过审**：`platform: 'wechat'` + `cloud: 'wechat-cloud'`（天然免鉴权、免备案）
- **多端存档互通 / 出海运营**：`platform: 'web' | 'capacitor' | 'taptap'` + `cloud: 'custom-http'`（对接 Cloudflare Workers / 自建 REST）
- **能力混搭（Composite）**：存档走 `taptap-cloud`，远程开关与埋点走 `custom-http`

---

## 4. Vite 编译期虚拟模块与 0 字节裁剪原理

业务代码始终只写 `import { sdk } from 'virtual:rgc-sdk'`。在 `rgc build --target <name>` 执行时：

```mermaid
flowchart LR
    Cfg["rgc.config.ts"] --> Resolve["resolveTargetConfig(target)"]
    Resolve --> Plugin["rgcGameVitePlugin"]
    Plugin -->|"resolveId / load"| Virtual["virtual:rgc-sdk (仅静态 import 当前 1 个 adapter + 所需 cloud)"]
    Plugin -->|"define"| Defines["__RGC_TARGET__ / __RGC_PLATFORM__ / __RGC_CLOUD__"]
    Plugin -->|"base & rollupOptions"| Entry["Web: index.html (./) | MiniGame: shells/minigame/game.ts -> game.js"]
    Virtual --> Rollup["Rollup / Vite Tree-Shaking"]
    Rollup --> Dist["dist/ (0 字节未选平台代码 · 0 字节 DevVfxLab)"]
    Dist --> Gate["runBundleGate 强制门禁校验"]
```

### 为什么用编译期裁剪而不是运行时 `if/else`
1. **小游戏首包体积红线**：微信主包 4 MB、TapTap H5 5 MB 目标，不能携带未启用平台的适配代码；
2. **渠道合规安全**：避免包体扫描命中非目标渠道的敏感 API 字符串；
3. **自动入口切换**：无 DOM 壳（`minigame`）打包时自动绕过 `index.html` 与 DOM/CSS，直接输出纯净 `game.js`。

---

## 5. 核心子系统关键设计

### 5.1 广告状态机（`AdController`）
- **严格状态流转**：`idle → loading → showing → idle`，结合冷却期（默认 450ms）彻底杜绝连点重入；
- **全生命周期防死锁**：加载超时熔断（9s）+ 播放安全看门狗（180s）+ 切回前台宽限自愈（2.5s），任何异常分支均保证 100% 触发 `onLoadingChange(false)` 与 `onAfterClose()` 恢复音频；
- **横竖屏与占位符防呆**：自动按容器宽高比匹配横/竖屏广告位，拦截 `REPLACE_WITH_*` 占位串，并接入 `RemoteConfig` 的 `adsEnabled` 远程热开关。

### 5.2 本地双槽自愈 + 跨云同步引擎（`DualSlotLocalStore` + `SyncCoordinator`）
- **本地双槽**：主槽与备份槽（`__bak`）带 FNV-1a 校验码轮转写入；主槽损坏时自动从备份槽自愈；支持 `legacyStorageKeys` 无损继承老版本玩家存档；
- **跨云同步铁律**：
  1. **单飞互斥**：同一时刻最多 1 个在途云请求；
  2. **新机空档零覆盖**：首次拉取合并完成前，禁止将空白初始存档上传覆盖云端老号；
  3. **限流节流与退避**：默认 65s 自动上传冷却（适配 TapTap 1 次/分钟限流），遇到 `400001` / `HTTP 429` 自动指数退避。
