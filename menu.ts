import {
  GAME_MODES,
  SKINS,
  RARITIES,
  RARITY_COLOR,
  xpForLevel,
  type SkinDef,
} from './config';
import { detectQuality, type QualitySetting } from './quality';
import {
  PASS_TIERS,
  claimTier,
  claimableTiers,
  levelProgress,
  passTier,
  saveProfile,
  shopRotation,
  skinUnlocked,
  type Profile,
} from './progression';
import type { MatchResult } from './match';
import { SURVIVAL_NIGHTS } from './survival';

export type MenuScreen = 'main' | 'modes' | 'locker' | 'shop' | 'pass' | 'settings' | 'none';

export interface MenuCallbacks {
  onPlay: (mode: 'solo' | 'duos' | 'squads', online: boolean) => void;
  onSkinChange: (skinId: string) => void;
  onUiSound: () => void;
  onLeaveMatch: () => void;
  onResume: () => void;
  onProfileChanged: () => void;
  onPartyCreate: () => void;
  onPartyJoin: (code: string) => void;
  onPartyLeave: () => void;
  onSurvival: () => void;
}

/** Party shown in the play panel; `code` is the room code friends type in. */
export interface PartyView {
  code: string;
  isLeader: boolean;
  members: { id: string; name: string; leader: boolean }[];
  max: number;
  note?: string;
}

interface ResultView {
  result: MatchResult;
  xpLines: { label: string; value: number }[];
  total: number;
  level: number;
  leveledUp: boolean;
}

export class Menu {
  private root: HTMLElement;
  private profile: Profile;
  private cb: MenuCallbacks;
  private screen: MenuScreen = 'main';
  private mode: 'solo' | 'duos' | 'squads' = 'solo';
  private onlineWanted = false;
  private matchmakingText = '';
  private matchmakingFound = false;
  private resultView: ResultView | null = null;
  private status: string | null = null;
  private party: PartyView | null = null;
  private partyJoinOpen = false;
  private partyBusy = false;
  private partyError: string | null = null;
  private partyCopied = false;

  constructor(container: HTMLElement, profile: Profile, cb: MenuCallbacks) {
    this.profile = profile;
    this.cb = cb;
    this.root = document.createElement('div');
    this.root.className = 'menu';
    container.appendChild(this.root);
    this.render();
    this.installGlobalKeys();
  }

  private installGlobalKeys() {
    window.addEventListener('keydown', (e) => {
      if (this.screen === 'none') return;
      if (e.code === 'Escape') {
        if (this.screen !== 'main') {
          this.screen = 'main';
          this.render();
        }
      }
    });
  }

  setProfile(p: Profile) {
    this.profile = p;
    if (this.screen !== 'none') this.render();
  }

  setVisible(v: boolean) {
    this.root.classList.toggle('hidden', !v);
    if (!v) this.screen = 'none';
  }

  showMain() {
    this.screen = 'main';
    this.resultView = null;
    this.matchmakingFound = false;
    this.root.classList.remove('hidden');
    this.render();
  }

  showResult(v: ResultView) {
    this.resultView = v;
    this.screen = 'none';
    this.root.classList.remove('hidden');
    this.render();
  }

  showMatchmaking() {
    this.matchmakingFound = false;
    this.matchmakingText = 'Scanning island for players…';
    this.render();
  }

  setMatchmaking(text: string, found = false) {
    this.matchmakingText = text;
    this.matchmakingFound = found;
    const node = this.root.querySelector('.mm-status');
    if (node) node.textContent = text;
    const box = this.root.querySelector('.matchmaking');
    if (box) box.classList.toggle('found', found);
  }

