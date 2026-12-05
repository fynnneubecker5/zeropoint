import './style.css';
import { Engine } from './engine';
import { Input } from './input';
import { LobbyScene } from './lobby';
import { Hud } from './hud';
import { Menu } from './menu';
import { Match, type MatchResult } from './match';
import { NetClient } from './net';
import { QUALITY_PRESETS, resolveQuality } from './quality';
import { audio } from './audio';
import { SKINS } from './config';
import {
  computeMatchXp,
  levelFromXp,
  loadProfile,
  saveProfile,
  type Profile,
} from './progression';
import type { MoveInput } from './types';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;

const profile: Profile = loadProfile();
// Anti-aliasing is fixed when the WebGL context is created, so the preset is
// resolved from the hardware once, before anything is uploaded to the GPU.
const engine = new Engine(canvas, resolveQuality(profile.quality));
const input = new Input(canvas);
const lobby = new LobbyScene(engine);
const hud = new Hud(uiRoot);
const net = new NetClient();

let match: Match | null = null;
let state: 'menu' | 'playing' = 'menu';
let paused = false;
let wasLocked = false;

const menu = new Menu(uiRoot, profile, {
  onPlay: (mode, online) => void startMatch(mode, online),
  onSkinChange: (id) => {
    const skin = SKINS.find((s) => s.id === id);
    if (skin) lobby.setSkin(skin);
  },
  onUiSound: () => {
    audio.init();
    audio.ui();
  },
  onLeaveMatch: () => leaveMatch(),
  onResume: () => {
    paused = false;
    menu.hidePause();
    input.lock();
  },
  onProfileChanged: () => {
    applySettings();
    lobby.setSkin(SKINS.find((s) => s.id === profile.skin) ?? SKINS[0]);
  },
  onPartyCreate: () => void createParty(),
  onPartyJoin: (code) => void enterParty(code),
  onPartyLeave: () => leaveParty(),
  onSurvival: () => void startMatch('survival', false),
});

lobby.setSkin(SKINS.find((s) => s.id === profile.skin) ?? SKINS[0]);
applySettings();
engine.setView('menu');
hud.setVisible(false);

// ---- party ----------------------------------------------------------------
// A party is just a relay room: the code is the room name, so everyone who
// types it shares a socket, a member list and one launch signal.
const PARTY_MAX = 4;
let partyCode: string | null = null;

function normalizePartyCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function newPartyCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

function syncPartyView(note?: string) {
  if (!partyCode) {
    menu.setParty(null);
    return;
  }
  const members = [...net.players.values()].map((p) => ({ id: p.id, name: p.name, leader: p.id === net.host }));
  if (members.length === 0 && net.you) members.push({ id: net.you, name: profile.name || 'Ranger', leader: true });
  menu.setParty({ code: partyCode, isLeader: net.isHost, members, max: PARTY_MAX, note });
}

/** The match rebinds these while it runs; restore them when back in the menu. */
function bindPartyNet() {
  net.onJoined = () => syncPartyView();
  net.onLeft = () => syncPartyView();
  net.onHost = () => syncPartyView();
  net.onPop = () => syncPartyView();
}

async function createParty() {
  await enterParty(newPartyCode(), 'Share the code — friends join from the same relay');
}

async function enterParty(code: string, note?: string) {
  const clean = normalizePartyCode(code);
  if (clean.length < 4) {
    menu.setPartyStatus(false, 'Codes are 4–6 characters');
    return;
  }
  menu.setPartyStatus(true);
  const ok = await net.connect(profile.name || 'Ranger', 'party', `party-${clean}`);
  if (!ok) {
    partyCode = null;
    menu.setParty(null);
    menu.setPartyStatus(false, 'No relay reachable — a party needs a server (see README)');
    return;
  }
  partyCode = clean;
  bindPartyNet();
  menu.setPartyStatus(false, net.players.size > PARTY_MAX ? `Party is full (${PARTY_MAX})` : null);
  syncPartyView(note);
}

function leaveParty() {
  partyCode = null;
  net.close();
  menu.setParty(null);
  menu.setPartyStatus(false, null);
}

async function rejoinParty() {
  if (!partyCode) return;
  const code = partyCode;
  const ok = await net.connect(profile.name || 'Ranger', 'party', `party-${code}`);
  if (ok) {
    bindPartyNet();
    syncPartyView();
  } else {
    partyCode = null;
    menu.setParty(null);
  }
}

