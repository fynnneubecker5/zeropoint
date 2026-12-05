import * as THREE from 'three';
import type { Engine } from './engine';
import { World, type Destructible } from './world';
import { LootSystem } from './loot';
import { Storm } from './storm';
import { Fx } from './fx';
import { ProjectileSystem, fireWeapon, type CombatCtx } from './combat';
import { Player } from './player';
import { Bot } from './bots';
import { audio } from './audio';
import { GAME, POIS, RARITY_COLOR, SKINS, STORM_PHASES, WEAPONS, type Rarity } from './config';
import { EMPTY_INPUT, type MoveInput } from './types';
import type { HudState } from './hud';
import type { NetClient } from './net';
import { QUALITY_PRESETS, type QualityPreset } from './quality';
import { Rng, clamp, lerp } from './rng';
import { SURVIVAL_RECIPES, Survival, survivalLoadout } from './survival';

export type MatchPhase = 'lobby' | 'bus' | 'drop' | 'playing' | 'ended';

export interface MatchResult {
  won: boolean;
  placement: number;
  kills: number;
  damage: number;
  survival: number;
  chests: number;
  /** Nights survived in Survival. */
  waves?: number;
  mode?: 'br' | 'survival';
}

export interface MatchOptions {
  name: string;
  skinId: string;
  mode: 'solo' | 'duos' | 'squads' | 'survival';
  net: NetClient | null;
  sensitivity: number;
  fov: number;
  botCount?: number;
  seed?: number;
}

interface BuiltPiece {
  mesh: THREE.Mesh;
  extras: THREE.Object3D[];
  hp: number;
  colliders: import('./world').Collider[];
}

const TEAM_COLORS = ['#22e8ff', '#ff2fb8', '#ffd166', '#3ddc84'];

export class Match {
  readonly engine: Engine;
  readonly scene: THREE.Scene;
  readonly world: World;
  readonly loot: LootSystem;
  readonly storm: Storm;
  readonly fx: Fx;
  quality: QualityPreset = QUALITY_PRESETS.high;
  private visScratch: Player[] = [];
  readonly projectiles: ProjectileSystem;
  readonly players: Player[] = [];
  readonly local: Player;
  readonly bots: Bot[] = [];
  readonly survival: Survival | null;
  readonly remotes = new Map<string, Player>();
  phase: MatchPhase = 'lobby';
  time = 0;
  aliveCount = 1;
  spectating = false;
  spectatorTarget: Player | null = null;
  ended = false;
  online = false;
  netLabel = 'SOLO · BOTS';
  chestsOpened = 0;
  killFeed: { text: string; time: number; accent: string }[] = [];
  onEnd?: (result: MatchResult) => void;

  private opts: MatchOptions;
  private combat: CombatCtx;
  private botEnv!: { world: World; players: Player[]; storm: Storm; loot: LootSystem; combat: CombatCtx; time: number; teamSize: number };
  private teamSize = 1;
  private botJumpAt: number[] = [];
  private ejected = new Set<string>();
  /** Only the host simulates bots and owns the win condition. */
  private isHostClient = true;
  private rng: Rng;
  private bus = new THREE.Group();
  private busStart = new THREE.Vector3();
  private busDir = new THREE.Vector3(0, 0, 1);
  private busT = 0;
  private busLength = 900;
  private lobbyTimer = GAME.lobbyTime;
  private platform: THREE.Group;
  private platformCollider: import('./world').Collider | null = null;
  lobbyTimeLeft = GAME.lobbyTime;
  private built: BuiltPiece[] = [];
  private stormTick = 0;
  private matchStartTime = 0;
  private survivalTime = 0;
  private endTimer = -1;
  private camYaw = 0;
  private camPitch = 0.1;
  private camPos = new THREE.Vector3();
  private hudCache: HudState | null = null;
  private netBotTimer = 0;
  private netMatchTimer = 0;
  private camUp = new THREE.Vector3(0, 1, 0);
  private pendingRemote = new Map<string, { x: number; y: number; z: number; yaw: number; pitch: number; hp: number; sh: number; gl: 1 | 0 }>();
  private netBots = new Map<string, Player>();
  private netPhase: string | null = null;

