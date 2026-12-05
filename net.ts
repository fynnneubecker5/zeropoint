import type { Player } from './player';

export interface BotSnapshot {
  id: string;
  n: string;
  s: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  sh: number;
  alive: 0 | 1;
  gl: 0 | 1;
}

export interface RemoteState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  sh: number;
  gl: 0 | 1;
}

export interface MatchSync {
  phase: string;
  alive: number;
  stormR: number;
  stormX: number;
  stormZ: number;
  timer: number;
}

/**
 * Where the relay lives.
 *   1. window.__ZEROPOINT_RELAY__  — set by the host page at run time
 *   2. VITE_RELAY_URL              — baked in at build time
 *   3. same origin /ws             — the Vite dev server and self-hosted builds
 * The published static site has no relay, so it needs one of the first two.
 */
const RELAY_KEY = 'zeropoint.relay';

function usableRelay(url: string | null | undefined): string | null {
  if (!url) return null;
  return /^wss?:\/\//i.test(url.trim()) ? url.trim() : null;
}

function relayUrl(): string {
  const injected = usableRelay((globalThis as unknown as { __ZEROPOINT_RELAY__?: string }).__ZEROPOINT_RELAY__);
  // ?relay=wss://host/ws lets a static build use a hosted server with no rebuild;
  // the choice is remembered so links survive a reload.
  const fromQuery = usableRelay(new URLSearchParams(location.search).get('relay'));
  if (fromQuery) {
    try {
      localStorage.setItem(RELAY_KEY, fromQuery);
    } catch {
      /* storage may be unavailable */
    }
  }
  let stored: string | null = null;
  try {
    stored = usableRelay(localStorage.getItem(RELAY_KEY));
  } catch {
    stored = null;
  }
  const built = usableRelay((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_RELAY_URL);
  const chosen = injected || fromQuery || stored || built;
  if (chosen) return chosen;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

/**
 * Thin client for the relay in server/relay-core.mjs. The server validates
 * movement steps, hit range, damage and hit rate; it does not simulate, so
 * movement is still client-authoritative with interpolation.
 */
function withRoom(url: string, room: string): string {
  if (!room) return url;
  return `${url}${url.includes('?') ? '&' : '?'}room=${encodeURIComponent(room)}`;
}

export class NetClient {
  status: 'offline' | 'connecting' | 'connected' | 'error' = 'offline';
  you = '';
  host = '';
  /** Room we are connected to — a party code maps to `party-<code>`. */
  room = '';
  players = new Map<string, { id: string; name: string }>();
  pop = 0;
  isHost = false;
  latency = 0;
  private socket: WebSocket | null = null;
  private name = 'Ranger';
  private mode = 'battle-royale';
  private stateTimer = 0;
  private pingTimer = 0;
  private keepAlive: number | null = null;

  onJoined?: (id: string, name: string) => void;
  onLeft?: (id: string) => void;
  onState?: (id: string, s: RemoteState) => void;
  onHit?: (target: string, damage: number, weapon: string, head: boolean) => void;
  onKill?: (target: string, weapon: string) => void;
  onBots?: (bots: BotSnapshot[]) => void;
  onMatch?: (m: MatchSync) => void;
  onHost?: (id: string) => void;
  onPop?: (count: number) => void;
  onChat?: (name: string, text: string) => void;
  onLaunch?: (mode: string) => void;

  get online() {
    return this.status === 'connected';
  }

  connect(name: string, mode: string, room = ''): Promise<boolean> {
    this.name = name;
    this.mode = mode;
    // Already in the room (e.g. a party that connected from the menu).
    if (this.status === 'connected' && this.room === room) return Promise.resolve(true);
    if (this.socket) this.close();
    return new Promise((resolve) => {
      const url = withRoom(relayUrl(), room);
      this.room = room;
      this.status = 'connecting';
      let settled = false;
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch {
        this.status = 'error';
        resolve(false);
        return;
      }
      this.socket = socket;
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.status = 'error';
          try {
            socket.close();
          } catch {
            /* noop */
          }
          resolve(false);
        }
      }, 2500);

      socket.onopen = () => {
        socket.send(JSON.stringify({ t: 'join', name: this.name, mode: this.mode }));
      };
      socket.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          this.status = 'error';
          resolve(false);
        }
      };
      socket.onclose = () => {
        this.stopKeepAlive();
        this.status = 'offline';
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          resolve(false);
        }
      };
      socket.onmessage = (ev) => {
        let msg: any;
        try {
          msg = JSON.parse(ev.data as string);
        } catch {
          return;
        }
        switch (msg.t) {
          case 'welcome': {
            this.you = msg.you;
            this.host = msg.host;
            this.isHost = msg.host === msg.you;
            this.status = 'connected';
            this.players.clear();
            for (const p of msg.players ?? []) this.players.set(p.id, p);
            this.startKeepAlive();
            if (!settled) {
              settled = true;
              window.clearTimeout(timeout);
              resolve(true);
            }
            break;
          }
          case 'joined':
            this.players.set(msg.player.id, msg.player);
            this.onJoined?.(msg.player.id, msg.player.name);
            break;
          case 'left':
            this.players.delete(msg.id);
            this.onLeft?.(msg.id);
            break;
          case 'host':
            this.host = msg.id;
            this.isHost = msg.id === this.you;
            this.onHost?.(msg.id);
            break;
          case 'pop':
            this.pop = msg.count;
            this.onPop?.(msg.count);
            break;
          case 'state':
            this.onState?.(msg.id, { x: msg.p.x, y: msg.p.y, z: msg.p.z, yaw: msg.p.yaw, pitch: msg.p.pitch, hp: msg.hp, sh: msg.sh, gl: msg.gl ? 1 : 0 });
            break;
          case 'hit':
            if (msg.target === this.you) this.onHit?.(msg.target, msg.damage, msg.weapon, !!msg.head);
            break;
          case 'kill':
            if (msg.target === this.you) this.onKill?.(msg.target, msg.weapon);
            break;
          case 'bot':
            this.onBots?.(msg.bots ?? []);
            break;
          case 'match':
            this.onMatch?.(msg);
            break;
          case 'chat':
            this.onChat?.(msg.name, msg.text);
            break;
          case 'launch':
            this.onLaunch?.(String(msg.mode ?? 'solo'));
            break;
          case 'pong':
            this.latency = performance.now() - msg.ts;
            break;
        }
      };
    });
  }

  /** Pings outside of a match too, so a party does not look offline. */
  private startKeepAlive() {
    this.stopKeepAlive();
    this.keepAlive = window.setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ t: 'ping', ts: performance.now() }));
    }, 2000);
  }

  private stopKeepAlive() {
    if (this.keepAlive !== null) {
      window.clearInterval(this.keepAlive);
      this.keepAlive = null;
    }
  }

  tick(dt: number, player: Player, force = false) {
    if (!this.online || !this.socket) return;
    this.stateTimer -= dt;
    this.pingTimer -= dt;
    if (this.pingTimer <= 0) {
      this.pingTimer = 2;
      this.socket.send(JSON.stringify({ t: 'ping', ts: performance.now() }));
    }
    if (this.stateTimer > 0 && !force) return;
    this.stateTimer = 1 / 15;
    this.socket.send(
      JSON.stringify({
        t: 'state',
        p: { x: player.pos.x, y: player.pos.y, z: player.pos.z, yaw: player.yaw, pitch: player.pitch },
        hp: Math.round(player.health),
        sh: Math.round(player.shield),
        gl: player.gliding ? 1 : 0,
      }),
    );
  }

  sendHit(target: string, damage: number, weapon: string, head: boolean) {
    if (!this.online || !this.socket) return;
    this.socket.send(JSON.stringify({ t: 'hit', target, damage, weapon, head }));
  }

  sendKill(target: string, weapon: string) {
    if (!this.online || !this.socket) return;
    this.socket.send(JSON.stringify({ t: 'kill', target, weapon }));
  }

  sendBots(bots: BotSnapshot[]) {
    if (!this.online || !this.socket) return;
    this.socket.send(JSON.stringify({ t: 'bot', bots }));
  }

  sendMatch(m: MatchSync) {
    if (!this.online || !this.socket) return;
    this.socket.send(JSON.stringify({ t: 'match', ...m }));
  }

  /** Party leader → everyone else in the room starts the same match. */
  sendLaunch(mode: string) {
    if (!this.online || !this.socket) return;
    this.socket.send(JSON.stringify({ t: 'launch', mode }));
  }

  sendChat(text: string) {
    if (!this.online || !this.socket) return;
    this.socket.send(JSON.stringify({ t: 'chat', text }));
  }

  close() {
    this.stopKeepAlive();
    this.status = 'offline';
    try {
      this.socket?.close();
    } catch {
      /* noop */
    }
    this.socket = null;
    this.players.clear();
    this.room = '';
    this.you = '';
    this.host = '';
  }
}

/** Probe the relay before the player commits to an online match. */
export async function probeRelay(): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    try {
      const ws = new WebSocket(relayUrl());
      const t = window.setTimeout(() => {
        if (!done) {
          done = true;
          try {
            ws.close();
          } catch {
            /* noop */
          }
          resolve(false);
        }
      }, 1800);
      ws.onopen = () => {
        ws.send(JSON.stringify({ t: 'join', name: 'probe', mode: 'probe' }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string);
          if (msg.t === 'welcome') {
            done = true;
            window.clearTimeout(t);
            ws.close();
            resolve(true);
          }
        } catch {
          /* noop */
        }
      };
      ws.onerror = () => {
        if (!done) {
          done = true;
          window.clearTimeout(t);
          resolve(false);
        }
      };
    } catch {
      resolve(false);
    }
  });
}