net.onLaunch = (mode) => {
  if (state !== 'menu' || match) return;
  const picked = (['solo', 'duos', 'squads'] as const).find((m) => m === mode) ?? 'solo';
  menu.showMatchmaking();
  void startMatch(picked, true);
};

const inviteCode = normalizePartyCode(new URLSearchParams(location.search).get('party') ?? '');
if (inviteCode.length >= 4) void enterParty(inviteCode, 'Joined from an invite link');

function applySettings() {
  audio.setMusicVolume(profile.volumeMusic);
  audio.setSfxVolume(profile.volumeSfx);
  engine.setFov(profile.fov);
  const quality = resolveQuality(profile.quality);
  engine.applyQuality(quality);
  match?.setQuality(quality);
}

function delay(ms: number) {
  return new Promise<void>((r) => window.setTimeout(r, ms));
}

function nextFrame() {
  return new Promise<void>((r) => requestAnimationFrame(() => r()));
}

function showLoading(label: string) {
  const el = document.createElement('div');
  el.className = 'loading-overlay';
  el.id = 'loading';
  el.innerHTML = `<div class="loading-box"><h1>ZEROPOINT</h1><div class="loading-bar"><i></i></div><p>${label}</p></div>`;
  document.body.appendChild(el);
}

function hideLoading() {
  document.getElementById('loading')?.remove();
}

async function startMatch(mode: 'solo' | 'duos' | 'squads' | 'survival', online: boolean) {
  audio.init();
  audio.startMusic();
  applySettings();
  const survival = mode === 'survival';

  let connected = false;
  if (online) {
    if (partyCode && net.online) {
      // Already in the party room — reuse the socket so everyone lands together.
      connected = true;
      bindPartyNet();
      menu.setMatchmaking(`Party of ${Math.max(1, net.players.size)} · launching…`);
      await delay(400);
    } else {
      menu.setMatchmaking('Connecting to relay…');
      connected = await net.connect(profile.name || 'Ranger', `br-${mode}`, partyCode ? `party-${partyCode}` : '');
      if (!connected) {
        menu.setMatchmaking('Relay unavailable — falling back to bots');
        await delay(900);
      } else {
        menu.setMatchmaking(`Connected · ${Math.max(1, net.pop)} player(s) in room`);
        await delay(700);
      }
    }
  }
  if (survival) {
    // Survival is a solo, offline mode — no matchmaking screen.
    menu.clearMatchmaking();
    menu.setVisible(false);
    showLoading('Raising the horde…');
  } else {
    menu.setMatchmaking(
      connected
        ? 'Match found · real players + host bots'
        : online
          ? 'No relay on this host — offline match · 49 bots'
          : 'Match found · 49 bots',
      true,
    );
    await delay(750);
    // The party leader pulls everyone in; peers get this over the relay.
    if (partyCode && connected && net.isHost) net.sendLaunch(mode as 'solo' | 'duos' | 'squads');
    menu.clearMatchmaking();
    menu.setVisible(false);
    showLoading('Generating island…');
  }
  await nextFrame();
  await nextFrame();

  try {
    match = new Match(engine, {
      name: profile.name || 'Ranger',
      skinId: profile.skin,
      mode,
      net: connected ? net : null,
      sensitivity: profile.sensitivity,
      fov: profile.fov,
      seed: connected ? 20251205 : (Date.now() & 0xffffff) | 1,
    });
  } catch (err) {
    console.error(err);
    hideLoading();
    net.close();
    menu.showMain();
    return;
  }

  match.onEnd = (result) => finishMatch(result);
  match.setQuality(resolveQuality(profile.quality));
  match.start();
  hideLoading();
  state = 'playing';
  paused = false;
  hud.setVisible(true);
  engine.setView('game');
  input.lock();
}

function finishMatch(result: MatchResult) {
  const xp = computeMatchXp(result);
  const levelBefore = profile.level;
  profile.xp += xp.total;
  profile.matches += 1;
  if (result.won) profile.wins += 1;
  profile.kills += result.kills;
  profile.level = levelFromXp(profile.xp);
  saveProfile(profile);

  hud.setVisible(false);
  const ending = match;
  match = null;
  state = 'menu';
  input.unlock();
  ending?.dispose();
  net.close();
  if (partyCode) void rejoinParty();
  audio.duckMusic(false);
  engine.setView('menu');
  menu.showResult({
    result,
    xpLines: xp.lines,
    total: xp.total,
    level: profile.level,
    leveledUp: profile.level > levelBefore,
  });
  menu.setProfile(profile);
}

