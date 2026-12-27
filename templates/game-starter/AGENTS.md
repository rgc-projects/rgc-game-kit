# AGENTS.md — `__DISPLAY_NAME__` (`__GAME_ID__`) 项目工程规范

> 本项目基于 `@rgc/game-kit` 与工作区总架构构建，遵循「1 核 (`src/core` + `src/render`) + 多壳 (`src/shells/*`)」规范。

## 1. 目录与分层铁律
- **`src/core/`**：纯 TypeScript 玩法、数值、配置与存档迁移逻辑，**绝对禁止引用 DOM/Canvas/Audio**，确保 Vitest 无头运行。
- **`src/render/`**：游戏画面与音效表现层，订阅 `TypedEventBus` 解耦核心战斗逻辑。
- **`src/shells/web/`**：Web / TapTap H5 / Android (Capacitor) 共享的 WebView 壳与 HTML/CSS UI。
- **`src/shells/minigame/`**：微信/抖音小游戏无 DOM 壳（仅在立项进军微信原生小游戏时扩展）。
- **`src/dev/`**：仅允许在 `if (import.meta.env.DEV)` 内动态 `import()`，生产打包必须 **0 字节残留**。

## 2. 平台与云服务规范
- 所有广告、登录、本地双槽存档、云同步、远程配置、排行榜、埋点、震动与安全区统一通过 `import { sdk } from 'virtual:rgc-sdk'` 调用；
- 激励视频必须接入 `createAdLoadingOverlay()`（加载期全屏阻断输入，禁 `backdrop-filter`），在业务按钮入口守卫 `if (sdk.ads.isBusy()) return;`，并在 `onAfterClose` 中恢复 `suspended`/`interrupted` 音频上下文；
- 渠道与云服务组合统一在 `rgc.config.ts` 中声明，严禁为多平台开设长期并行 Git 分支；
- 严禁在 `rgc.config.ts` 或前端源码中写入任何服务端私密密钥（AppSecret / API Token）。

## 3. 发版前强制门禁
```powershell
npm run check          # tsc --noEmit + vitest run + rgc build (含 0-Dev & 0-跨端泄露门禁)
npm run pack:taptap    # 输出 releases/__GAME_ID__-taptap-h5.zip
npm run pack:wechat    # 输出 releases/__GAME_ID__-wechat/
```
视觉与 UI 改动交付前，必须在真实浏览器中实拍关键帧肉眼核验无裁切、无报错。
