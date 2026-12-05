import { GAME } from './config';

export interface HudSlot {
  index: number;
  label: string;
  rarity: string;
  icon: string;
  count: string;
  kind: 'weapon' | 'consumable' | 'tool';
  empty: boolean;
}

export interface HudState {
  phase: 'lobby' | 'bus' | 'drop' | 'playing' | 'ended';
  mode: string;
  alive: number;
  total: number;
  kills: number;
  health: number;
  shield: number;
  maxHealth: number;
  maxShield: number;
  materials: number;
  slots: HudSlot[];
  activeSlot: number;
  weaponName: string;
  weaponIcon: string;
  weaponRarity: string;
  ammo: string;
  reloading: boolean;
  stormPhase: number;
  stormPhaseCount: number;
  stormTimer: number;
  stormShrinking: boolean;
  stormDamage: number;
  safeRadius: number;
  stormCenter: { x: number; z: number };
  playerPos: { x: number; z: number };
  playerYaw: number;
  islandRadius: number;
  gliding: boolean;
  altitude: number;
  prompt: string;
  usingProgress: number;
  busProgress: number;
  busHint: string;
  spectating: boolean;
  spectatorName: string;
  buildMode: string;
  placement: number;
  netLabel: string;
  pop: number;
  latency: number;
  pois: { name: string; x: number; z: number; color: string }[];
  killFeed: { text: string; accent: string; time: number }[];
  hitMarker: number;
  lobbyTimer: number;
  teamSize: number;
  chestsOpened: number;
  won: boolean;
  /** Present in Survival: the day/night clock replaces the storm clock. */
  survival: {
    day: number;
    total: number;
    phase: 'day' | 'night';
    left: number;
    timer: number;
    clock: string;
    wood: number;
    stone: number;
    survived: number;
    craftOpen: boolean;
    recipes: { key: number; name: string; note: string; wood: number; stone: number; affordable: boolean }[];
  } | null;
}

