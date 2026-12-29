# `@rgc/game-kit` 接口与通信协议规范（Protocols & Contracts）

> 本文档定义 `@rgc/game-kit` 内部各层契约、自建云后端 REST API v1 协议、存档信封与离线存档码格式以及埋点规范。所有客户端、后端与新渠道适配器必须严格遵守本协议。

---

## 1. 平台适配器协议（`IPlatformAdapter`）

源码定义见 [`src/sdk/types.ts`](../src/sdk/types.ts)。任何新平台适配器必须满足以下语义保证：

| 方法 / 属性 | 必须遵守的契约 |
| :--- | :--- |
| `id` | 编译期唯一标识（`web \| taptap \| wechat \| capacitor`） |
| `init()` | 幂等异步初始化，绝不抛未捕获异常阻塞游戏首屏 |
| `getSafeInsets()` | 必须返回 CSS 逻辑像素（非物理像素），且包含脏数据熔断与物理上限夹紧（竖屏左右恒为 `0`） |
| `vibrate(level)` | 内置 `≥ 45ms` 节流保护，不支持设备静默无报错 |
| `login()` | 失败时降级返回 `{ isAuthorized: false, provider }`，禁止 reject 导致游戏卡死 |
| `bindLifecycle(handlers)` | 必须返回幂等清理函数 `() => void`；后台切出触发 `onPause`，前台恢复触发 `onResume` |
| `playRewardedAd(adUnitId, cb)` | 进入实际播放时触发 `cb.onShowing()`，成功返回 `rewarded: true` 和 `reason: 'none'`，失败原因见 `AdFailureReason` |

### 1.1 微信与 TapTap 激励视频（v0.1.8）

| 宿主 `onClose` 数据 | `rewarded` | `reason` |
| :--- | :--- | :--- |
| `undefined`（兼容微信基础库 2.1.0 以前的回调） | `true` | `none` |
| 布尔完成标记为 `true` | `true` | `none` |
| 布尔完成标记为 `false` | `false` | `incomplete` |
| 其他数据，包括 `null`、`{}`、字符串和无法读取的字段 | `false` | `error` |

优先读取布尔型 `isEnded`，缺失或类型不符时再检查 `is_ended`。同一适配器内，相同运行时和广告位只允许一个活跃会话，重复播放返回 `busy`。冷启动重试复用进行中的预加载。`reloading` 阶段收到 `onError` 立即失败，两次展示均以 `show()` 的拒绝判定展示失败。

看门狗超时后，支持 `destroy()` 的宿主会在下次请求时创建新实例。纯单例宿主每有一次已发起展示的会话超时，就记录一个待处理的旧关闭回调。仅在计数大于零时，空闲、尚未进入播放或进入播放不足 1,500 ms 收到的关闭回调会消耗一次计数并被忽略。

### 1.2 SDK 初始化与广告控制器

并发的 `sdk.init()` 调用共享首次调用的选项和结果，失败后可再次初始化。`sdk.createAdController()` 在未指定 `units` 时继承 SDK 默认广告位。主控制器与额外控制器同步接收暂停和恢复事件，`dispose()` 会移除额外控制器的注册。同步埋点异常不改变广告结果。

---

## 2. 云服务提供方协议（`ICloudProvider`）

云服务由 4 个可选能力域组成，缺失某个域时上层 SDK 自动静默降级：

- **`save`**：`isSupported()` / `pull<T>(slot)` / `push<T>(slot, envelope)`
- **`remoteConfig`**：`fetchAll()` 返回键值对象
- **`leaderboard`**：`mode`（`'not_available' | 'in_game' | 'native'`）/ `submit(boardId, score, meta?)` / `getEntries(boardId, opts?)`
- **`telemetry`**：`flush(events)` 返回是否送达成功（失败时客户端自动保留至队列并按退避冷却重试）

### 2.1 TapTap H5 / 小游戏适配器契约与工作室默认策略（v0.1.5–v0.1.6）
以下为 `@rgc/game-kit` 对 TapTap H5 / 小游戏运行时的默认适配策略（区别于平台可选参数本身）：
- **云存档（`TapTapCloudProvider`）**：上传显式提供 `targetFilePath`（便于跨容器路径确定性），下载优先异步 `readFile`；严格区分「确认无档」「读取/解析失败」「本地落盘失败」，任一读/写/校验失败均阻断覆盖上传（零覆盖守卫）。
- **成就与排行榜**：支持 H5 双协议排行榜提交与查询；成就解锁/步进走串行确认队列，兼容双参 `(code, data)` 回调并默认关闭原生重复提示（`toastEnable: false`）。
- **登录、广告与埋点**：`login()` 默认 5 秒超时降级防卡首屏；生产构建强制 `allowWebMockFallback: false`；`AdController` 默认关闭广告关闭后立即自动预载（`postClosePreloadDelayMs = 0`，避免复活后立刻回战斗时卡顿，由业务在安全窗口调用 `preload()`）；`TelemetryClient` 支持 TapDB `logEvent` 并在失败后退避冷却，业务层须在战斗期避免高频触发自动 flush。

