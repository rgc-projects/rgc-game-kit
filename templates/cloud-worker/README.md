# `rgc-cloud-worker` — 多游戏共享 Cloudflare Workers 后端模板

与 `@rgc/game-kit/cloud/custom` 100% 协议对齐的轻量无服务器后端，按 `gameId` + `X-RGC-Player` 自动隔离多款游戏的数据。

## 提供的 REST API v1 能力
- `GET / PUT /v1/games/:gameId/saves/:slot` — 玩家云存档读写（自动生成 `revision`）
- `GET /v1/games/:gameId/config` — 游戏远程配置热开关（如 `adsEnabled`）
- `POST / GET /v1/games/:gameId/leaderboards/:boardId` — 排行榜提交与 Top N 查询
- `POST /v1/games/:gameId/telemetry` — 批量埋点接收

完整字段与状态码规范见 [`../../docs/PROTOCOLS.md`](../../docs/PROTOCOLS.md)。

## 快速部署
1. 创建 Cloudflare KV 命名空间：
   ```powershell
   npx wrangler kv namespace create RGC_DATA
   ```
2. 将返回的 `id` 取消注释并填入 `wrangler.toml` 的 `[[kv_namespaces]]`。
3. 本地调试与部署：
   ```powershell
   npm install
   npm run dev
   npm run deploy
   ```
4. 在对应游戏的 `rgc.config.ts` 中将 `cloud: 'custom-http'` 并配置 `cloudOptions.custom.endpoint` 为已部署的 Worker 域名即可。
