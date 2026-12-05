// ZEROPOINT multiplayer relay — the shared server core.
//
// Used by BOTH the Vite dev plugin (server/multiplayer.ts) and the standalone
// server (server/relay.mjs), so there is exactly one implementation.
//
// What the server does today
//   • rooms of up to 50 players, host election, join/leave/pop, ping/pong
//   • relays player state (15 Hz) and gameplay events
//   • VALIDATES what it relays: positions may not teleport, hits must be in
//     range, damage is capped, hits are rate limited, target HP is tracked and
//     a 'kill' must match a target that is actually down.
// It does not simulate the world: movement is still client-authoritative. To go
// fully authoritative, replace the 'state' handler with a server tick that runs
// the same Player/Bot/combat code — the wire protocol stays identical.
//
// Protocol (JSON, one object per message):
//   c->s {t:'join', name, mode}            s->c {t:'welcome', you, room, host, players[], tickRate}
//   c->s {t:'state', p:{x,y,z,yaw,pitch}, hp, sh, gl}   s->c {t:'state', id, p, hp, sh, gl}
//   c->s {t:'hit', target, damage, weapon, head}        s->c {t:'hit', by, target, damage, weapon, head}
//   c->s {t:'kill', target, weapon}                     s->c {t:'kill', by, target, weapon}
//   c->s {t:'bot', bots}   (host)                       s->c {t:'bot', bots}
//   c->s {t:'match', ...}  (host)                       s->c {t:'match', ...}
//   c->s {t:'chat', text}                               s->c {t:'chat', id, name, text}
//   c->s {t:'ping', ts}                                 s->c {t:'pong', ts}
//                                                       s->c {t:'joined'|'left'|'host'|'pop'|'full'|'rejected', ...}

import { WebSocketServer, WebSocket } from 'ws';

export const LIMITS = {
  maxClientsPerRoom: 50,
  /** Largest accepted jump between two state updates, in metres. */
  maxStep: 9,
  /** Furthest apart shooter and target may be for a hit to count. */
  maxHitRange: 140,
  maxDamage: 90,
  hitsPerSecond: 14,
  joinTimeoutMs: 5000,
  idleTimeoutMs: 30000,
  // The client pings every 2 s, so a 30 s silence means a dead socket.
  pulseMs: 12000,
  maxChatLength: 160,
  minY: -30,
  maxY: 420,
};

const DEFAULT_ROOM = 'zeropoint';

function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function send(socket, msg) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId) {
  const payload = JSON.stringify(msg);
  for (const client of room.clients.values()) {
    if (client.id === exceptId) continue;
    if (client.socket.readyState === WebSocket.OPEN) client.socket.send(payload);
  }
}

function playerList(room) {
  return [...room.clients.values()].map((c) => ({ id: c.id, name: c.name }));
}

function reassignHost(room) {
  const next = [...room.clients.keys()][0] ?? null;
  if (next !== room.host) {
    room.host = next;
    broadcast(room, { t: 'host', id: next });
  }
}

/**
 * @param {Partial<typeof LIMITS> & { allowedOrigins?: string[] }} [options]
 */