---

## 3. 统一存档信封与离线存档码协议

### 3.1 `CloudSaveEnvelope<T>` JSON 协议
无论底层是 TapTap 云存档、微信云开发还是自建 HTTP 后端，云端存取的数据信封统一遵循以下结构：

```json
{
  "gameId": "taba-squishy-lab",
  "slot": "main",
  "schemaVersion": 1,
  "updatedAtMs": 1765440000000,
  "progressScore": 2450,
  "checksum": "8a4f1c2e",
  "revision": "m3k9x_a1b2",
  "payload": {
    "schemaVersion": 1,
    "coins": 188
  }
}
```

- `checksum`：对 `JSON.stringify(payload)` 计算的 8 位小写十六进制 FNV-1a 校验码。
- `progressScore`：由各游戏提供的单调递增进度权重（如等级、关卡、时长），用于跨端冲突默认仲裁。
- `revision`：云端生成的乐观版本标识（TapTap 为 `archiveUuid`，微信为文档 `_id`，自定义云为服务端修订号）。

可选的 `MergeHooks<T>`：
- `validateRemote` 校验信封及正文，失败抛错；仅在明确确认云端目标槽不存在时允许按空档处理，读取、解析、校验或 `writeLocal` 持久化失败一律禁止破坏性回写。
- `merge(local, remote)` 必须为同步纯函数并满足**幂等收敛契约**：`merge(A, A) === A` 且 `merge(merge(A, B), B) === merge(A, B)`（规范化深度相等）。内容未产生实质变化时保持业务 `revision` 稳定（注意区分**游戏正文 `revision`** 与**云存档信封 `revision`**），防止多端反复拉推死循环；永久解锁/图鉴/成就取合法并集，最高纪录取最大值，金币/消耗券等可消费资产按业务状态与消耗账本裁决（禁止简单取 `max`），本地音量/震动/操控偏好优先保留当前设备。
- 启用合并后，首次成功拉取前即使 `force` 也禁止上传；仅当合并正文与云端不同时才上传合并值。`localGeneration()` 或 `markDirty()` 追踪上传期间的新进度；提供方返回 `conflict` 后由调用方重新拉取，限流可附 `retryAfterMs`。未配置合并时保留旧裁决流程。

`SyncCoordinatorOptions.pullBeforePush`（默认关闭）用于不支持原子版本比较的提供方，每次推送前刷新版本并合并。所有上传（含 `pullAndMerge()` 与 `force`）共用冷却门禁，默认 `autoUploadCooldownMs` 为 65 秒，显式 `{manual:true}` 使用 `manualUploadCooldownMs`（默认 10 秒）。冷却期间仍可本地合并，待上传状态保留。限流后读写按 65/130/260/300 秒退避，尊重更长的服务端提示；重新登录后应重建协调器。校验并迁移旧版信封后会按当前版本回写。

### 3.2 离线存档码编码协议
- **标准格式（v1 带完整性校验）**：`<PREFIX>:<CHECKSUM_8HEX>:<BASE64_UTF8>`
  - 示例：`SQ1:3f9a01b2:eyJzY2hlbWFWZXJzaW9uIjoxLCJjb2lucyI6MTg4fQ==`
- **历史兼容格式（无校验码）**：`<PREFIX>:<BASE64_UTF8>`
  - `decodeSaveCode` 同时兼容两种格式；若存在 3 段则强制验证校验码，篡改或截断返回 `null`。

---

## 4. 自建云服务 REST API v1 协议（`@rgc/game-kit/cloud/custom`）

适用于 `templates/cloud-worker`（Cloudflare Workers + KV/D1）或任何自建 HTTP 服务端。

### 4.1 公共请求头