  showPause() {
    const existing = document.querySelector('.pause-overlay');
    if (existing) return;
    const el = document.createElement('div');
    el.className = 'pause-overlay';
    el.innerHTML = `
      <div class="pause-card">
        <div class="eyebrow">PAUSED</div>
        <h2>Match in progress</h2>
        <p class="dim">Pointer unlocked. Click resume to lock it again.</p>
        <button class="btn primary" data-action="resume">RESUME</button>
        <button class="btn ghost" data-action="leave">LEAVE MATCH</button>
      </div>`;
    document.body.appendChild(el);
    el.querySelector('[data-action="resume"]')?.addEventListener('click', () => {
      this.cb.onResume();
      el.remove();
    });
    el.querySelector('[data-action="leave"]')?.addEventListener('click', () => {
      el.remove();
      this.cb.onLeaveMatch();
    });
  }

  hidePause() {
    document.querySelector('.pause-overlay')?.remove();
  }

  private render() {
    const lvl = levelProgress(this.profile);
    const tiers = passTier(this.profile);
    const claim = claimableTiers(this.profile).length;
    this.root.innerHTML = `
      <div class="menu-bg-grid"></div>
      <header class="menu-topbar">
        <div class="brand"><span class="brand-mark">◈</span> ZERO<span class="accent">POINT</span><span class="season">SEASON 1 · OVERCHARGE</span></div>
        <div class="topstats">
          <div class="stat-pill">
            <span class="pill-label">LEVEL</span>
            <span class="pill-value">${this.profile.level}</span>
            <div class="mini-xp"><i style="width:${(lvl.pct * 100).toFixed(1)}%"></i></div>
          </div>
          <div class="stat-pill v"><span class="pill-label">V-BUCKS</span><span class="pill-value">◈ ${this.profile.vBucks.toLocaleString()}</span></div>
          <div class="stat-pill name"><span class="pill-value">${escapeHtml(this.profile.name)}</span></div>
        </div>
      </header>
      <div class="menu-body">
        <nav class="menu-nav">
          ${['play', 'locker', 'shop', 'pass', 'settings'].map((k, i) => this.navButton(k, i)).join('')}
          <button class="nav-item" data-goto="modes"><span class="nav-ico">▤</span>GAME MODES<small>5 modes</small></button>
        </nav>
        <main class="menu-main">${this.renderScreen(lvl, tiers, claim)}</main>
        <aside class="menu-side">${this.renderSidePanel(tiers)}</aside>
      </div>
      <footer class="menu-footer">
        <span>WASD move · mouse look · wheel zoom · SHIFT sprint · C slide · SPACE jump/glide · E interact · Q wall · F ramp · R reload · 1–5 slots</span>
        <span class="dim">${this.profile.matches} matches · ${this.profile.wins} wins · ${this.profile.kills} eliminations</span>
      </footer>
      ${this.resultView ? this.renderResult(this.resultView) : ''}
      ${this.matchmakingText ? this.renderMatchmaking() : ''}
    `;
    this.bind();
  }

  private navButton(key: string, i: number): string {
    const map: Record<string, { icon: string; label: string; small: string }> = {
      play: { icon: '▶', label: 'PLAY', small: 'Battle Royale' },
      locker: { icon: '◈', label: 'LOCKER', small: `${this.profile.owned.length} owned` },
      shop: { icon: '⌾', label: 'SHOP', small: 'Daily rotation' },
      pass: { icon: '✦', label: 'BATTLE PASS', small: `Tier ${passTier(this.profile)}` },
      settings: { icon: '⚙', label: 'SETTINGS', small: 'Audio & input' },
    };
    const m = map[key]!;
    return `<button class="nav-item ${this.screen === key ? 'active' : ''}" data-goto="${key}" style="--i:${i}"><span class="nav-ico">${m.icon}</span>${m.label}<small>${m.small}</small></button>`;
  }

