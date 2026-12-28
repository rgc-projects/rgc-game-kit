# `@rgc/game-kit` 开发与接入指南（Development Guide）

---

## 1. 启动一个全新游戏（3 分钟标准流）

```powershell
# 1. 使用内置模板生成符合 1 核多壳规范的独立游戏目录
node E:\AI\google\rgc-game-kit\dist\cli\index.js init E:\AI\google\my-new-game --name my-new-game --title "我的新游戏"

# 2. 进入项目安装依赖并启动本地开发
Set-Location E:\AI\google\my-new-game
npm install
npm run dev
```

### 日常命令速查
- `npm run doctor`：校验 `rgc.config.ts` 中所有渠道的目标配置、云组合与体积上限。
- `npm run dev`：以 `web` 目标启动 Vite 热更新开发服务（`DevVfxLab` 自动开启）。
- `npm run build`：Web 生产构建 + 自动运行 0-Dev 残留与 0-跨端泄露门禁。
- `npm run pack:taptap`：编译期切换 `taptap` 适配器与云服务，输出 `releases/<gameId>-taptap-h5.zip`。
- `npm run pack:wechat`：编译期切换至无 DOM `shells/minigame/game.ts`，输出 `releases/<gameId>-wechat/`（含自动生成的 `game.json` 与 `project.config.json`）。
- `npm run pack:android`：同步构建产物至 Capacitor Android 工程。

---

## 2. 现有老游戏无痛迁移 SOP（零改动核心玩法）

以已验证的 `taba-squishy-lab`（分支 `feat/rgc-game-kit`）为标准范例，全程**不改 `src/core/`、`src/render/`、`src/ui/` 一行代码**：

1. **拉出短生命周期迁移分支**（保护主干 `main`）：
   ```powershell
   git checkout -b feat/rgc-game-kit
   ```
2. **接入依赖与类型引用**：
   - `package.json` 的 `dependencies` 增加 `"@rgc/game-kit": "file:../rgc-game-kit"`（发版锁版本可改 `"github:rgc-projects/rgc-game-kit#v0.1.0"`）；
   - `src/vite-env.d.ts` 增加 `/// <reference types="@rgc/game-kit/virtual" />`；
   - `tsconfig.json` 的 `include` 增加 `"rgc.config.ts"`。
3. **新增声明式配置与挂载 Vite 插件**：
   - 根目录新建 `rgc.config.ts`，声明 `web / taptap / android` 等目标及原有 `maxBundleMB`、`extraForbiddenTokens`；
   - `vite.config.ts` 挂载 `plugins: [rgcGameVitePlugin(rgcConfig)]`。
4. **用「薄壳委托（Thin Wrapper）」替换 `src/platform/*`**：
   - 保持原有类与方法签名不变（如 `PlatformBridge.vibrate`、`ProgressStore.load/save`、`Telemetry.track`），内部转发给 `import { sdk } from 'virtual:rgc-sdk'`；
   - 在 `sdk.storage.createLocalStore` 中配置 **`legacyStorageKeys: ['<旧版 localStorage key>']`**，确保线上老玩家升级后 **100% 自动继承旧存档**。
5. **在入口 `main.ts` 接入生命周期与云同步**：
   - 启动时调用 `void sdk.init()`、`sdk.platform.signalGameReady()`，并在首屏音频解码稳定后的安全窗口（非战斗态）执行 `void cloudSync.pullAndMerge()`。
6. **回归验证**：
   - 依次执行 `npm run doctor`、`npm run typecheck`、`npm run test`、`npm run build`、`npm run pack:taptap`。

### 2.1 无 DOM 小游戏壳存储注入与安全窗口同步
- **复用 SDK 双槽能力**：在微信/抖音等无 DOM 小游戏壳（`src/shells/minigame/`）中，严禁重写存档序列化与校验逻辑；只需封装宿主同步读写原语为 `KeyValueStorageLike`（`getItem / setItem / removeItem`）注入 `sdk.storage.createLocalStore({ backend })`，自动复用双槽主备校验、自愈与迁移管线（并在无持久化宿主上打印告警，防止静默退化为内存存储）。
- **安全窗口同步**：实时战斗与普通暂停期间仅写内存与本地双槽，将云存档同步、排行榜提交、成就上报与广告 `preload()` 统一延后到结算、返回大厅或显式手动同步窗口执行；所有异步回调落地前须重新校验当前战局与阶段。

---

## 3. 自由切换与混搭云服务

在 `rgc.config.ts` 中无需改动业务代码，只需修改目标的 `cloud` 字段即可在编译期切换云提供方：

```ts
targets: {
  // 方案 A：纯 TapTap 官方云（最省心过审、零服务器费用）
  taptap: {
    platform: 'taptap',
    cloud: 'taptap-cloud',
  },
  // 方案 B：微信云开发（免 ICP 域名备案、天然免登录鉴权）
  wechat: {
    shell: 'minigame',
    platform: 'wechat',
    cloud: 'wechat-cloud',
    cloudOptions: { wechat: { envId: 'prod-xxx', gatewayFunction: 'rgc-gateway' } },
  },
  // 方案 C：自建 Cloudflare Workers 云服务（跨端互通存档）
  web: {
    platform: 'web',
    cloud: 'custom-http',
    cloudOptions: { custom: { endpoint: 'https://cloud.your-domain.com' } },
  },
  // 方案 D：按能力混搭（存档走官方云 + 远程热开关与埋点走自建云）
  taptapHybrid: {
    platform: 'taptap',
    cloud: {
      save: 'taptap-cloud',
      remoteConfig: 'custom-http',
      telemetry: 'custom-http',
      leaderboard: 'taptap-cloud',
    },
    cloudOptions: { custom: { endpoint: 'https://cloud.your-domain.com' } },
  },
}
```

---

## 4. 部署多游戏共享自建云服务（Cloudflare Workers）

1. 复制 `templates/cloud-worker/` 到独立目录或仓库（如 `rgc-cloud-service`）；
2. 创建 KV 命名空间并写入 `wrangler.toml`：
   ```powershell
   npx wrangler kv namespace create RGC_DATA
   ```
3. 本地调试或部署上线：
   ```powershell
   npm run dev
   npm run deploy
   ```
4. 生产环境建议绑定自定义域名（若服务国内微信小游戏，域名须完成国内 ICP 备案并配置至微信后台 `request` 合法域名列表）。

---

## 5. 扩展新渠道 / 新云服务

详见仓库根目录 [AGENTS.md](../AGENTS.md) 第 2 节的 5 步标准清单，核心原则是**子路径独立导出 + 无顶层副作用 + 同步更新 `rgcGameVitePlugin` 与 `bundleGate` 隔离断言**。
