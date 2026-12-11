# `@rgc/game-kit`

RGC 跨游戏统一底层底座：**平台能力抽象（Platform Adapters） + 可自由切换/混搭的云服务（Cloud Providers） + 零 DOM 核心原语 + Vite 编译期裁剪插件 + 多渠道一键打包与门禁 CLI**。

---

## 核心架构理念

1. **多仓独立，底座共享**：每个游戏保持自己独立的 Git 仓库，`rgc-game-kit` 也是独立仓库；游戏通过单一包名 `@rgc/game-kit` + 子路径导出按版本引用（本地联调用 `file:../rgc-game-kit`，发版锁版本用 Git Tag）。
2. **游戏内「1 核 + 多壳（Core + Shells）」**：`src/core/` 与 `src/render/` 跨平台 100% 共享，仅在 `src/shells/web/`（WebView：Web / TapTap / Capacitor）与 `src/shells/minigame/`（无 DOM：微信 / 抖音小游戏）区分外壳，**永不开长期平台分支**。
3. **平台与云服务正交解耦、自由切换与混搭**：
   - `platform` 插槽：`web` | `taptap` | `wechat` | `capacitor`
   - `cloud` 插槽：`local` | `taptap-cloud` | `wechat-cloud` | `custom-http` | 任意能力混搭（如 `{ save: 'taptap-cloud', remoteConfig: 'custom-http', telemetry: 'custom-http' }`）
4. **编译期静态裁剪（0 字节冗余）**：通过 Vite 虚拟模块 `virtual:rgc-sdk`，仅导入当前 `--target` 选中的唯一平台适配器与云服务提供方，未选中的渠道代码 100% 被 Rollup Tree-Shaking 剔除，并由内置门禁自动校验。

---

## 快速上手

### 1. 一键创建新游戏骨架
```bash
npx rgc init ../my-new-game --name my-new-game --title "我的新游戏"
cd ../my-new-game
npm install
npm run dev
```

### 2. 在游戏 `rgc.config.ts` 中自由组合渠道与云服务
```ts
import { defineRgcConfig } from '@rgc/game-kit/config';

export default defineRgcConfig({
  gameId: 'my-game',
  displayName: '我的游戏',
  defaultTarget: 'web',
  targets: {
    web:     { shell: 'web',      platform: 'web',       cloud: 'custom-http', cloudOptions: { custom: { endpoint: 'https://api.example.com' } } },
    taptap:  { shell: 'web',      platform: 'taptap',    cloud: 'taptap-cloud', ads: { rewardedDefault: '1065042', rewardedLandscape: '1065044' } },
    wechat:  { shell: 'minigame', platform: 'wechat',    cloud: 'wechat-cloud', appId: 'wx123456' },
    android: { shell: 'web',      platform: 'capacitor', cloud: 'custom-http' },
    // 甚至支持按能力混搭云服务：
    taptapHybrid: {
      shell: 'web',
      platform: 'taptap',
      cloud: { save: 'taptap-cloud', remoteConfig: 'custom-http', telemetry: 'custom-http' },
    },
  },
});
```

### 3. 游戏代码永远只调 `virtual:rgc-sdk`
```ts
import { sdk } from 'virtual:rgc-sdk';

await sdk.init();
sdk.platform.signalGameReady();

// 激励视频（自带防连点、超时熔断、音频暂停恢复、远程开关）
const { rewarded } = await sdk.ads.showRewarded('revive');

// 本地双槽 + 跨云统一同步（自动防新机空档覆盖云端 + 65s 限流节流）
const localStore = sdk.storage.createLocalStore({
  legacyStorageKeys: ['old_game_save_v1'], // 无痛继承老游戏存档！
  createDefault,
  migrate,
});
```

### 4. 分平台一键构建、门禁与打包
```bash
rgc doctor                   # 检查所有 target 配置与包体预算
rgc build --target taptap    # 编译期切 TapTap + 自动跑 0-Dev / 0-跨端残留 / 体积红线门禁
rgc pack --target taptap     # 输出 releases/<gameId>-taptap-h5.zip（POSIX 斜杠兼容 Linux 解压）
rgc pack --target wechat     # 输出 releases/<gameId>-wechat/（自动生成 game.json & project.config.json）
rgc pack --target android    # 自动同步 Capacitor Android 工程
```

---

## 配套模板

- [`templates/game-starter`](./templates/game-starter)：对齐 `GAME_DEV_MASTER_ARCHITECTURE.md` 的 Day-1 标准游戏模板（含 `core + shells/web + shells/minigame + dev + AGENTS.md`）。
- [`templates/cloud-worker`](./templates/cloud-worker)：可直接部署到 Cloudflare Workers + KV 的多游戏共享后端（云存档 + Remote Config + 排行榜 + 埋点）。

---

## 工程文档与协议索引

| 文档 | 内容摘要 |
| :--- | :--- |
| [AGENTS.md](./AGENTS.md) | 本仓库 AI 与研发协作铁律、扩展新渠道/云提供方 SOP、发版门禁 |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | 总体分层、多仓模型、1 核多壳、正交多云与 Vite 编译期裁剪架构 |
| [docs/PROTOCOLS.md](./docs/PROTOCOLS.md) | `IPlatformAdapter` / `ICloudProvider` 契约、自建云 REST API v1、存档信封与埋点协议 |
| [docs/DEVELOPMENT_GUIDE.md](./docs/DEVELOPMENT_GUIDE.md) | 新游戏 3 分钟开坑、老游戏无痛迁移 SOP、多云混搭与 Cloudflare Worker 部署 |
| [docs/TESTING_AND_QA.md](./docs/TESTING_AND_QA.md) | 单元测试矩阵、端到端 Tree-Shaking 验证 SOP、包体红线与各渠道提审检查表 |
| [docs/HANDOFF.md](./docs/HANDOFF.md) | 交接运维信息、8 款现有游戏接入台账、版本发布与下游升级流程、Roadmap |
| [docs/COMPLIANCE_AND_SECURITY.md](./docs/COMPLIANCE_AND_SECURITY.md) | 国内游戏合规红线、广告防自刷、ICP 备案边界与安全凭据规范 |
| [CHANGELOG.md](./CHANGELOG.md) / [LICENSE](./LICENSE) | 版本变更日志与 MIT 开源协议 |