  private renderSidePanel(tiers: number): string {
    const next = PASS_TIERS.find((t) => t.tier === tiers + 1);
    return `
      <div class="side-card">
        <div class="eyebrow">BATTLE PASS</div>
        <div class="pass-tier-big">TIER ${tiers}</div>
        <div class="dim small">${next ? `Next: ${next.label}` : 'All tiers unlocked'}</div>
        <div class="mini-xp wide"><i style="width:${Math.min(100, ((this.profile.xp % 900) / 900) * 100).toFixed(1)}%"></i></div>
      </div>
      <div class="side-card">
        <div class="eyebrow">EQUIPPED</div>
        <div class="equipped-name" style="color:${RARITY_COLOR[this.currentSkin().rarity]}">${this.currentSkin().name}</div>
        <div class="dim small">${this.currentSkin().rarity.toUpperCase()} · ${this.currentSkin().tagline}</div>
      </div>
      <div class="side-card muted">
        <div class="eyebrow">TIP</div>
        <p class="small dim">Break crates with your harvest tool for materials, then build a wall with <b>Q</b> to block incoming fire.</p>
      </div>`;
  }

  private renderScreen(lvl: ReturnType<typeof levelProgress>, tiers: number, claimCount: number): string {
    switch (this.screen) {
      case 'locker':
        return this.renderLocker();
      case 'shop':
        return this.renderShop();
      case 'pass':
        return this.renderPass(tiers, claimCount);
      case 'settings':
        return this.renderSettings();
      case 'modes':
        return this.renderModes();
      default:
        return this.renderPlay(lvl);
    }
  }

  private renderPlay(lvl: ReturnType<typeof levelProgress>): string {
    return `
      <section class="panel center-panel">
        <div class="mode-hero">
          <div class="mode-eyebrow">MAIN MODE</div>
          <h1>BATTLE<span class="accent">ROYALE</span></h1>
          <p class="dim">50 players. One island. One winner.<br/>Drop from the bus, loot the city, outrun the storm.</p>
        </div>
        <div class="mode-select">
          ${(['solo', 'duos', 'squads'] as const)
            .map(
              (m) => `<button class="mode-chip ${this.mode === m ? 'active' : ''}" data-mode="${m}">
                <b>${m.toUpperCase()}</b><span class="dim">${m === 'solo' ? '1 player' : m === 'duos' ? '2 players' : '4 players'}</span>
              </button>`,
            )
            .join('')}
        </div>
        <div class="party-bar" data-party-root>${this.renderPartyBar()}</div>
        <div class="play-actions">
          <button class="btn massive primary" data-action="play-online"><span>PLAY</span><small>Online relay · real players + bots</small></button>
          <div class="play-side">
            <button class="btn ghost large" data-action="play-survival">SURVIVAL<small>5 nights · gather, craft, build</small></button>
            <button class="btn ghost large" data-action="play-solo">SOLO PRACTICE<small>49 bots · offline</small></button>
          </div>
        </div>
        <div class="xp-strip">
          <span>LEVEL ${this.profile.level}</span>
          <div class="bar"><i style="width:${(lvl.pct * 100).toFixed(1)}%"></i></div>
          <span class="dim">${Math.round(lvl.into)} / ${Math.round(lvl.need)} XP</span>
        </div>
      </section>`;
  }

  private renderModes(): string {
    return `
      <section class="panel wide-panel">
        <div class="panel-head"><h2>GAME MODES</h2><p class="dim">Battle Royale and Survival are live. The rest are architected, not built — each mode is a separate module behind the same match interface.</p></div>
        <div class="mode-grid">
          ${GAME_MODES.map(
            (m) => `
            <article class="mode-card ${m.status}" style="--accent:${m.accent}">
              <div class="mode-card-top">
                <h3>${m.name.toUpperCase()}</h3>
                <span class="status-tag">${m.status === 'playable' ? 'LIVE' : 'PLANNED'}</span>
              </div>
              <p class="dim small">${m.tagline}</p>
              <div class="mode-players">${m.players}</div>
              <ul class="mode-outline">${m.outline.map((o) => `<li>${o}</li>`).join('')}</ul>
              ${m.status === 'playable' ? `<button class="btn primary small" data-action="${m.id === 'survival' ? 'start-survival' : 'jump-play'}">PLAY NOW</button>` : `<button class="btn ghost small" disabled>IN DEVELOPMENT</button>`}
            </article>`,
          ).join('')}
        </div>
      </section>`;
  }