  constructor(engine: Engine, opts: MatchOptions) {
    this.engine = engine;
    this.opts = opts;
    this.scene = engine.gameScene;
    this.rng = new Rng(opts.seed ?? (Date.now() & 0x7fffffff));
    this.online = !!opts.net?.online && !opts.net.isHost ? true : !!opts.net?.online;
    this.netLabel = opts.net?.online ? (opts.net.isHost ? 'ONLINE · HOST' : 'ONLINE') : 'LOCAL · BOTS';

    this.world = new World(opts.seed ?? 20251205);
    this.scene.add(this.world.group);
    this.loot = new LootSystem(this.scene, this.world, opts.seed ?? 20251205);
    this.storm = new Storm(this.scene, opts.seed ?? 20251205);
    this.fx = new Fx(this.scene);
    this.projectiles = new ProjectileSystem(this.scene);

    this.local = new Player('you', opts.name || 'Ranger', opts.skinId, true, false);
    this.players.push(this.local);
    this.scene.add(this.local.character.group);

    const survivalMode = opts.mode === 'survival';
    this.teamSize = opts.mode === 'solo' || survivalMode ? 1 : opts.mode === 'duos' ? 2 : 4;
    this.local.team = 0;
    this.isHostClient = survivalMode || !opts.net || !opts.net.online ? true : opts.net.isHost;
    const botCount = survivalMode ? 0 : this.isHostClient ? (opts.botCount ?? GAME.maxPlayers - 1) : 0;
    const botRng = new Rng(this.rng.int(1, 999999));
    for (let i = 0; i < botCount; i++) {
      const bot = new Bot(i, botRng);
      // The first few bots are your squad-mates in duos/squads.
      bot.player.team = this.teamSize === 1 ? i + 1 : i < this.teamSize - 1 ? 0 : Math.floor((i - (this.teamSize - 1)) / this.teamSize) + 1;
      this.bots.push(bot);
      this.players.push(bot.player);
      this.scene.add(bot.player.character.group);
      this.botJumpAt.push(botRng.range(0.14, 0.94));
    }

    this.combat = {
      world: this.world,
      fx: this.fx,
      players: this.players,
      projectiles: this.projectiles,
      onDamage: (victim, amount, attacker, head, weapon) => this.onDamage(victim, amount, attacker, head, weapon),
      onDestroyed: (d, by) => this.onDestroyed(d, by),
    };
    this.botEnv = { world: this.world, players: this.players, storm: this.storm, loot: this.loot, combat: this.combat, time: 0, teamSize: this.teamSize };

    // Survival runs its own day/night director instead of bots and a storm.
    this.survival = survivalMode
      ? new Survival({
          scene: this.scene,
          world: this.world,
          local: this.local,
          players: this.players,
          loot: this.loot,
          fx: this.fx,
          rng: this.rng,
          feed: (text, accent) => this.pushKillFeed(text, accent),
          hurt: (amount, attacker) => this.hurtLocal(amount, 'claw', attacker),
          damageBuilt: (pos, amount) => this.damageBuiltAt(pos, amount),
          setLighting: (night) => this.engine.setTimeOfDay(night),
          onWin: (nights) => this.endMatch(true, nights),
          onLose: (nights) => this.endMatch(false, nights),
        })
      : null;

    this.platform = this.buildPlatform();
    this.scene.add(this.platform);
    this.scene.add(this.bus);
    this.buildBus();

    // Bus route across the island.
    const ang = this.rng.range(0, Math.PI * 2);
    this.busStart.set(Math.cos(ang) * 460, GAME.busAltitude, Math.sin(ang) * 460);
    this.busDir.set(-Math.cos(ang), 0, -Math.sin(ang)).normalize();
    this.busLength = 940;

    this.setupLobby();
    this.bindNet();
    this.engine.setFov(opts.fov);
    audio.duckMusic(false);
  }