| Header | 必填 | 说明 |
| :--- | :--- | :--- |
| `Content-Type` | 是 | `application/json` |
| `X-RGC-Game` | 是 | 当前游戏唯一 `gameId` |
| `X-RGC-Platform` | 是 | 当前运行平台（`web \| taptap \| wechat \| capacitor`） |
| `X-RGC-Player` | 是 | 玩家标识（游客设备 ID 或渠道登录 ID） |
| `X-RGC-Key` | 选填 | 若服务端配置了 `API_KEY`，客户端需附带公开接入键 |
| `X-RGC-Auth-Code` | 选填 | 平台登录授权码（用于服务端换取实名/渠道 OpenID） |

### 4.2 接口清单

#### (1) 读取云存档
- **请求**：`GET /v1/games/:gameId/saves/:slot`
- **成功响应 (`200 OK`)**：
  ```json
  { "envelope": { "...CloudSaveEnvelope..." }, "revision": "m3k9x_a1b2" }
  ```
- **无存档 (`404 Not Found`)**：`{ "envelope": null }`

#### (2) 写入云存档
- **请求**：`PUT /v1/games/:gameId/saves/:slot`
  ```json
  { "envelope": { "...CloudSaveEnvelope..." } }
  ```
- **成功响应 (`200 OK`)**：`{ "ok": true, "revision": "m3k9z_c3d4" }`
- **限流响应 (`429 Too Many Requests`)**：客户端自动识别 `rateLimited: true` 并进入冷却退避。
- **未鉴权响应 (`401 / 403`)**：客户端识别 `authRequired: true` 并停止重试。

#### (3) 拉取远程配置（Remote Config）
- **请求**：`GET /v1/games/:gameId/config`
- **成功响应 (`200 OK`)**：
  ```json
  {
    "config": {
      "adsEnabled": true,
      "maintenanceNotice": "",
      "eventMultiplier": 1.5
    }
  }
  ```
- **约定保留键**：`adsEnabled`（boolean）直接控制 `sdk.ads` 全局开关，便于渠道过审期间零发版热关闭广告。

#### (4) 提交与查询排行榜
- **提交**：`POST /v1/games/:gameId/leaderboards/:boardId`
  ```json
  { "playerId": "u_001", "nickname": "星猫", "score": 12800, "meta": { "wave": 15 } }
  ```
- **查询**：`GET /v1/games/:gameId/leaderboards/:boardId?limit=50&period=permanent`
  - `period` 取值：`permanent | daily | weekly | monthly`
  - 响应：
    ```json
    {
      "entries": [
        { "rank": 1, "playerId": "u_001", "nickname": "星猫", "score": 12800 }
      ]
    }
    ```

#### (5) 批量上报埋点
- **请求**：`POST /v1/games/:gameId/telemetry`
  ```json
  {
    "events": [
      {
        "name": "ad_rewarded",
        "ts": 1765440000123,
        "gameId": "cat-blade-brawl",
        "target": "taptap",
        "playerId": "u_001",
        "data": { "scene": "revive", "platform": "taptap" }
      }
    ]
  }
  ```
- **响应 (`200 OK`)**：`{ "ok": true, "accepted": 1 }`

---

## 5. 标准内置埋点事件名协议

SDK 自动产生以下标准事件（游戏自定义业务事件建议使用 `<domain>_<action>` 小写下划线命名）：

| 事件名 | 触发时机 | 关键字段 |
| :--- | :--- | :--- |
| `sdk_init` | `sdk.init()` 完成 | `platform`, `cloud` |
| `game_ready` | 调用 `sdk.platform.signalGameReady()` | — |
| `player_login` | `sdk.player.login()` 完成 | `provider`, `authorized` |
| `ad_request` | 发起激励视频播放 | `scene`, `platform`, `adUnitId` |
| `ad_rewarded` | 激励视频完整看完发奖 | `scene`, `platform` |
| `ad_closed_unrewarded` | 广告中途退出/超时/失败 | `scene`, `platform`, `reason` |
| `runtime_error` | 全局 `window.error` | `message`, `filename`, `lineno` |
| `unhandled_rejection` | 全局未捕获 Promise 异常 | `reason` |

---

## 6. 编译期全局常量协议

由 `rgcGameVitePlugin` 自动注入，并在 `src/virtual.d.ts` 中声明类型，可供业务代码做编译期死代码消除：

- `__RGC_GAME_ID__: string`
- `__RGC_TARGET__: string`（如 `'taptap'`、`'wechat'`、`'web'`）
- `__RGC_SHELL__: string`（如 `'web'`、`'minigame'`）
- `__RGC_PLATFORM__: string`（如 `'taptap'`、`'wechat'`）
- `__RGC_CLOUD__: string`（如 `'taptap-cloud'`、`'composite(taptap-cloud+custom-http)'`）