  private renderLocker(): string {
    return `
      <section class="panel wide-panel">
        <div class="panel-head"><h2>LOCKER</h2><p class="dim">Rarity is cosmetic only. Every outfit shares the same blocky hitbox.</p></div>
        <div class="skin-grid">
          ${SKINS.map((s) => {
            const unlocked = skinUnlocked(this.profile, s);
            const active = this.profile.skin === s.id;
            return `<button class="skin-card ${unlocked ? '' : 'locked'} ${active ? 'active' : ''}" data-skin="${s.id}" style="--rarity:${RARITY_COLOR[s.rarity]}">
              <div class="skin-swatch"><i style="background:${s.body}"></i><i style="background:${s.trim}"></i><i style="background:${s.accent}"></i><i style="background:${s.visor}"></i></div>
              <div class="skin-name">${s.name}</div>
              <div class="skin-rarity">${s.rarity.toUpperCase()}</div>
              ${active ? '<div class="skin-badge">EQUIPPED</div>' : ''}
              ${!unlocked ? `<div class="skin-lock">LVL ${s.level}</div>` : unlocked && !active ? '<div class="skin-badge soft">EQUIP</div>' : ''}
            </button>`;
          }).join('')}
        </div>
      </section>`;
  }

  private renderShop(): string {
    const rotation = shopRotation();
    return `
      <section class="panel wide-panel">
        <div class="panel-head"><h2>ITEM SHOP</h2><p class="dim">Daily rotation · ${this.profile.vBucks.toLocaleString()} V-Bucks available. Earn V-Bucks from the Battle Pass.</p></div>
        <div class="shop-grid">
          ${rotation
            .map((entry) => {
              const owned = this.profile.owned.includes(entry.skin.id);
              return `<article class="shop-card" style="--rarity:${RARITY_COLOR[entry.skin.rarity]}">
                <div class="shop-art"><i style="background:${entry.skin.body}"></i><i style="background:${entry.skin.trim}"></i><i style="background:${entry.skin.accent}"></i></div>
                <div class="shop-body">
                  <h3>${entry.skin.name}</h3>
                  <div class="skin-rarity">${entry.skin.rarity.toUpperCase()} OUTFIT</div>
                  <p class="dim small">${entry.skin.tagline}</p>
                  <button class="btn ${owned ? 'ghost' : 'primary'} small" data-buy="${entry.skin.id}" ${owned ? 'disabled' : ''}>
                    ${owned ? 'OWNED' : `BUY · ◈ ${entry.price.toLocaleString()}`}
                  </button>
                </div>
              </article>`;
            })
            .join('')}
        </div>
      </section>`;
  }

  private renderPass(tiers: number, claimCount: number): string {
    return `
      <section class="panel wide-panel">
        <div class="panel-head"><h2>BATTLE PASS</h2>
          <p class="dim">Tier ${tiers} of ${PASS_TIERS.length} · ${claimCount} reward${claimCount === 1 ? '' : 's'} ready to claim.</p>
        </div>
        <div class="pass-track">
          ${PASS_TIERS.map((t) => {
            const claimed = this.profile.claimedTiers.includes(t.tier);
            const ready = t.tier <= tiers && !claimed;
            return `<article class="pass-node ${claimed ? 'claimed' : ready ? 'ready' : ''}" style="--accent:${t.accent}">
              <div class="pass-tier">${t.tier}</div>
              <div class="pass-label">${t.label}</div>
              <div class="pass-req">${t.xpNeeded.toLocaleString()} XP</div>
              ${
                claimed
                  ? '<div class="pass-state">CLAIMED</div>'
                  : ready
                    ? `<button class="btn primary tiny" data-claim="${t.tier}">CLAIM</button>`
                    : `<div class="pass-state dim">LOCKED</div>`
              }
            </article>`;
          }).join('')}
        </div>
      </section>`;
  }

