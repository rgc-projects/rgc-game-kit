/**
 * Multi-game Cloudflare Worker backend compatible with `@rgc/game-kit/cloud/custom`.
 * Isolated per `gameId` + `X-RGC-Player` header.
 *
 * Endpoints:
 *   GET  /v1/games/:gameId/saves/:slot
 *   PUT  /v1/games/:gameId/saves/:slot
 *   GET  /v1/games/:gameId/config
 *   POST /v1/games/:gameId/leaderboards/:boardId
 *   GET  /v1/games/:gameId/leaderboards/:boardId
 *   POST /v1/games/:gameId/telemetry
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-RGC-Key, X-RGC-Game, X-RGC-Platform, X-RGC-Player, X-RGC-Auth-Code',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

function sanitizeKey(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (env.API_KEY && request.headers.get('X-RGC-Key') !== env.API_KEY) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    // Expected: ['v1', 'games', gameId, resource, resourceId?]
    if (parts[0] !== 'v1' || parts[1] !== 'games' || !parts[2]) {
      return json({ ok: true, service: 'rgc-cloud-service' });
    }

    const gameId = sanitizeKey(parts[2]);
    const resource = parts[3];
    const resourceId = sanitizeKey(parts[4] || 'main');
    const playerId = sanitizeKey(request.headers.get('X-RGC-Player') || 'guest');
    const kv = env.RGC_DATA;

    // 1. Cloud Saves
    if (resource === 'saves') {
      const key = `save:${gameId}:${playerId}:${resourceId}`;
      if (request.method === 'GET') {
        const raw = kv ? await kv.get(key) : null;
        if (!raw) return json({ envelope: null }, 404);
        const envelope = JSON.parse(raw);
        return json({ envelope, revision: envelope.revision });
      }
      if (request.method === 'PUT') {
        const body = await request.json();
        if (!body?.envelope) return json({ error: 'Missing envelope' }, 400);
        const revision = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const envelope = { ...body.envelope, revision };
        if (kv) await kv.put(key, JSON.stringify(envelope));
        return json({ ok: true, revision });
      }
    }

    // 2. Remote Config
    if (resource === 'config' && request.method === 'GET') {
      const raw = kv ? await kv.get(`config:${gameId}`) : null;
      const config = raw ? JSON.parse(raw) : { adsEnabled: true };
      return json({ config });
    }

    // 3. Leaderboards
    if (resource === 'leaderboards') {
      const boardKey = `lb:${gameId}:${resourceId}`;
      if (request.method === 'POST') {
        const body = await request.json();
        const score = Number(body?.score);
        if (!Number.isFinite(score)) return json({ error: 'Invalid score' }, 400);
        const existing = kv ? JSON.parse((await kv.get(boardKey)) || '[]') : [];
        const nextMap = new Map(existing.map((e) => [e.playerId, e]));
        const prev = nextMap.get(playerId);
        if (!prev || score > prev.score) {
          nextMap.set(playerId, {
            playerId,
            nickname: String(body?.nickname || 'Player').slice(0, 32),
            score,
            meta: body?.meta,
            updatedAtMs: Date.now(),
          });
        }
        const sorted = [...nextMap.values()]
          .sort((a, b) => b.score - a.score)
          .slice(0, 200);
        if (kv) await kv.put(boardKey, JSON.stringify(sorted));
        return json({ ok: true });
      }
      if (request.method === 'GET') {
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50)));
        const raw = kv ? JSON.parse((await kv.get(boardKey)) || '[]') : [];
        const entries = raw.slice(0, limit).map((item, idx) => ({ rank: idx + 1, ...item }));
        return json({ entries });
      }
    }

    // 4. Telemetry ingestion
    if (resource === 'telemetry' && request.method === 'POST') {
      const body = await request.json();
      const count = Array.isArray(body?.events) ? body.events.length : 0;
      console.log(`[rgc:telemetry] game=${gameId} player=${playerId} events=${count}`);
      return json({ ok: true, accepted: count });
    }

    return json({ error: 'Not Found' }, 404);
  },
};