export function createRelay(options = {}) {
  const limits = { ...LIMITS, ...options };
  const allowedOrigins = (options.allowedOrigins ?? []).filter(Boolean);
  const rooms = new Map();

  function roomFor(name) {
    let room = rooms.get(name);
    if (!room) {
      room = { id: name, clients: new Map(), host: null, nextId: 1 };
      rooms.set(name, room);
    }
    return room;
  }

  function takeHitToken(client) {
    const now = Date.now();
    client.tokens = Math.min(limits.hitsPerSecond, client.tokens + ((now - client.lastHit) / 1000) * limits.hitsPerSecond);
    client.lastHit = now;
    if (client.tokens < 1) return false;
    client.tokens -= 1;
    return true;
  }

  function join(socket, room, msg) {
    if (room.clients.size >= limits.maxClientsPerRoom) {
      send(socket, { t: 'full' });
      socket.close();
      return null;
    }
    const id = `p${room.nextId++}`;
    const client = {
      id,
      socket,
      name: String(msg.name ?? 'Ranger').slice(0, 18) || 'Ranger',
      mode: String(msg.mode ?? 'battle-royale').slice(0, 24),
      room,
      pos: { x: 0, y: 0, z: 0 },
      posValid: false,
      hp: 100,
      tokens: limits.hitsPerSecond,
      lastHit: Date.now(),
      last: Date.now(),
      joined: true,
    };
    room.clients.set(id, client);
    if (!room.host) room.host = id;

    send(socket, { t: 'welcome', you: id, room: room.id, host: room.host, tickRate: 15, players: playerList(room) });
    broadcast(room, { t: 'joined', player: { id, name: client.name } }, id);
    broadcast(room, { t: 'pop', count: room.clients.size });
    return client;
  }

  function onMessage(client, msg) {
    const room = client.room;
    client.last = Date.now();
    switch (msg?.t) {
      case 'state': {
        const p = msg.p ?? {};
        const next = { x: num(p.x), y: num(p.y), z: num(p.z) };
        if (next.y < limits.minY || next.y > limits.maxY) return;
        // Reject teleports: a doctored client cannot cross the island instantly.
        if (client.posValid && distance(next, client.pos) > limits.maxStep) return;
        client.pos = next;
        client.posValid = true;
        client.hp = Math.max(0, Math.min(200, num(msg.hp, client.hp)));
        broadcast(
          room,
          {
            t: 'state',
            id: client.id,
            p: { x: next.x, y: next.y, z: next.z, yaw: num(p.yaw), pitch: num(p.pitch) },
            hp: Math.round(client.hp),
            sh: Math.max(0, Math.min(100, num(msg.sh))),
            gl: msg.gl ? 1 : 0,
          },
          client.id,
        );
        return;
      }
      case 'hit': {
        const target = room.clients.get(String(msg.target ?? ''));
        if (!target || target.id === client.id) return;
        if (!takeHitToken(client)) return;
        const damage = Math.min(limits.maxDamage, Math.max(0, Math.round(num(msg.damage))));
        if (damage <= 0) return;
        if (client.posValid && target.posValid && distance(client.pos, target.pos) > limits.maxHitRange) return;
        target.hp = Math.max(0, target.hp - damage);
        broadcast(
          room,
          { t: 'hit', by: client.id, target: target.id, damage, weapon: String(msg.weapon ?? '').slice(0, 24), head: !!msg.head },
          client.id,
        );
        return;
      }
      case 'kill': {
        const target = room.clients.get(String(msg.target ?? ''));
        if (!target || target.id === client.id) return;
        if (target.hp > 1) return; // only a player who is actually down can be killed
        broadcast(room, { t: 'kill', by: client.id, target: target.id, weapon: String(msg.weapon ?? '').slice(0, 24) }, client.id);
        return;
      }
      case 'launch':
        // Party leader starts a match for everyone in the room.
        if (client.id === room.host) {
          broadcast(room, { t: 'launch', mode: String(msg.mode ?? 'solo').slice(0, 12), by: client.id }, client.id);
        }
        return;
      case 'bot':
        if (client.id === room.host) broadcast(room, { t: 'bot', bots: msg.bots }, client.id);
        return;
      case 'match':
        if (client.id === room.host) broadcast(room, { ...msg, t: 'match' }, client.id);
        return;
      case 'chat': {
        const text = String(msg.text ?? '').slice(0, limits.maxChatLength).trim();
        if (text) broadcast(room, { t: 'chat', id: client.id, name: client.name, text }, client.id);
        return;
      }
      case 'ping':
        send(client.socket, { t: 'pong', ts: msg.ts });
        return;
      default:
        return;
    }
  }

  function onConnection(socket, req) {
    const url = String(req?.url ?? '');
    let roomName = DEFAULT_ROOM;
    try {
      roomName = new URL(url, 'http://relay').searchParams.get('room') || DEFAULT_ROOM;
    } catch {
      /* keep the default room */
    }
    const room = roomFor(roomName.slice(0, 32));

    const joinTimer = setTimeout(() => {
      if (!pending.joined) socket.close();
    }, limits.joinTimeoutMs);
    const pending = { joined: false };

    socket.once('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      pending.joined = true;
      clearTimeout(joinTimer);
      if (msg?.t !== 'join') {
        socket.close();
        return;
      }
      const client = join(socket, room, msg);
      if (!client) return;
      socket.on('message', (data) => {
        let parsed;
        try {
          parsed = JSON.parse(String(data));
        } catch {
          return;
        }
        if (parsed && typeof parsed === 'object') onMessage(client, parsed);
      });
      socket.on('close', () => {
        room.clients.delete(client.id);
        broadcast(room, { t: 'left', id: client.id });
        broadcast(room, { t: 'pop', count: room.clients.size });
        if (room.host === client.id) reassignHost(room);
        if (room.clients.size === 0) rooms.delete(room.id);
      });
      socket.on('error', () => socket.close());
    });
    socket.on('close', () => clearTimeout(joinTimer));
  }

  function attach(server) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 });
    server.on('upgrade', (req, socket, head) => {
      const url = String(req.url ?? '');
      if (!url.startsWith('/ws')) return;
      const origin = req.headers?.origin;
      if (allowedOrigins.length && origin && !allowedOrigins.includes(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    wss.on('connection', (socket, req) => onConnection(socket, req));

    const pulse = setInterval(() => {
      const now = Date.now();
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) client.ping();
      }
      for (const room of rooms.values()) {
        for (const c of [...room.clients.values()]) {
          if (now - c.last > limits.idleTimeoutMs) c.socket.close();
        }
      }
    }, limits.pulseMs);
    wss.on('close', () => clearInterval(pulse));
    return wss;
  }

  function stats() {
    return {
      rooms: [...rooms.values()].map((r) => ({ id: r.id, clients: r.clients.size, host: r.host })),
      players: [...rooms.values()].reduce((n, r) => n + r.clients.size, 0),
    };
  }

  return { attach, stats, limits };
}