  private renderSettings(): string {
    const p = this.profile;
    return `
      <section class="panel wide-panel">
        <div class="panel-head"><h2>SETTINGS</h2><p class="dim">Saved to this browser.</p></div>
        <div class="settings-grid">
          <label class="setting"><span>Mouse sensitivity <b data-out="sens">${p.sensitivity.toFixed(2)}</b></span>
            <input type="range" min="0.2" max="2.5" step="0.05" value="${p.sensitivity}" data-setting="sensitivity" /></label>
          <label class="setting"><span>Field of view <b data-out="fov">${p.fov}</b></span>
            <input type="range" min="65" max="110" step="1" value="${p.fov}" data-setting="fov" /></label>
          <div class="setting"><span>Graphics quality <b>${p.quality === 'auto' ? `AUTO · ${detectQuality().toUpperCase()}` : p.quality.toUpperCase()}</b></span>
            <div class="seg">
              ${(['auto', 'low', 'medium', 'high'] as const)
                .map((q) => `<button class="seg-btn ${p.quality === q ? 'active' : ''}" data-quality="${q}">${q.toUpperCase()}</button>`)
                .join('')}
            </div>
            <p class="setting-note dim">LOW turns off shadows and anti-aliasing and draws the island closer — the preset for school laptops and Chromebooks. Anti-aliasing changes apply after a reload.</p>
          </div>
          <label class="setting"><span>Music volume <b data-out="music">${Math.round(p.volumeMusic * 100)}%</b></span>
            <input type="range" min="0" max="1" step="0.05" value="${p.volumeMusic}" data-setting="volumeMusic" /></label>
          <label class="setting"><span>Effects volume <b data-out="sfx">${Math.round(p.volumeSfx * 100)}%</b></span>
            <input type="range" min="0" max="1" step="0.05" value="${p.volumeSfx}" data-setting="volumeSfx" /></label>
          <label class="setting text"><span>Call sign</span>
            <input type="text" maxlength="14" value="${escapeHtml(p.name)}" data-setting="name" /></label>
        </div>
        <div class="settings-actions"><button class="btn ghost" data-action="reset">RESET PROGRESS</button></div>
        <div class="panel-head tight"><h3>CONTROLS</h3></div>
        <div class="controls-grid">
          ${[
            ['W A S D', 'Move'],
            ['Shift', 'Sprint'],
            ['C', 'Slide'],
            ['Space', 'Jump · hold in air to glide'],
            ['Mouse 1', 'Fire'],
            ['Mouse 2', 'Aim'],
            ['E', 'Pick up / open chest'],
            ['R', 'Reload'],
            ['Q / F', 'Build wall / ramp'],
            ['V', 'Survival crafting (1 – 5 to craft)'],
            ['1 – 5', 'Select slot'],
            ['G', 'Drop item'],
            ['Esc', 'Pause'],
          ]
            .map(([k, v]) => `<div class="control-row"><kbd>${k}</kbd><span>${v}</span></div>`)
            .join('')}
        </div>
      </section>`;
  }

