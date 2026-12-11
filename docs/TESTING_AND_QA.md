# `@rgc/game-kit` 测试策略与发版质量门禁（Testing & QA）

---

## 1. 自动化测试矩阵

运行 `npm run check`（本地与 GitHub Actions CI 共用）必须 100% 通过以下 3 道门禁：
1. **静态类型检查**：`tsc -p tsconfig.json --noEmit`（strict 模式 + `noUncheckedIndexedAccess`）
2. **单元测试**：`vitest run`
3. **产物构建**：`tsc -p tsconfig.json` 输出 `dist/` ESM + `.d.ts`

### 核心单测覆盖清单

| 测试文件 | 覆盖范围与关键断言 |
| :--- | :--- |
| [`tests/core.test.ts`](../tests/core.test.ts) | `TypedEventBus` 遍历中安全退订；`FixedStepAccumulator` 120Hz 亚帧不死锁；`SeededRng` 跨次确定性与 `fork`；`ObjectPool` 上限回收；`createMigrationPipeline` V1→V2 升级与脏数据清洗；`encodeSaveCode / decodeSaveCode` UTF-8 往返与校验码防篡改 |
| [`tests/sdk-storage-sync.test.ts`](../tests/sdk-storage-sync.test.ts) | `DualSlotLocalStore` 主槽损坏自动从 `__bak` 自愈 + `legacyStorageKeys` 无损继承老存档；`SyncCoordinator` 新机空档零覆盖铁律 + 400001 限流冷却退避 + 退避后自动恢复；`CompositeCloudProvider` 微信云存档 + 自建 HTTP 远程配置/埋点混搭路由 |
| [`tests/ads-adapters.test.ts`](../tests/ads-adapters.test.ts) | `AdController` 占位符 `REPLACE_WITH_*` 拦截、冷却防连点、`adsEnabled=false` 远程热关闭、音频钩子 100% 配对回调、原生广告漏发 `onClose` 时的切回前台宽限自愈；`TapTapPlatformAdapter` iPad 脏 `safeArea.right` 熔断与胶囊避让；`RgcGameSdk` 幂等初始化 |
| [`tests/vite-cli-gate.test.ts`](../tests/vite-cli-gate.test.ts) | `generateVirtualSdkSource` 按目标精准仅导入单一平台与所需云模块；`runBundleGate` 成功拦截 `DevVfxLab` 泄露、未选平台适配器泄露与绝对 `/assets/` 路径 |

---

## 2. 端到端多平台 Tree-Shaking 验证 SOP

每次升级 `src/vite/`、`src/cli/` 或新增适配器/云提供方后，应执行一次端到端实打验证：

1. 使用 `rgc init` 生成临时测试工程；
2. 分别执行 `rgc build --target web`、`rgc pack --target taptap`、`rgc pack --target wechat`；
3. 核验：
   - 三个目标均通过 `✅ RGC PROD BUNDLE GATE PASSED`；
   - TapTap ZIP 内路径全部为 POSIX 正斜杠（`gameId/index.html`、`gameId/assets/...`），且不包含 `official/` 落地页；
   - 微信包体 `game.js` 仅包含 `WeChat MiniGame` / `wechat-cloud`，**0 字节**包含 `taptap-cloud`、`Capacitor Native`、`DevVfxLab`；
   - 微信目录自动产出合法 `game.json` 与 `project.config.json`。

---

## 3. 生产包体门禁规则（`runBundleGate`）

游戏侧执行 `rgc build` / `rgc pack` / `rgc check` 时自动执行以下强制断言：

| 检查项 | 默认红线 | 失败后果 |
| :--- | :--- | :--- |
| **DEV 实验室零残留** | 禁止 `DevVfxLab`、`DevBalanceLab`、`DevAudioProfiles`、`BalanceSimulator`、`实机特效图书馆` 及 `extraForbiddenTokens` 出现在任何 JS/CSS/HTML 或文件名中 | 构建直接以退出码 `1` 失败 |
| **跨平台 0 字节泄露** | 扫描产物 JS，禁止出现非当前 `target.platform` 的适配器类签名（如 TapTap 包内严禁出现 `WeChatPlatformAdapter` / `CapacitorPlatformAdapter`） | 构建直接失败 |
| **相对路径检查** | `requireRelativeBase: true`（TapTap / 微信默认开启）时，严禁 `dist/index.html` 出现 `src="/assets/` 或 `href="/assets/` | 构建直接失败 |
| **总包体红线** | 微信默认 `≤ 4 MB`，TapTap 默认 `≤ 5 MB`，Web 默认 `≤ 12 MB`（可在 `rgc.config.ts` 按游戏收紧，如 `taba-squishy-lab` 为 `3.5 MB`）；达 `85%` 输出预警 | 超预算直接失败 |

---

## 4. 各渠道提审前实机核验清单

### TapTap H5 小游戏
- [ ] `rgc.config.ts` 中 `appId` 与激励视频 `adUnitId` 已替换为正式 ID（无 `REPLACE_WITH_*`）
- [ ] `rgc pack --target taptap` 零报错，ZIP 总大小符合平台首包预算
- [ ] 真机（含 iPad/平板、竖屏小屏手机、TapTap PC 竖屏窗口）验证安全区与右上角胶囊无遮挡、无画面挤窄
- [ ] 激励视频真机跑通 **1~2 次**验证发奖与切回前台音频恢复（严禁高频自刷正式广告）
- [ ] 云存档验证：新设备登录不覆盖老号、切后台/结算正常同步、断网降级本地可玩

### 微信小游戏
- [ ] 使用 `shells/minigame` 无 DOM 壳构建，微信开发者工具加载 `releases/<gameId>-wechat/` 零报错
- [ ] 主包体严格 `≤ 4 MB`
- [ ] 若启用 `custom-http` 自建云，确认域名已完成国内 ICP 备案并加入微信公众平台 `request` 合法域名

### Android（Capacitor）
- [ ] `npx cap sync android` 同步无报错
- [ ] 真机验证沉浸式全屏隐藏状态栏、横/竖屏方向锁定、物理返回键逐层关闭弹窗/暂停页