function leaveMatch() {
  if (match) {
    match.dispose();
    match = null;
  }
  net.close();
  hud.setVisible(false);
  input.unlock();
  audio.duckMusic(false);
  engine.setView('menu');
  state = 'menu';
  paused = false;
  if (partyCode) void rejoinParty();
  menu.showMain();
  menu.setProfile(profile);
}

function pollInput(m: Match) {
  // Mouse look when the pointer is captured, arrow keys otherwise (pointer lock
  // can be blocked inside preview iframes).
  const arrowYaw = (input.down('ArrowRight') ? 1 : 0) - (input.down('ArrowLeft') ? 1 : 0);
  const arrowPitch = (input.down('ArrowDown') ? 1 : 0) - (input.down('ArrowUp') ? 1 : 0);
  m.mouseDX = input.mouseDX + (input.locked ? 0 : arrowYaw * 13);
  m.mouseDY = input.mouseDY + (input.locked ? 0 : arrowPitch * 11);
  if (input.firePressed) m.firePressed = true;
  if (input.hit('KeyR')) m.reloadPressed = true;
  if (input.hit('KeyV') && m.survival) m.toggleCraft();
  for (let i = 0; i < 5; i++) {
    if (!input.hit(`Digit${i + 1}`)) continue;
    // While the crafting overlay is up the number keys pick recipes.
    if (m.craftOpen) m.craftPressed = i + 1;
    else m.slotPressed = i;
  }
  if (input.hit('KeyE')) m.interactPressed = true;
  if (input.hit('KeyG')) m.dropPressed = true;
  if (input.hit('KeyQ')) m.buildPressed = 'wall';
  if (input.hit('KeyF')) m.buildPressed = 'ramp';
  if (input.wheel !== 0) m.wheelStep = input.wheel;

  const move: MoveInput = {
    forward: (input.down('KeyW') ? 1 : 0) + (input.down('KeyS') ? -1 : 0),
    strafe: (input.down('KeyD') ? 1 : 0) + (input.down('KeyA') ? -1 : 0),
    sprint: input.down('ShiftLeft') || input.down('ShiftRight'),
    jump: input.down('Space'),
    jumpPressed: input.hit('Space'),
    slidePressed: input.hit('KeyC') || input.hit('ControlLeft'),
    firing: input.firing,
    aim: input.rightFiring,
  };
  m.setInput(move);
}

function frame() {
  requestAnimationFrame(frame);
  const { dt } = engine.tick();

  if (state === 'playing' && match) {
    if (input.consumeClick() && !paused) input.lock();
    pollInput(match);
    match.update(dt);
    hud.setPointerLock(input.locked);
    hud.update(match.hud());
    // Only pause when a captured pointer is released (Esc) — if the browser
    // refuses pointer lock entirely the game stays playable with arrow keys.
    if (wasLocked && !input.locked && !paused && match.phase !== 'ended') {
      paused = true;
      menu.showPause();
    }
    wasLocked = input.locked;
    if (input.locked && paused) {
      paused = false;
      menu.hidePause();
    }
  } else {
    lobby.update(dt);
    // Character showcase sits right of the play panel on wide screens and
    // drifts to the middle on narrow ones.
    const wide = window.innerWidth > 1100;
    const focusX = wide ? -1.5 : 0;
    engine.camera.position.set(focusX, 1.42, 4.35);
    engine.camera.lookAt(focusX, 1.02, 0);
    engine.camera.fov = wide ? 60 : 70;
    engine.camera.updateProjectionMatrix();
    if (input.consumeClick()) {
      /* menu clicks are handled by DOM */
    }
  }

  input.endFrame();
  engine.render();
}

if (location.hash === '#play') {
  // Deep link for a fast start (handy for testing).
  void startMatch('solo', false);
}

requestAnimationFrame(frame);

// Debug handle: inspect the live match from the console.
(window as unknown as Record<string, unknown>).__neon = {
  engine,
  input,
  profile,
  get match() {
    return match;
  },
  get state() {
    return state;
  },
  quality: QUALITY_PRESETS,
};

window.addEventListener('beforeunload', () => net.close());