  private renderResult(v: ResultView): string {
    const r = v.result;
    const surv = r.mode === 'survival';
    const nights = r.waves ?? 0;
    const eyebrow = surv ? (r.won ? 'SURVIVAL COMPLETE' : 'OVERRUN') : r.won ? 'VICTORY ROYALE' : 'MATCH COMPLETE';
    const big = surv ? `${nights} <span class="result-of">/ ${SURVIVAL_NIGHTS}</span>` : r.won ? '#1' : `#${r.placement}`;
    const sub = surv
      ? r.won
        ? `All ${SURVIVAL_NIGHTS} nights survived`
        : `Survived ${nights} night${nights === 1 ? '' : 's'} · the horde got you`
      : r.won
        ? 'Last one standing on the island'
        : `Eliminated · placement #${r.placement} of 50`;
    const stats = surv
      ? `<div><b>${nights}</b><span>Nights</span></div>
            <div><b>${r.kills}</b><span>Husks down</span></div>
            <div><b>${r.damage}</b><span>Damage</span></div>
            <div><b>${Math.floor(r.survival)}s</b><span>Survived</span></div>`
      : `<div><b>${r.kills}</b><span>Eliminations</span></div>
            <div><b>${r.damage}</b><span>Damage</span></div>
            <div><b>${Math.floor(r.survival)}s</b><span>Survived</span></div>
            <div><b>${r.chests}</b><span>Chests</span></div>`;
    return `
      <div class="result-overlay">
        <div class="result-card ${r.won ? 'won' : ''}">
          <div class="result-burst"></div>
          <div class="eyebrow">${eyebrow}</div>
          <h1>${big}</h1>
          <div class="result-sub">${sub}</div>
          <div class="result-stats">${stats}
          </div>
          <div class="xp-lines">
            ${v.xpLines.map((l) => `<div class="xp-line"><span>${l.label}</span><b>+${l.value} XP</b></div>`).join('')}
            <div class="xp-line total"><span>Total earned</span><b>+${v.total} XP</b></div>
          </div>
          ${v.leveledUp ? `<div class="level-up">LEVEL UP · ${v.level}</div>` : ''}
          <div class="result-actions">
            <button class="btn primary" data-action="back">BACK TO LOBBY</button>
            <button class="btn ghost" data-action="requeue">${surv ? 'RUN AGAIN' : 'PLAY AGAIN'}</button>
          </div>
        </div>
      </div>`;
  }

  private renderMatchmaking(): string {
    return `
      <div class="matchmaking ${this.matchmakingFound ? 'found' : ''}">
        <div class="mm-card">
          <div class="mm-spinner"></div>
          <div class="eyebrow">${this.mode.toUpperCase()} · ${this.onlineWanted ? 'ONLINE' : 'PRACTICE'}</div>
          <h2>${this.matchmakingFound ? 'MATCH FOUND' : 'MATCHMAKING'}</h2>
          <p class="mm-status dim">${this.matchmakingText}</p>
          <div class="mm-bar"><i></i></div>
          <button class="btn ghost small" data-action="cancel-mm">CANCEL</button>
        </div>
      </div>`;
  }

  // ---- party ---------------------------------------------------------------

  setParty(p: PartyView | null) {
    this.party = p;
    if (!p) {
      this.partyJoinOpen = false;
      this.partyBusy = false;
    }
    this.refreshParty();
  }

  setPartyStatus(busy: boolean, error: string | null = null) {
    this.partyBusy = busy;
    this.partyError = error;
    this.refreshParty();
  }

  private refreshParty() {
    const root = this.root.querySelector('[data-party-root]');
    if (!root) return;
    root.innerHTML = this.renderPartyBar();
    this.bindParty();
  }

