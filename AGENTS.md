# AGENTS.md — `@rgc/game-kit` 仓库专属协作规范

> 本文件与工作区根目录 [E:\AI\google\AGENTS.md](file:///E:/AI/google/AGENTS.md) 共同生效。凡修改本仓库代码、接口契约、打包插件或模板前，**必须先阅读本文件**。

---

## 1. 仓库定位与架构铁律
- **定位**：`@rgc/game-kit` 是 `rgc-projects` 旗下所有游戏共享的**轻量基础设施底座**（平台 SDK 抽象 + 可自由切换/混搭的云服务 + 零 DOM 核心原语 + Vite 编译期裁剪插件 + 分平台打包与质量门禁 CLI）。
- **边界红线**：
  1. **严禁引入玩法/渲染引擎强依赖**：本仓库绝不依赖 `three`、`pixi.js`、`phaser` 或具体某款游戏的业务逻辑；`src/core/` 必须保持 100% 零 DOM、零浏览器全局变量，可在 Node/Vitest 中无头运行。
  2. **严禁破坏编译期 Tree-Shaking**：
     - 保持 `package.json` 中的 `"sideEffects": false`；
     - 严禁在 `src/sdk/` 或 `src/index.ts` 中静态导入任何 `src/adapters/*` 或 `src/clouds/*` 实现（适配器与云提供方只能由 `virtual:rgc-sdk` 按目标按需静态导入）；
     - 任何新平台适配器或云提供方不得在模块顶层执行有副作用的全局代码。
  3. **严禁引入外部重依赖**：运行时代码（`src/core`、`src/sdk`、`src/adapters`、`src/clouds`）保持 **0 第三方运行时依赖**；原生桥接（如 Capacitor）通过运行时注册表探测，绝不强绑 `@capacitor/*` 到所有 Web 项目。
  4. **单文件规模控制**：单个源码文件原则上不超过 400 行，按职责清晰拆模块。

## 2. 扩展新平台 / 新云服务的标准流程
- **新增平台适配器**（如 `douyin` / `playgama` / `tauri`）：
  1. 在 `src/config/types.ts` 的 `PlatformId` 中新增标识；
  2. 在 `src/adapters/<id>.ts` 实现 `IPlatformAdapter` 并导出 `create<Name>Adapter()`；
  3. 在 `package.json` 的 `exports` 中新增 `"./adapter/<id>"` 子路径；
  4. 在 `src/vite/index.ts` 的 `platformImportSpec()` 与 `src/cli/bundleGate.ts` 的 `ADAPTER_SIGNATURES` 注册映射；
  5. 如需特殊打包产物，在 `src/cli/packager.ts` 补齐对应打包逻辑，并补充单元测试。
- **新增云服务提供方**（如 `nakama` / `supabase` / `douyin-cloud`）：
  1. 在 `src/config/types.ts` 的 `CloudProviderId` 中新增标识并扩展 `TargetCloudOptions`；
  2. 在 `src/clouds/<id>.ts` 实现 `ICloudProvider` 并导出 `create<Name>CloudProvider()`；
  3. 在 `package.json` 的 `exports` 和 `src/vite/index.ts` 的 `cloudImportSpec()` 注册；
  4. 在 `tests/sdk-storage-sync.test.ts` 与 `tests/vite-cli-gate.test.ts` 补充对应单测。

## 3. 提交、版本与发版门禁
- **修改后必跑本地门禁**：
  ```powershell
  npm run check   # 等价于 tsc --noEmit && vitest run && tsc build
  ```
- **语义化版本与向下兼容**：
  - 所有对外接口变更必须同步更新 `docs/PROTOCOLS.md` 与 `CHANGELOG.md`；
  - 破坏性变更（Breaking Change）必须升级主/次版本号并保留老存档迁移兼容说明；
  - 推送 `rgc-projects/rgc-game-kit` 一律遵循工作区规范通过 WSL `gh` + WSL `git` 执行，严禁未经用户确认强推（`--force`）。

## 4. 文档索引
- 架构总览：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- 接口与通信协议：[docs/PROTOCOLS.md](./docs/PROTOCOLS.md)
- 接入与扩展开发指南：[docs/DEVELOPMENT_GUIDE.md](./docs/DEVELOPMENT_GUIDE.md)
- 测试策略与发版门禁：[docs/TESTING_AND_QA.md](./docs/TESTING_AND_QA.md)
- 项目交接与维护台账：[docs/HANDOFF.md](./docs/HANDOFF.md)
- 合规、隐私与安全协议：[docs/COMPLIANCE_AND_SECURITY.md](./docs/COMPLIANCE_AND_SECURITY.md)