  // ---- setup -------------------------------------------------------------
  private buildPlatform(): THREE.Group {
    const g = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 16, 0.6, 40),
      new THREE.MeshLambertMaterial({ color: new THREE.Color('#1b2145') }),
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(16, 0.35, 8, 60),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#22e8ff') }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.35;
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.2, 0.1, 24),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2fb8'), transparent: true, opacity: 0.5 }),
    );
    pad.position.y = 0.35;
    g.add(disc, ring, pad);
    // Hovering above Neon City so the lobby looks down on the island.
    g.position.set(0, 208, 0);
    this.platformCollider = {
      minX: -16,
      maxX: 16,
      minY: 207.7,
      maxY: 208.3,
      minZ: -16,
      maxZ: 16,
      solid: true,
    };
    this.world.grid.add(this.platformCollider);
    return g;
  }

  private buildBus() {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(8, 4.2, 16),
      new THREE.MeshLambertMaterial({ color: new THREE.Color('#2b3350') }),
    );
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 0.7, 16.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2fb8') }),
    );
    stripe.position.y = 1.4;
    const windows = new THREE.Mesh(
      new THREE.BoxGeometry(8.3, 1.1, 14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#7ef9ff'), transparent: true, opacity: 0.75 }),
    );
    windows.position.y = 0.2;
    const thrusterMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#22e8ff') });
    for (const x of [-3.2, 3.2]) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.4, 1.6, 10), thrusterMat);
      t.rotation.x = Math.PI / 2;
      t.position.set(x, -2.2, 7);
      this.bus.add(t);
    }
    const balloon = new THREE.Mesh(
      new THREE.SphereGeometry(7, 16, 12),
      new THREE.MeshLambertMaterial({ color: new THREE.Color('#3a4a86') }),
    );
    balloon.position.y = 7.5;
    balloon.scale.set(1, 0.8, 1.4);
    this.bus.add(body, stripe, windows, balloon);
    this.bus.visible = false;
  }

  private setupLobby() {
    this.phase = 'lobby';
    this.lobbyTimer = GAME.lobbyTime;
    this.busT = 0;
    this.bus.visible = false;
    this.platform.visible = true;
    this.storm.active = false;
    this.matchStartTime = this.time;
    const center = this.platform.position;
    this.local.spawn(new THREE.Vector3(center.x, center.y + 0.5, center.z));
    this.local.yaw = Math.PI * 0.25;
    const botRng = new Rng(4711);
    this.bots.forEach((bot, i) => {
      const a = (i / Math.max(1, this.bots.length)) * Math.PI * 2;
      const r = 3.5 + (i % 5) * 2.4;
      bot.spawnAt(new THREE.Vector3(center.x + Math.cos(a) * r, center.y + 0.5, center.z + Math.sin(a) * r));
      bot.player.yaw = a + Math.PI;
    });
    void botRng;
  }

  private bindNet() {
    const net = this.opts.net;
    if (!net?.online) return;
    net.onJoined = (id, name) => this.addRemote(id, name);
    net.onLeft = (id) => this.removeRemote(id);
    net.onState = (id, s) => {
      this.pendingRemote.set(id, s);
    };
    net.onHit = (_target, damage, weapon) => this.hurtLocal(damage, weapon, 'a rival');
    net.onKill = (_target, weapon) => this.hurtLocal(9999, weapon, 'a rival');
    net.onBots = (bots) => this.applyBotSnapshot(bots);
    net.onMatch = (m) => {
      this.netPhase = m.phase;
      if (!net.isHost) {
        this.storm.radius = m.stormR;
        this.storm.center.set(m.stormX, m.stormZ);
        if (this.storm.active) this.storm.timer = Math.max(0.1, m.timer);
        this.aliveCount = Math.max(1, m.alive);
        if (m.phase === 'ended' && !this.ended) this.endMatch(this.local.alive);
      }
    };
    for (const [id, p] of net.players) if (id !== net.you) this.addRemote(id, p.name);
  }

  private addRemote(id: string, name: string) {
    if (id === 'you' || this.remotes.has(id)) return;
    const skin = SKINS[Math.floor(this.rng.float() * SKINS.length)].id;
    const p = new Player(id, name, skin, false, false);
    p.isRemote = true;
    p.spawn(new THREE.Vector3(this.platform.position.x, this.platform.position.y + 0.5, this.platform.position.z));
    this.remotes.set(id, p);
    this.players.push(p);
    this.scene.add(p.character.group);
    this.pushKillFeed(`${name} joined the match`, '#7ef9ff');
  }

  private removeRemote(id: string) {
    const p = this.remotes.get(id);
    if (!p) return;
    this.remotes.delete(id);
    const i = this.players.indexOf(p);
    if (i >= 0) this.players.splice(i, 1);
    this.scene.remove(p.character.group);
    this.pushKillFeed(`${p.name} left`, '#9aa4b2');
  }

  // ---- lifecycle ---------------------------------------------------------
  start() {
    if (this.survival) this.startSurvival();
    else this.setupLobby();
  }

  /** Survival skips the lobby and the bus: you wake up on the island. */
  private startSurvival() {    this.phase = 'playing';
    this.platform.visible = false;
    if (this.platformCollider) {
      this.world.grid.remove(this.platformCollider);
      this.platformCollider = null;
    }
    const poi = POIS.find((p) => p.kind === 'city') ?? POIS[0];
    this.local.spawn(this.world.randomSpot(poi, this.rng));
    survivalLoadout(this.local);
    this.local.yaw = this.rng.range(0, Math.PI * 2);
    this.camYaw = this.local.yaw;
    this.camPitch = 0.14;
    this.camPos.set(this.local.pos.x, this.local.pos.y + 4, this.local.pos.z + 8);
    this.matchStartTime = this.time;
    this.survival?.begin();
  }

  toggleCraft() {
    if (!this.survival || this.ended) return;
    this.craftOpen = !this.craftOpen;
    this.craftPressed = 0;
  }

  dispose() {
    if (this.survival) this.engine.setTimeOfDay(0);
    this.scene.remove(this.world.group);
    this.scene.remove(this.platform);
    this.scene.remove(this.bus);
    this.loot.dispose();
    this.storm.dispose(this.scene);
    this.projectiles.clear();
    this.fx.clear();
    for (const p of this.players) this.scene.remove(p.character.group);
    for (const b of this.built) {
      this.scene.remove(b.mesh);
      for (const e of b.extras) this.scene.remove(e);
    }
    this.built.length = 0;
  }

  // ---- helpers -----------------------------------------------------------
  playerById(id: string): Player | null {
    for (const p of this.players) if (p.id === id && p.alive) return p;
    return null;
  }

  hurtLocal(amount: number, weapon: string, attackerName: string) {
    if (!this.local.alive) return;
    this.local.applyDamage(amount);
    audio.hurt();
    this.engine.shake(0.35);
    if (!this.local.alive) this.onLocalDeath(attackerName, weapon);
  }

  private onDamage(victim: Player, amount: number, attacker: Player, head: boolean, weapon: string) {
    if (!victim.alive || this.ended) return;
    if (this.teamSize > 1 && victim.team === attacker.team) return;
    const before = victim.health + victim.shield;
    victim.applyDamage(amount);
    const dealt = before - (victim.health + victim.shield);
    attacker.damageDealt += dealt;
    if (attacker.isLocal) {
      this.hitMarker = head ? 1.5 : 1;
      audio.hit();
    }
    if (victim.isLocal) {
      audio.hurt();
      this.engine.shake(0.4);
    }
    if (attacker.isLocal && victim.isBot) {
      victim.lastAttackerId = attacker.id;
    }
    // Tell the real player they were hit (their client owns their health).
    if (this.opts.net?.online && victim.isRemote) {
      this.opts.net.sendHit(victim.id, Math.round(amount * 100) / 100, weapon, head);
    }
    if (!victim.alive) this.eliminate(victim, attacker, weapon);
  }

  hitMarker = 0;

  private eliminate(victim: Player, attacker: Player | null, weapon: string) {
    this.aliveCount = this.players.filter((p) => p.alive).length;
    victim.placement = Math.max(1, this.aliveCount + 1);
    if (attacker) attacker.kills += 1;
    this.pushKillFeed(`${attacker?.name ?? 'The storm'} eliminated ${victim.name} · ${weapon}`, '#ff6b3d');
    this.fx.explosion(victim.pos.clone().setY(victim.pos.y + 1), '#ff2fb8', 2.2);
    // Drop their best weapon.
    const dropped = victim.slots.find((s, i) => i < 4 && s?.weapon);
    if (dropped) {
      victim.slots[victim.slots.indexOf(dropped)] = null;
      this.loot.dropAt(victim.pos.clone(), dropped);
    }
    if (victim.isLocal) this.onLocalDeath(attacker?.name ?? 'the storm', weapon);
    if (this.opts.net?.online && attacker?.isLocal && victim.isRemote) {
      this.opts.net.sendKill(victim.id, weapon);
    }
    this.checkEnd();
  }

  private onLocalDeath(attackerName: string, weapon: string) {
    this.local.alive = false;
    this.spectating = true;
    this.spectatorTarget = this.players.find((p) => p.alive && p !== this.local) ?? null;
    this.pushKillFeed(`You were eliminated by ${attackerName} · ${weapon}`, '#ff3b6b');
    audio.duckMusic(true);
    this.checkEnd();
  }

  private onDestroyed(d: Destructible, by: Player) {
    d.alive = false;
    d.mesh.visible = false;
    if (d.colliders) {
      for (const c of d.colliders) this.world.grid.remove(c);
      d.colliders = undefined;
    }
    this.fx.explosion(d.pos.clone(), d.resource === 'wood' ? '#3ddc84' : d.resource === 'stone' ? '#b9c4d4' : '#ffd166', 1.4);
    audio.build();
    // Survival resource nodes feed the crafting bench instead of build scrap.
    if (d.resource && this.survival) {
      this.survival.harvest(d.resource, d.yield ?? 5);
      return;
    }
    const gain = d.materials;
    by.materials = Math.min(GAME.maxMaterials, by.materials + gain);
    if (by.isLocal) this.pushKillFeed(`+${gain} materials`, '#ffd166');
  }

  private pushKillFeed(text: string, accent: string) {
    this.killFeed.unshift({ text, time: 5.5, accent });
    if (this.killFeed.length > 6) this.killFeed.pop();
  }

  private checkEnd() {
    // Survival owns its win/lose condition (nights, not last-one-standing).
    if (this.survival) return;
    const alivePlayers = this.players.filter((p) => p.alive);
    this.aliveCount = alivePlayers.length;
    if (this.ended) return;
    if (alivePlayers.length === 0) {
      this.endMatch(false);
      return;
    }
    const teams = new Set(alivePlayers.map((p) => p.team));
    if (teams.size <= 1) this.endMatch(alivePlayers.some((p) => p.isLocal));
  }

  private endMatch(won: boolean, waves?: number) {
    if (this.ended) return;
    this.ended = true;
    this.phase = 'ended';
    this.endTimer = 1.4;
    this.storm.active = false;
    if (!this.local.alive) this.local.placement = Math.max(1, this.aliveCount + 1);
    else this.local.placement = 1;
    this.survivalTime = Math.max(1, this.time - this.matchStartTime);
    if (won) audio.victory();
    else audio.defeat();
    const result: MatchResult = {
      won,
      placement: this.local.placement || 1,
      kills: this.local.kills,
      damage: Math.round(this.local.damageDealt),
      survival: this.survivalTime,
      chests: this.chestsOpened,
      waves,
      mode: this.survival ? 'survival' : 'br',
    };
    window.setTimeout(() => this.onEnd?.(result), 1200);
  }

  // ---- bus ---------------------------------------------------------------
  private startBus() {
    this.phase = 'bus';
    this.platform.visible = false;
    if (this.platformCollider) {
      this.world.grid.remove(this.platformCollider);
      this.platformCollider = null;
    }
    this.bus.visible = true;
    this.busT = 0;
    this.bus.position.copy(this.busStart);
    this.bus.lookAt(this.busStart.clone().add(this.busDir));
    this.local.character.group.visible = false;
    this.local.pos.copy(this.busStart);
    for (const bot of this.bots) bot.player.character.group.visible = false;
    this.camYaw = Math.atan2(this.busDir.x, this.busDir.z);
    this.camPitch = 0.2;
  }

  private busPositionAt(t: number): THREE.Vector3 {
    return this.busStart.clone().addScaledVector(this.busDir, t * this.busLength);
  }

  private eject(players: Player[]) {
    const pos = this.bus.position.clone();
    for (const p of players) {
      this.ejected.add(p.id);
      p.spawn(pos.clone(), false);
      p.gliding = false;
      p.grounded = false;
      p.character.group.visible = true;
      p.vel.set(0, -6, 0);
      // Everyone starts with a weak gun so the first minutes are not empty.
      const start = WEAPONS.pulse;
      p.give({
        uid: Math.floor(Math.random() * 1e9),
        kind: 'weapon',
        weapon: start,
        rarity: 'common',
        ammo: start.mag,
        label: start.name,
      });
      p.ammo.light = 60;
      p.materials = 30;
      p.equip(0);
    }
    for (const b of this.bots) if (players.includes(b.player)) b.resetAggro();
    // The bus keeps flying after the first person jumps; the match clock and
    // storm only start once the local player is out.
    if (players.includes(this.local)) {
      if (this.phase === 'bus' || this.phase === 'lobby') this.phase = 'drop';
      this.matchStartTime = this.time;
      if (!this.storm.active) {
        this.storm.begin(new THREE.Vector2(0, 0));
        audio.storm();
      }
    }
  }

  private ejectLocalNow() {
    if (this.phase !== 'bus') return;
    this.eject([this.local]);
    audio.glide();
  }

  private ejectAllRemaining() {
    const stillIn = this.players.filter((p) => p.alive && !this.ejected.has(p.id));
    if (stillIn.length) this.eject(stillIn);
  }

  // ---- input -------------------------------------------------------------
  get input(): MoveInput {
    return this._input;
  }
  private _input: MoveInput = { ...EMPTY_INPUT };

  setInput(i: MoveInput) {
    this._input = i;
  }

  // ---- frame -------------------------------------------------------------
  update(dt: number) {
    this.time += dt;
    this.hitMarker = Math.max(0, this.hitMarker - dt * 3);
    for (const k of this.killFeed) k.time -= dt;
    while (this.killFeed.length && this.killFeed[this.killFeed.length - 1].time <= 0) this.killFeed.pop();
    this.world.update(dt, this.time);
    this.fx.update(dt);
    this.loot.update(dt, this.time, this.engine.camera.position);
    this.storm.update(dt);

    switch (this.phase) {
      case 'lobby':
        this.updateLobby(dt);
        break;
      case 'bus':
        this.updateBus(dt);
        break;
      case 'drop':
      case 'playing':
        this.updatePlaying(dt);
        break;
      case 'ended':
        this.updatePlaying(dt, true);
        break;
    }

    this.projectiles.update(dt, this.combat);
    this.applyStormDamage(dt);
    this.updateRemotesVisual(dt);
    this.updateCamera(dt);
    this.syncNet(dt);
    this.hudCache = null;
  }

  private updateLobby(dt: number) {
    this.lobbyTimer -= dt;
    this.lobbyTimeLeft = Math.max(0, this.lobbyTimer);
    for (const bot of this.bots) bot.player.update(dt, EMPTY_INPUT, this.world);
    this.local.update(dt, { ...EMPTY_INPUT }, this.world);
    this.camYaw += dt * 0.25;
    if (this.lobbyTimer <= 0) this.startBus();
  }

  private updateBus(dt: number) {
    this.advanceBus(dt);
    if (this.phase === 'bus' && this._input.jumpPressed) this.ejectLocalNow();
  }

  /** Keeps the bus flying and dropping bots even after the player jumps. */
  private advanceBus(dt: number) {
    if (this.busT >= 1) return;
    this.busT = Math.min(1.02, this.busT + dt / 32);
    const t = Math.min(1, this.busT);
    this.bus.position.copy(this.busPositionAt(t));
    this.bus.position.y = GAME.busAltitude + Math.sin(this.time * 0.8) * 1.4;
    this.bots.forEach((bot, i) => {
      if (!bot.player.alive || this.ejected.has(bot.player.id)) return;
      if (t >= this.botJumpAt[i]) {
        this.eject([bot.player]);
      } else {
        bot.player.pos.copy(this.bus.position);
      }
    });
    if (t >= 0.965) {
      this.ejectAllRemaining();
      this.bus.visible = false;
    }
  }

  setQuality(q: QualityPreset) {
    this.quality = q;
    this.fx.setQuality(q.effects);
  }

  /**
   * Distance-culls characters and caps how many are drawn at once (nearest
   * first). This is what keeps a 50-character island affordable on weak GPUs.
   */
  private updateCharacterVisibility() {
    const cam = this.engine.camera.position;
    const q = this.quality;
    this.visScratch.length = 0;
    for (const p of this.players) {
      if (p.isLocal) continue;
      if (p.alive) this.visScratch.push(p);
      else p.updateVisibility(cam, q, true);
    }
    if (this.visScratch.length > q.maxCharacters) {
      this.visScratch.sort((a, b) => a.pos.distanceToSquared(cam) - b.pos.distanceToSquared(cam));
      for (let i = q.maxCharacters; i < this.visScratch.length; i++) this.visScratch[i].updateVisibility(cam, q, true);
      this.visScratch.length = q.maxCharacters;
    }
    for (const p of this.visScratch) p.updateVisibility(cam, q);
  }

  private updatePlaying(dt: number, frozen = false) {
    const inp = this._input;
    const sens = 0.0021 * this.opts.sensitivity;
    if (this.local.alive && !this.spectating) {
      // Roblox-style look: mouse right turns right, mouse up looks up.
      this.local.yaw -= (this.mouseDX ?? 0) * sens;
      this.local.pitch = clamp(this.local.pitch + (this.mouseDY ?? 0) * sens, -1.32, 1.28);
    }

    if (this.local.alive && !frozen) {
      this.local.update(dt, inp, this.world);
      if (this.local.grounded && this.phase === 'drop' && this.local.pos.y < 200) this.phase = 'playing';
      if (this.local.grounded && this.phase === 'drop') this.phase = 'playing';
      this.handleActions(inp);
      this.handleFiring(inp);
      this.handleInteraction();
    } else {
      this.local.update(dt, EMPTY_INPUT, this.world);
      if (this.spectating) this.updateSpectator();
    }

    if (this.phase === 'playing' || this.phase === 'drop') {
      // Keep the drop ship running while the player is in the air.
      if (!this.survival && this.busT < 1) this.advanceBus(dt);
      if (this.isHostClient) {
        this.botEnv.time = this.time;
        for (const bot of this.bots) {
          if (!this.ejected.has(bot.player.id)) continue;
          bot.update(dt, this.botEnv);
        }
      }
      if (this.survival && !frozen) this.survival.update(dt);
    }

    this.updateCharacterVisibility();
    if (this.isHostClient) {
      this.aliveCount = this.players.filter((p) => p.alive).length;
      if (!this.ended && this.phase !== 'lobby') this.checkEnd();
    }
    if (this.local.pos.y < -4) {
      // Deep water / fell off the world — wash up on the nearest beach.
      const poi = POIS[this.rng.int(0, POIS.length - 1)];
      this.local.pos.copy(this.world.randomSpot(poi, this.rng));
      this.local.vel.set(0, 0, 0);
      this.local.heal(15);
    }
  }

  private updateSpectator() {
    if (!this.spectatorTarget || !this.spectatorTarget.alive) {
      this.spectatorTarget = this.players.find((p) => p.alive && p !== this.local) ?? null;
    }
    if (this._input.strafe !== 0 && this.time % 0.2 < 0.02) {
      const alive = this.players.filter((p) => p.alive);
      if (alive.length) {
        const idx = this.spectatorTarget ? alive.indexOf(this.spectatorTarget) : 0;
        this.spectatorTarget = alive[(idx + (this._input.strafe > 0 ? 1 : -1) + alive.length) % alive.length];
      }
    }
  }

  private handleActions(inp: MoveInput) {
    const p = this.local;
    // Movement helpers (edge actions come through `pressed` flags on the input object).
    if (inp.slidePressed) audio.jump();
    if (inp.jumpPressed) audio.jump();
    if (this.reloadPressed) {
      p.startReload();
      audio.click();
    }
    for (let i = 0; i < 5; i++) {
      if (this.slotPressed === i && !this.craftOpen) {
        const item = p.slots[i];
        if (item?.consumable) {
          if (p.startUse(i)) audio.pickup();
        } else if (item) {
          p.equip(i);
          audio.click();
        }
      }
    }
    if (this.dropPressed) {
      const item = p.dropActive();
      if (item) this.loot.dropAt(p.pos.clone(), item);
    }
    if (this.buildPressed === 'wall') this.buildPiece('wall');
    if (this.buildPressed === 'ramp') this.buildPiece('ramp');
    if (this.craftPressed && this.survival && this.craftOpen) this.survival.craft(this.craftPressed);
    this.craftPressed = 0;
    this.reloadPressed = false;
    this.slotPressed = -1;
    this.dropPressed = false;
    this.buildPressed = null;
  }

  reloadPressed = false;
  slotPressed = -1;
  dropPressed = false;
  buildPressed: 'wall' | 'ramp' | null = null;
  /** Survival crafting overlay: opened with V, recipes picked with 1–5. */
  craftOpen = false;
  craftPressed = 0;
  wheelStep = 0;
  mouseDX = 0;
  mouseDY = 0;

  /** Third-person camera distance multiplier (mouse wheel). */
  private camZoom = 1;

  private handleFiring(inp: MoveInput) {
    const p = this.local;
    if (!p.alive) return;
    p.aiming = inp.aim;
    const item = p.activeItem;
    if (!item?.weapon) return;
    if (item.weapon.auto) {
      if (inp.firing) fireWeapon(p, this.combat);
    } else if (this.firePressed) {
      fireWeapon(p, this.combat);
    }
    this.firePressed = false;
  }
  firePressed = false;

  private handleInteraction() {
    const near = this.loot.nearest(this.local.pos, GAME.interactRange);
    this.prompt = '';
    if (!near) return;
    if (near.kind === 'chest') {
      this.prompt = 'Open loot chest';
      if (this.interactPressed) {
        this.loot.openChest(near.chest);
        this.chestsOpened += 1;
        audio.chest();
        this.fx.pulse(near.chest.pos.clone().setY(near.chest.pos.y + 0.5), '#ffd166', 1);
      }
    } else {
      const it = near.item.item;
      this.prompt = `Pick up ${it.label}`;
      this.local.interactHint = it.label;
      if (this.interactPressed) {
        if (this.local.give(it)) {
          this.loot.take(near.item);
          audio.pickup();
          this.fx.pulse(near.item.mesh.position.clone(), RARITY_COLOR[it.rarity], 0.6);
          if (it.kind === 'weapon' && it.weapon) this.local.ammo[it.weapon.ammo] += it.weapon.mag * 2;
        }
      }
    }
    this.interactPressed = false;
  }
  interactPressed = false;
  prompt = '';

  private applyStormDamage(dt: number) {
    if (!this.storm.active || this.storm.finished) return;
    this.stormTick += dt;
    if (this.stormTick < 0.5) return;
    const tick = this.stormTick;
    this.stormTick = 0;
    const dps = this.storm.damage;
    if (dps <= 0) return;
    for (const p of this.players) {
      if (!p.alive) continue;
      if (this.storm.isOutside(p.pos.x, p.pos.z)) {
        p.applyDamage(dps * tick);
        if (p.isLocal) {
          audio.hurt();
          this.engine.shake(0.15);
          if (!p.alive) this.onLocalDeath('The storm', 'storm');
        }
        if (!p.alive && !p.isLocal) this.eliminate(p, null, 'storm');
      }
    }
  }

  private updateRemotesVisual(dt: number) {
    for (const [id, state] of this.pendingRemote) {
      const p = this.remotes.get(id);
      if (!p) continue;
      p.applyRemoteState(state, dt);
    }
    this.pendingRemote.clear();
  }

  private buildPiece(kind: 'wall' | 'ramp') {
    const p = this.local;
    if (!p.alive) return;
    if (p.materials < GAME.buildCost) {
      this.pushKillFeed('Not enough materials', '#ff6b3d');
      return;
    }
    const fwd = p.forward();
    const cx = p.pos.x + fwd.x * 3.4;
    const cz = p.pos.z + fwd.z * 3.4;
    const ground = this.world.groundAt(cx, cz, p.pos.y + 2.5);
    const y = Math.max(ground, p.pos.y - 0.3);
    const color = this.local.skin.trim;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(color) });
    const matTrim = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.local.skin.accent) });
    const colliders: import('./world').Collider[] = [];

    if (kind === 'wall') {
      const alongX = Math.abs(fwd.x) > Math.abs(fwd.z);
      const w = alongX ? 4.2 : 0.4;
      const d = alongX ? 0.4 : 4.2;
      const h = 3.6;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(w, h, d);
      mesh.position.set(cx, y + h / 2, cz);
      mesh.castShadow = true;
      this.scene.add(mesh);
      const trim = new THREE.Mesh(geo, matTrim);
      trim.scale.set(alongX ? w : 0.5, 0.14, alongX ? 0.5 : d);
      trim.position.set(cx, y + h - 0.2, cz);
      this.scene.add(trim);
      colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y, maxY: y + h, minZ: cz - d / 2, maxZ: cz + d / 2, solid: true });
      this.built.push({ mesh, extras: [trim], hp: 320, colliders });
      for (const c of colliders) this.world.grid.add(c);
    } else {
      // Three rising steps read as a ramp and are walkable.
      const alongX = Math.abs(fwd.x) > Math.abs(fwd.z);
      const dirX = Math.sign(fwd.x) || 1;
      const dirZ = Math.sign(fwd.z) || 1;
      for (let i = 0; i < 3; i++) {
        const h = 1.25 * (i + 1);
        const sx = alongX ? cx + dirX * i * 1.3 : cx;
        const sz = alongX ? cz : cz + dirZ * i * 1.3;
        const w = alongX ? 1.3 : 3.4;
        const d = alongX ? 3.4 : 1.3;
        const mesh = new THREE.Mesh(geo, i === 2 ? matTrim : mat);
        mesh.scale.set(w, h, d);
        mesh.position.set(sx, y + h / 2, sz);
        mesh.castShadow = true;
        this.scene.add(mesh);
        const step: import('./world').Collider[] = [
          { minX: sx - w / 2, maxX: sx + w / 2, minY: y, maxY: y + h, minZ: sz - d / 2, maxZ: sz + d / 2, solid: true },
        ];
        this.built.push({ mesh, extras: [], hp: 200, colliders: step });
        for (const c of step) this.world.grid.add(c);
      }
    }
    p.materials -= GAME.buildCost;
    audio.build();
    this.fx.pulse(new THREE.Vector3(cx, y + 0.2, cz), color, 0.8);
  }

  /** Husks chew through player-built pieces; a shelter is not permanent. */
  private damageBuiltAt(pos: THREE.Vector3, amount: number): boolean {
    for (let i = this.built.length - 1; i >= 0; i--) {
      const piece = this.built[i];
      const dx = piece.mesh.position.x - pos.x;
      const dz = piece.mesh.position.z - pos.z;
      if (dx * dx + dz * dz > 10) continue;
      if (Math.abs(piece.mesh.position.y - pos.y) > 3.4) continue;
      piece.hp -= amount;
      piece.mesh.rotation.z = (Math.random() - 0.5) * 0.04;
      if (piece.hp > 0) return true;
      for (const c of piece.colliders) this.world.grid.remove(c);
      this.scene.remove(piece.mesh);
      for (const e of piece.extras) this.scene.remove(e);
      this.built.splice(i, 1);
      this.fx.explosion(piece.mesh.position.clone(), '#ffd166', 1.2);
      audio.build();
      return true;
    }
    return false;
  }

  // ---- camera ------------------------------------------------------------
  private updateCamera(dt: number) {
    const cam = this.engine.camera;
    const target = this.spectating ? this.spectatorTarget : this.local;
    if (this.phase === 'lobby') {
      const c = this.platform.position;
      const r = 12;
      cam.position.set(c.x + Math.sin(this.camYaw) * r, c.y + 4.5, c.z + Math.cos(this.camYaw) * r);
      cam.lookAt(c.x, c.y + 1.2, c.z);
      this.engine.followSun(c.x, c.z);
      this.camPos.copy(cam.position);
      return;
    }
    if (this.phase === 'bus') {
      const b = this.bus.position;
      const behind = this.busDir.clone().multiplyScalar(-26);
      cam.position.set(b.x + behind.x, b.y + 9, b.z + behind.z);
      cam.lookAt(b.x + this.busDir.x * 30, b.y - 2, b.z + this.busDir.z * 30);
      this.engine.followSun(b.x, b.z);
      return;
    }
    if (!target) {
      cam.position.set(this.local.pos.x, this.local.pos.y + 12, this.local.pos.z + 14);
      cam.lookAt(this.local.pos);
      return;
    }

    // Mouse look is applied to the local player; spectators free-look.
    if (this.spectating) {
      this.camYaw -= (this.mouseDX ?? 0) * 0.0021 * this.opts.sensitivity;
      this.camPitch = clamp(this.camPitch + (this.mouseDY ?? 0) * 0.0021 * this.opts.sensitivity, -1.2, 1.2);
      this.mouseDX = 0;
      this.mouseDY = 0;
    } else {
      this.camYaw = this.local.yaw;
      this.camPitch = this.local.pitch;
    }

    const cp = Math.cos(this.camPitch);
    const view = new THREE.Vector3(Math.sin(this.camYaw) * cp, -Math.sin(this.camPitch), Math.cos(this.camYaw) * cp);
    const eye = new THREE.Vector3(target.pos.x, target.pos.y + GAME.eyeHeight + 0.15, target.pos.z);
    // Mouse wheel zooms the third-person camera (Roblox style).
    if (this.wheelStep !== 0) {
      this.camZoom = clamp(this.camZoom + this.wheelStep * 0.16, 0.5, 1.9);
      this.wheelStep = 0;
    }
    const aiming = !this.spectating && this.local.aiming;
    let boom = (aiming ? 3.1 : 5.4) * this.camZoom;
    if (target.gliding) boom = 7.2 * this.camZoom;

    // Indoors: looking down raises the boom above the player, which used to push
    // the camera through the roof. Probe the ceiling and shorten the boom so the
    // camera stays underneath it.
    const ceiling = this.world.raycast(eye, this.camUp, 6);
    const rise = Math.max(0, -view.y);
    if (ceiling < 6 && rise > 0.02) {
      const maxBoom = (ceiling - 0.45) / rise;
      if (boom > maxBoom) boom = Math.max(1.05, maxBoom);
    }

    const right = new THREE.Vector3(-Math.cos(this.camYaw), 0, Math.sin(this.camYaw));
    const desired = eye.clone().addScaledVector(view, -boom).addScaledVector(right, 0.62);

    // Keep the camera out of walls.
    const back = desired.clone().sub(eye);
    const dist = back.length();
    if (dist > 0.01) {
      const hit = this.world.raycast(eye, back.clone().normalize(), dist);
      if (hit < dist - 0.3) desired.copy(eye).addScaledVector(back.normalize(), Math.max(1.2, hit - 0.35));
    }
    const groundY = this.world.groundAt(desired.x, desired.z, desired.y + 1.2);
    if (desired.y < groundY + 0.55) desired.y = groundY + 0.55;
    // The ground probe can mistake a roof slab for a floor and lift the camera
    // onto it, so the ceiling clamp is applied last and wins.
    if (ceiling < 6) desired.y = Math.min(desired.y, eye.y + ceiling - 0.4);

    const lerpFactor = Math.min(1, dt * 16);
    this.camPos.lerp(desired, lerpFactor);
    cam.position.copy(this.camPos);
    const look = eye.clone().addScaledVector(view, 12);
    cam.lookAt(look);
    this.engine.followSun(target.pos.x, target.pos.z);
  }

  // ---- net ---------------------------------------------------------------
  private syncNet(dt: number) {
    const net = this.opts.net;
    if (!net?.online) return;
    net.tick(dt, this.local);
    if (net.isHost) {
      this.netBotTimer -= dt;
      if (this.netBotTimer <= 0) {
        this.netBotTimer = 0.125;
        net.sendBots(
          this.bots.map((b) => ({
            id: b.player.id,
            n: b.player.name,
            s: b.player.skin.id,
            x: Math.round(b.player.pos.x * 10) / 10,
            y: Math.round(b.player.pos.y * 10) / 10,
            z: Math.round(b.player.pos.z * 10) / 10,
            yaw: Math.round(b.player.yaw * 100) / 100,
            hp: Math.round(b.player.health),
            sh: Math.round(b.player.shield),
            alive: b.player.alive ? 1 : 0,
            gl: b.player.gliding ? 1 : 0,
          })),
        );
      }
      this.netMatchTimer -= dt;
      if (this.netMatchTimer <= 0) {
        this.netMatchTimer = 0.4;
        net.sendMatch({
          phase: this.phase,
          alive: this.aliveCount,
          stormR: this.storm.radius,
          stormX: this.storm.center.x,
          stormZ: this.storm.center.y,
          timer: this.storm.timeLeft,
        });
      }
    }
  }

  private applyBotSnapshot(bots: import('./net').BotSnapshot[]) {
    for (const b of bots) {
      let p = this.netBots.get(b.id);
      if (!p) {
        p = new Player(b.id, b.n, b.s, false, true);
        p.isRemote = true;
        p.spawn(new THREE.Vector3(b.x, b.y, b.z), false);
        this.netBots.set(b.id, p);
        this.players.push(p);
        this.scene.add(p.character.group);
        // Hide the locally simulated copy if we have one.
        const localCopy = this.bots.find((x) => x.player.id === b.id);
        if (localCopy) localCopy.player.character.group.visible = false;
      }
      if (!p.alive && b.alive === 1) p.character.group.rotation.z = 0;
      p.applyRemoteState({ x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: 0, hp: b.hp, sh: b.sh, gl: b.gl }, 0.14);
      p.alive = b.alive === 1;
      p.character.group.visible = p.alive;
    }
    if (!this.isHostClient) this.aliveCount = 1 + [...this.netBots.values()].filter((p) => p.alive).length + [...this.remotes.values()].filter((p) => p.alive).length;
  }

  // ---- hud ---------------------------------------------------------------
  hud(): HudState {
    if (this.hudCache) return this.hudCache;
    const p = this.local;
    const item = p.activeItem;
    const w = item?.weapon;
    const total = this.players.length;
    const phaseIdx = this.storm.phase;
    const slots: HudState['slots'] = p.slots.map((s, i) => ({
      index: i,
      label: s ? s.label : '',
      rarity: s ? RARITY_COLOR[s.rarity] : '#3a4257',
      icon: s ? (s.weapon ? s.weapon.icon : s.consumable?.icon ?? '?') : '',
      count: s?.consumable ? `x${s.ammo}` : '',
      kind: s?.weapon ? (s.weapon.kind === 'melee' && s.weapon.id === 'pickaxe' ? 'tool' : 'weapon') : 'consumable',
      empty: !s,
    }));
    const state: HudState = {
      phase: this.phase,
      mode: this.opts.mode.toUpperCase(),
      alive: this.survival ? this.survival.hudLeft : this.aliveCount,
      total,
      kills: p.kills,
      health: Math.max(0, Math.round(p.health)),
      shield: Math.max(0, Math.round(p.shield)),
      maxHealth: p.maxHealth,
      maxShield: p.maxShield,
      materials: p.materials,
      slots,
      activeSlot: p.active,
      weaponName: w?.name ?? 'Unarmed',
      weaponIcon: w?.icon ?? '—',
      weaponRarity: item ? RARITY_COLOR[item.rarity] : '#3a4257',
      ammo: w ? (w.ammo === 'none' ? '∞' : `${item!.ammo} / ${p.reserveFor(w.ammo)}`) : '',
      reloading: p.reloadLeft > 0,
      stormPhase: phaseIdx,
      stormPhaseCount: STORM_PHASES.length,
      stormTimer: this.storm.timeLeft,
      stormShrinking: this.storm.radius < 360 && this.storm.timeLeft > 0 && phaseIdx < STORM_PHASES.length,
      stormDamage: this.storm.damage,
      safeRadius: this.storm.radius,
      stormCenter: { x: this.storm.center.x, z: this.storm.center.y },
      playerPos: { x: p.pos.x, z: p.pos.z },
      playerYaw: p.yaw,
      islandRadius: GAME.islandRadius,
      gliding: p.gliding,
      altitude: Math.round(p.pos.y),
      prompt: this.prompt,
      usingProgress: p.using ? 1 - p.using.time / p.using.total : -1,
      busProgress: this.phase === 'bus' ? Math.min(1, this.busT) : 0,
      busHint: this.phase === 'bus' ? 'Press SPACE to drop' : '',
      spectating: this.spectating && this.phase !== 'ended',
      spectatorName: this.spectatorTarget?.name ?? '',
      buildMode: `${this.local.materials >= GAME.buildCost ? 'Q wall · F ramp' : 'break props for materials'}`,
      placement: p.alive ? 0 : p.placement,
      netLabel: this.netLabel,
      pop: this.opts.net?.pop ?? 1,
      latency: Math.round(this.opts.net?.latency ?? 0),
      pois: POIS.map((poi) => ({ name: poi.name, x: poi.x, z: poi.z, color: poi.color })),
      killFeed: this.killFeed.map((k) => ({ text: k.text, accent: k.accent, time: k.time })),
      hitMarker: this.hitMarker,
      lobbyTimer: this.lobbyTimeLeft,
      teamSize: this.teamSize,
      chestsOpened: this.chestsOpened,
      won: this.ended && this.local.alive,
      survival: this.survival
        ? {
            day: this.survival.day,
            total: this.survival.totalNights,
            phase: this.survival.phase === 'night' ? ('night' as const) : ('day' as const),
            left: this.survival.hudLeft,
            timer: this.survival.timer,
            clock: this.survival.clock,
            wood: this.survival.wood,
            stone: this.survival.stone,
            survived: this.survival.nightsSurvived,
            craftOpen: this.craftOpen,
            recipes: SURVIVAL_RECIPES.map((r, i) => ({
              key: i + 1,
              name: r.name,
              note: r.note,
              wood: r.wood,
              stone: r.stone,
              affordable: this.survival!.canCraft(i + 1),
            })),
          }
        : null,
    };
    this.hudCache = state;
    return state;
  }

  get stormTimeLeft() {
    return this.storm.timeLeft;
  }
}