  private renderPartyBar(): string {
    const error = this.partyError ? `<span class="party-error">${escapeHtml(this.partyError)}</span>` : '';
    if (!this.party) {
      if (this.partyJoinOpen) {
        return `<div class="party-inner">
          <span class="party-label">JOIN PARTY</span>
          <input class="party-input" data-party-code maxlength="8" placeholder="CODE" autocomplete="off" spellcheck="false" />
          <button class="btn primary tiny" data-party="go" ${this.partyBusy ? 'disabled' : ''}>${this.partyBusy ? 'CONNECTING…' : 'JOIN'}</button>
          <button class="btn ghost tiny" data-party="cancel">CANCEL</button>
          ${error}
        </div>`;
      }
      return `<div class="party-inner">
        <span class="party-label">PARTY</span>
        <span class="party-hint">Play with friends — share a code and drop together.</span>
        <button class="btn ghost tiny" data-party="create" ${this.partyBusy ? 'disabled' : ''}>${this.partyBusy ? 'CONNECTING…' : 'CREATE PARTY'}</button>
        <button class="btn ghost tiny" data-party="join">JOIN WITH CODE</button>
        ${error}
      </div>`;
    }
    const p = this.party;
    return `<div class="party-inner active">
      <span class="party-label">PARTY</span>
      <button class="party-code" data-party="copy" title="Copy code">${this.partyCopied ? 'COPIED' : escapeHtml(p.code)}</button>
      <span class="party-count">${p.members.length}/${p.max}</span>
      <div class="party-members">
        ${p.members.map((m) => `<span class="party-member ${m.leader ? 'leader' : ''}">${m.leader ? '★ ' : ''}${escapeHtml(m.name)}</span>`).join('')}
      </div>
      <button class="btn ghost tiny" data-party="leave">LEAVE</button>
      <span class="party-hint">${escapeHtml(p.note ?? (p.isLeader ? 'You lead — PLAY starts everyone.' : 'Waiting for the leader to start…'))}</span>
      ${error}
    </div>`;
  }