export class Hud {
  private root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private minimap: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private frame = 0;
  private lastFeed = '';
  private lastCraft = '';

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud hidden';
    this.root.innerHTML = `
      <div class="hud-crosshair" data-e="crosshair">
        <div class="hm" data-e="hitmarker">✕</div>
      </div>
      <div class="hud-top">
        <div class="hud-vitals">
          <div class="vital-row">
            <div class="vital-bar shield"><div class="vital-fill" data-e="shieldFill"></div><span class="vital-num" data-e="shieldNum">0</span></div>
          </div>
          <div class="vital-row">
            <div class="vital-bar health"><div class="vital-fill" data-e="healthFill"></div><span class="vital-num" data-e="healthNum">100</span></div>
          </div>
          <div class="vital-meta">
            <span class="mat" data-e="materials">◈ 0</span>
            <span class="res hidden" data-e="resources"></span>
            <span class="build-hint" data-e="buildHint"></span>
          </div>
        </div>
        <div class="hud-storm" data-e="stormBox">
          <div class="storm-title"><span data-e="stormPhase">STORM</span> <span class="dim" data-e="stormCount"></span></div>
          <div class="storm-timer" data-e="stormTimer">0:35</div>
          <div class="storm-sub" data-e="stormSub"></div>
        </div>
        <div class="hud-storm hud-survival hidden" data-e="survivalBox">
          <div class="storm-title"><span data-e="waveTitle">DAY 1 / 5</span></div>
          <div class="storm-timer" data-e="waveTimer">07:00</div>
          <div class="storm-sub" data-e="waveSub">GATHER · CRAFT</div>
        </div>
        <div class="hud-right">
          <div class="alive-count"><span data-e="alive">50</span><small data-e="aliveLabel">ALIVE</small></div>
          <div class="net-label" data-e="net"></div>
          <div class="mini-wrap"><canvas class="minimap" width="190" height="190"></canvas><div class="mini-north">N</div></div>
        </div>
      </div>
      <div class="hud-feed" data-e="feed"></div>
      <div class="hud-center-top">
        <div class="bus-hint hidden" data-e="busHint">PRESS <b>SPACE</b> TO DROP</div>
        <div class="spectate hidden" data-e="spectate">SPECTATING <b data-e="specName"></b> · <span class="dim">A / D to switch</span></div>
        <div class="altitude hidden" data-e="altitude"></div>
      </div>
      <div class="hud-bottom">
        <div class="weapon-card" data-e="weaponCard">
          <div class="weapon-icon" data-e="weaponIcon">⌁</div>
          <div class="weapon-text">
            <div class="weapon-name" data-e="weaponName">Unarmed</div>
            <div class="weapon-ammo" data-e="ammo"></div>
          </div>
        </div>
        <div class="hotbar" data-e="hotbar"></div>
      </div>
      <div class="hud-prompt hidden" data-e="prompt"><b>E</b> <span data-e="promptText"></span></div>
      <div class="hud-progress hidden" data-e="progress"><div class="progress-fill" data-e="progressFill"></div></div>
      <div class="hud-build hidden" data-e="buildMode"></div>
      <div class="hud-craft hidden" data-e="craftPanel">
        <div class="craft-head">CRAFTING <span class="dim" data-e="craftHint">1–5 to craft · V to close</span></div>
        <div class="craft-list" data-e="craftList"></div>
      </div>
      <div class="hud-lock hidden" data-e="lockHint">CLICK TO CAPTURE MOUSE · <span class="dim">arrow keys also aim</span></div>
    `;
    container.appendChild(this.root);
    this.root.querySelectorAll('[data-e]').forEach((n) => {
      const key = (n as HTMLElement).dataset.e!;
      this.el[key] = n as HTMLElement;
    });
    this.minimap = this.root.querySelector('.minimap') as HTMLCanvasElement;
    this.ctx = this.minimap.getContext('2d')!;
    this.el.busHint.classList.add('hidden');
  }

  setVisible(v: boolean) {
    this.root.classList.toggle('hidden', !v);
  }

  setPointerLock(locked: boolean) {
    this.locked = locked;
  }

  private locked = true;

  update(s: HudState) {
    const e = this.el;
    const hpPct = Math.max(0, Math.min(1, s.health / s.maxHealth));
    const shPct = Math.max(0, Math.min(1, s.shield / s.maxShield));
    e.healthFill.style.width = `${hpPct * 100}%`;
    e.shieldFill.style.width = `${shPct * 100}%`;
    e.healthNum.textContent = String(s.health);
    e.shieldNum.textContent = String(s.shield);
    e.materials.textContent = `◈ ${s.materials}`;
    e.buildHint.textContent = s.buildMode;
    const sv = s.survival;
    e.stormBox.classList.toggle('hidden', !!sv);
    e.survivalBox.classList.toggle('hidden', !sv);
    e.resources.classList.toggle('hidden', !sv);
    e.craftPanel.classList.toggle('hidden', !sv || !sv.craftOpen);
    if (sv) {
      const night = sv.phase === 'night';
      e.survivalBox.classList.toggle('night', night);
      e.waveTitle.textContent = `${night ? 'NIGHT' : 'DAY'} ${sv.day} / ${sv.total}`;
      e.waveTimer.textContent = sv.clock;
      const left = Math.max(0, Math.ceil(sv.timer));
      const mm = Math.floor(left / 60);
      const ss = String(left % 60).padStart(2, '0');
      e.waveSub.textContent = night
        ? `${sv.left} HUSK${sv.left === 1 ? '' : 'S'} · DAWN ${mm}:${ss}`
        : `DUSK ${mm}:${ss} · CRAFT (V)`;
      e.alive.textContent = String(night ? sv.left : sv.day);
      e.aliveLabel.textContent = night ? 'HUSKS' : 'DAY';
      e.resources.textContent = `WOOD ${sv.wood} · STONE ${sv.stone}`;
      if (sv.craftOpen) {
        const rows = sv.recipes
          .map(
            (r) =>
              `<div class="craft-row ${r.affordable ? '' : 'poor'}"><b>${r.key}</b><span class="craft-name">${r.name}</span><span class="craft-cost">${r.wood ? `${r.wood}W ` : ''}${r.stone ? `${r.stone}S` : ''}</span><span class="craft-note">${r.note}</span></div>`,
          )
          .join('');
        if (rows !== this.lastCraft) {
          this.lastCraft = rows;
          e.craftList.innerHTML = rows;
        }
      }
    } else {
      e.resources.textContent = '';
      e.alive.textContent = String(Math.max(1, s.alive));
      e.aliveLabel.textContent = 'ALIVE';
    }
    e.net.textContent = `${s.netLabel} · ${s.latency}ms`;
    e.stormPhase.textContent = s.stormPhase >= s.stormPhaseCount ? 'FINAL' : `STORM ${s.stormPhase + 1}`;
    e.stormCount.textContent = `/ ${s.stormPhaseCount}`;
    const t = Math.max(0, Math.ceil(s.stormTimer));
    e.stormTimer.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    e.stormSub.textContent = s.stormPhase >= s.stormPhaseCount ? 'Closing' : `Edge damage ${s.stormDamage}/s`;
    e.stormBox.classList.toggle('closing', s.stormShrinking);

    e.weaponIcon.textContent = s.weaponIcon;
    e.weaponName.textContent = s.weaponName;
    e.weaponName.style.color = s.weaponRarity;
    e.ammo.textContent = s.reloading ? 'RELOADING…' : s.ammo;
    e.weaponCard.style.borderColor = s.weaponRarity;

    // hotbar
    const hot = e.hotbar;
    if (hot.childElementCount !== s.slots.length) {
      hot.innerHTML = s.slots
        .map(
          (slot) =>
            `<div class="slot" data-slot="${slot.index}"><span class="slot-key">${slot.index + 1}</span><span class="slot-icon"></span><span class="slot-count"></span><span class="slot-label"></span></div>`,
        )
        .join('');
    }
    s.slots.forEach((slot, i) => {
      const node = hot.children[i] as HTMLElement;
      node.classList.toggle('active', i === s.activeSlot);
      node.classList.toggle('empty', slot.empty);
      (node.querySelector('.slot-icon') as HTMLElement).textContent = slot.icon;
      (node.querySelector('.slot-key') as HTMLElement).textContent = i === 4 ? '5' : String(i + 1);
      (node.querySelector('.slot-count') as HTMLElement).textContent = slot.count;
      (node.querySelector('.slot-label') as HTMLElement).textContent = slot.label;
      node.style.borderColor = slot.rarity;
      node.style.setProperty('--slot-glow', slot.rarity);
    });

    // kill feed
    const feedKey = s.killFeed.map((k) => k.text).join('|');
    if (feedKey !== this.lastFeed) {
      this.lastFeed = feedKey;
      e.feed.innerHTML = s.killFeed
        .map((k) => `<div class="feed-item" style="border-color:${k.accent};color:${k.accent}">${escapeHtml(k.text)}</div>`)
        .join('');
    }

    // prompts
    e.prompt.classList.toggle('hidden', !s.prompt);
    if (s.prompt) e.promptText.textContent = s.prompt;
    const using = s.usingProgress >= 0;
    e.progress.classList.toggle('hidden', !using);
    if (using) e.progressFill.style.width = `${Math.max(0, Math.min(1, s.usingProgress)) * 100}%`;
    e.buildMode.classList.toggle('hidden', s.phase === 'lobby');
    e.buildMode.textContent = s.buildMode;

    // lobby countdown / bus / spectate
    const showHint = s.phase === 'bus' || s.phase === 'lobby';
    e.busHint.classList.toggle('hidden', !showHint);
    if (s.phase === 'bus') {
      e.busHint.innerHTML = `PRESS <b>SPACE</b> TO DROP · <span class="dim">${Math.round(s.busProgress * 100)}% of flight</span>`;
    } else if (s.phase === 'lobby') {
      e.busHint.innerHTML = `DEPLOYING IN <b>${Math.ceil(s.lobbyTimer)}</b> · <span class="dim">${s.mode} · ${s.total} players</span>`;
    }
    const spec = s.spectating;
    e.spectate.classList.toggle('hidden', !spec);
    if (spec) e.specName.textContent = s.spectatorName.toUpperCase();
    const alt = s.phase === 'drop' || s.gliding;
    e.altitude.classList.toggle('hidden', !alt);
    if (alt) e.altitude.textContent = `${s.altitude}m ${s.gliding ? '· GLIDING' : ''}`;

    // crosshair hit marker
    e.hitmarker.style.opacity = String(Math.min(1, s.hitMarker));
    e.hitmarker.style.transform = `translate(-50%,-50%) scale(${1 + s.hitMarker * 0.3})`;

    e.lockHint.classList.toggle('hidden', this.locked || s.phase === 'lobby');

    this.frame++;
    if (this.frame % 4 === 0) this.drawMinimap(s);
  }

  private drawMinimap(s: HudState) {
    const ctx = this.ctx;
    const w = this.minimap.width;
    const h = this.minimap.height;
    const cx = w / 2;
    const cy = h / 2;
    const scale = (w / 2 - 10) / (s.islandRadius * 1.28);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, w / 2 - 3, 0, Math.PI * 2);
    ctx.clip();

    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, w / 2);
    bg.addColorStop(0, '#10243a');
    bg.addColorStop(1, '#08111f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // island
    ctx.beginPath();
    ctx.arc(cx, cy, s.islandRadius * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#1d4a34';
    ctx.fill();
    ctx.strokeStyle = '#3ddc84';
    ctx.lineWidth = 2;
    ctx.stroke();

    // POIs
    for (const poi of s.pois) {
      const x = cx + poi.x * scale;
      const y = cy + poi.z * scale;
      ctx.fillStyle = poi.color;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
      ctx.globalAlpha = 1;
    }

    // storm: shade outside, draw circle
    const sx = cx + s.stormCenter.x * scale;
    const sy = cy + s.stormCenter.z * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(sx, sy, s.safeRadius * scale, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(180,92,255,0.42)';
    ctx.fill('evenodd');
    ctx.restore();
    ctx.beginPath();
    ctx.arc(sx, sy, s.safeRadius * scale, 0, Math.PI * 2);
    ctx.strokeStyle = '#b45cff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // player arrow
    const px = cx + s.playerPos.x * scale;
    const py = cy + s.playerPos.z * scale;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-s.playerYaw + Math.PI);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}

export const HUD_CONSTANTS = { ...GAME };