  private bindParty() {
    const codeInput = this.root.querySelector('[data-party-code]') as HTMLInputElement | null;
    const submit = () => {
      const code = (codeInput?.value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (code.length < 4) {
        this.partyError = 'Codes are 4–6 characters';
        this.refreshParty();
        return;
      }
      this.partyBusy = true;
      this.partyError = null;
      this.refreshParty();
      this.cb.onPartyJoin(code);
    };
    this.root.querySelector('[data-party="create"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.partyBusy = true;
      this.partyError = null;
      this.refreshParty();
      this.cb.onPartyCreate();
    });
    this.root.querySelector('[data-party="join"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.partyJoinOpen = true;
      this.partyError = null;
      this.refreshParty();
      (this.root.querySelector('[data-party-code]') as HTMLInputElement | null)?.focus();
    });
    this.root.querySelector('[data-party="cancel"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.partyJoinOpen = false;
      this.partyError = null;
      this.refreshParty();
    });
    this.root.querySelector('[data-party="go"]')?.addEventListener('click', submit);
    codeInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    this.root.querySelector('[data-party="leave"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.cb.onPartyLeave();
    });
    this.root.querySelector('[data-party="copy"]')?.addEventListener('click', () => {
      const code = this.party?.code ?? '';
      try {
        void navigator.clipboard?.writeText(code);
      } catch {
        /* clipboard may be blocked */
      }
      this.partyCopied = true;
      this.refreshParty();
      window.setTimeout(() => {
        this.partyCopied = false;
        this.refreshParty();
      }, 1400);
    });
  }

  private bind() {
    this.bindParty();
    this.root.querySelectorAll('[data-goto]').forEach((node) => {
      node.addEventListener('click', () => {
        this.cb.onUiSound();
        this.screen = (node as HTMLElement).dataset.goto as MenuScreen;
        this.render();
      });
    });
    this.root.querySelectorAll('[data-mode]').forEach((node) => {
      node.addEventListener('click', () => {
        this.mode = (node as HTMLElement).dataset.mode as 'solo' | 'duos' | 'squads';
        this.cb.onUiSound();
        this.render();
      });
    });
    this.root.querySelector('[data-action="play-online"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.onlineWanted = true;
      this.showMatchmaking();
      this.cb.onPlay(this.mode, true);
    });
    this.root.querySelector('[data-action="play-solo"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.onlineWanted = false;
      this.showMatchmaking();
      this.cb.onPlay(this.mode, false);
    });
    this.root.querySelector('[data-action="play-survival"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.cb.onSurvival();
    });
    this.root.querySelector('[data-action="start-survival"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.cb.onSurvival();
    });
    this.root.querySelector('[data-action="jump-play"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.screen = 'main';
      this.render();
    });
    this.root.querySelectorAll('[data-skin]').forEach((node) => {
      node.addEventListener('click', () => {
        const id = (node as HTMLElement).dataset.skin!;
        const skin = SKINS.find((s) => s.id === id);
        if (!skin) return;
        if (!skinUnlocked(this.profile, skin)) {
          this.status = `${skin.name} unlocks at level ${skin.level}`;
          this.render();
          return;
        }
        this.profile.skin = id;
        saveProfile(this.profile);
        this.cb.onSkinChange(id);
        this.cb.onUiSound();
        this.render();
      });
    });
    this.root.querySelectorAll('[data-buy]').forEach((node) => {
      node.addEventListener('click', () => {
        const id = (node as HTMLElement).dataset.buy!;
        const entry = shopRotation().find((e) => e.skin.id === id);
        if (!entry) return;
        if (this.profile.owned.includes(id)) return;
        if (this.profile.vBucks < entry.price) {
          this.status = 'Not enough V-Bucks — earn more from the Battle Pass.';
          this.render();
          return;
        }
        this.profile.vBucks -= entry.price;
        this.profile.owned.push(id);
        saveProfile(this.profile);
        this.cb.onProfileChanged();
        this.cb.onUiSound();
        this.render();
      });
    });
    this.root.querySelectorAll('[data-claim]').forEach((node) => {
      node.addEventListener('click', () => {
        const tier = Number((node as HTMLElement).dataset.claim);
        if (claimTier(this.profile, tier)) {
          this.cb.onUiSound();
          this.cb.onProfileChanged();
          this.render();
        }
      });
    });
    this.root.querySelectorAll('[data-setting]').forEach((input) => {
      const key = (input as HTMLInputElement).dataset.setting as string;
      input.addEventListener('input', () => {
        const el = input as HTMLInputElement;
        if (key === 'name') {
          this.profile.name = el.value.slice(0, 14) || 'Ranger';
        } else {
          const v = Number(el.value);
          (this.profile as unknown as Record<string, number>)[key] = v;
          const out = this.root.querySelector(`[data-out="${key === 'volumeMusic' ? 'music' : key === 'volumeSfx' ? 'sfx' : key}"]`);
          if (out) out.textContent = key.startsWith('volume') ? `${Math.round(v * 100)}%` : key === 'fov' ? String(v) : v.toFixed(2);
        }
        saveProfile(this.profile);
        this.cb.onProfileChanged();
      });
    });
    this.root.querySelectorAll('[data-quality]').forEach((node) => {
      node.addEventListener('click', () => {
        this.profile.quality = (node as HTMLElement).dataset.quality as QualitySetting;
        saveProfile(this.profile);
        this.cb.onUiSound();
        this.cb.onProfileChanged();
        this.render();
      });
    });
    this.root.querySelector('[data-action="reset"]')?.addEventListener('click', () => {
      localStorage.removeItem('neoncity.profile.v1');
      location.reload();
    });
    this.root.querySelector('[data-action="back"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      this.cb.onLeaveMatch();
    });
    this.root.querySelector('[data-action="requeue"]')?.addEventListener('click', () => {
      this.cb.onUiSound();
      const survival = this.resultView?.result.mode === 'survival';
      this.resultView = null;
      this.screen = 'main';
      this.render();
      if (survival) this.cb.onSurvival();
    });
    this.root.querySelector('[data-action="cancel-mm"]')?.addEventListener('click', () => {
      this.matchmakingText = '';
      this.cb.onLeaveMatch();
    });
  }

  private currentSkin(): SkinDef {
    return SKINS.find((s) => s.id === this.profile.skin) ?? SKINS[0];
  }

  get selectedMode() {
    return this.mode;
  }

  get wantsOnline() {
    return this.onlineWanted;
  }

  get isShowingResults() {
    return !!this.resultView;
  }

  get activeScreen() {
    return this.screen;
  }

  clearMatchmaking() {
    this.matchmakingText = '';
    this.matchmakingFound = false;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}

export { xpForLevel, RARITIES };
