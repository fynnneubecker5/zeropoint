# ZEROPOINT

A 3D multiplayer battle royale built with Three.js, TypeScript and Vite — blocky
Fortnite/Minecraft-style characters on a colourful neon island. (The central map
district is still called **Neon City**.)

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # typecheck + production bundle
```

The dev server also hosts the WebSocket relay used for online play (`/ws`), so a
single `npm run dev` is enough for both the game and multiplayer.

## Controls

| Input | Action |
| --- | --- |
| `W A S D` | Move (camera-relative, Roblox style) |
| Mouse | Look — right turns right, up looks up |
| Mouse wheel | Zoom the third-person camera |
| `Shift` | Sprint |
| `C` / `Ctrl` | Slide |
| `Space` | Jump · hold in the air to deploy the glider · jump again near a ledge to mantle |
| Left mouse | Fire |
| Right mouse | Aim (tighter spread, closer camera) |
| `E` | Pick up loot / open a chest |
| `R` | Reload |
| `Q` / `F` | Build a wall / a ramp (10 materials each) |
| `1`–`5` | Select slot (slot 5 is the harvest tool) |
| `G` | Drop the active slot |
| `Esc` | Pause (releases the mouse) |
| Arrow keys | Aim, when pointer lock is unavailable (e.g. inside a preview iframe) |

## What is actually implemented

**Battle Royale (playable, solo / duos / squads)**

- 50-player lobby, 49 AI opponents, team assignment for duos/squads.
- Pre-game lobby on a floating platform above Neon City, then a flying Battle Bus.
  Press `Space` to jump; the bus keeps flying and dropping bots behind you.
- Free-fall, auto-deploying glider, landing.
- Loot chests and floor loot with six rarities, weapons, consumables and gadgets.
- Shooting: hitscan with headshots and falloff, projectiles with splash damage,
  melee, hit markers, tracers, muzzle flashes, explosions.
- Storm with 7 phases, shrinking safe zone, edge damage, minimap ring.
- Destruction (crates/barrels give materials), simple wall/ramp building.
- Sprinting, sliding, mantling, gliding.
- Kill feed, player counter, damage, eliminations, placement, spectator camera.
- Victory/defeat screen with an XP breakdown, level progression, V-Bucks,
  Battle Pass tiers, item shop, locker, settings — all saved to `localStorage`.

**Survival (playable, solo)** — gather, craft, build, survive five nights.

- No lobby, no bus, no storm: you wake up in Neon City with the Neon Harvest Tool
  and 40 materials. No gun — the first night is a wooden sword you made yourself.
- A day/night cycle runs on a 62 s day and a 46 s night, five days in total, with
  the sun, fog and sky darkening into dusk.
- Days are for gathering: chop trees with the pickaxe (**+7 wood** each) and break
  rocks (**+9 stone**). Roughly 30 nodes spawn around the island near your start.
- Press **V** for the crafting bench (keys **1–5** while it is open): Wooden Sword
  (3 wood), Stone Sword (1 wood + 3 stone), Torch (1+1), Campfire (3+2), and a
  Wall Kit (2 wood → +40 build materials).
- Torches keep husks from spawning within 20 m. A campfire heals you 2.5 HP/s in
  range and singes anything standing in it, so a lit camp is a real shelter.
- At night 5 → 15 husks arrive over the night (62 → 110 HP, up to 7 alive at
  once), clawing for 4.6 → 7 damage. They still **chew through walls you build**
  (320 HP per wall at 58 HP/s each), so a shelter buys time rather than safety.
- At dawn the survivors burn. You heal to full, get +30 materials, 90 light ammo
  if you carry a light weapon, and a tier-2 supply crate lands in front of you.
- Survive all five nights to win. The result screen reports nights survived,
  husks down, damage and the XP breakdown, and **RUN AGAIN** starts a fresh run.
- XP: 55 per husk, damage, survival time, 140 per night survived, +320 for all five.

**Online play**

Two browsers point at the same dev server and both press **PLAY**: the relay in
`server/multiplayer.ts` assigns a room and a host. Movement is client-authoritative
at 15 Hz, damage is resolved by the shooter and relayed, and the host simulates the
bots and broadcasts their state plus the storm/match snapshot. Verified: join, host
assignment, state relay, positional sync and relayed damage.

Limits worth knowing:

- This is a relay, not a dedicated game server. It runs inside the Vite dev server,
  so it works with `npm run dev` — a static build (`dist/`) has no relay and online
  play falls back to bots.
- The host client owns the bots and the win condition. If the host leaves, the
  remaining client is promoted but the match does not migrate state.
- There is no matchmaking service, lobby browser, or anti-cheat; anyone who can
  reach `/ws` can join the room.

**Not implemented (deliberately, to keep Battle Royale solid)**

- Team Deathmatch, Free Roam and Racing. `src/config.ts` exports `GAME_MODES`
  with each mode's design outline, and the match is a small state machine
  (`lobby → bus → drop → playing → ended`) so a mode is a new module that drives
  `Match`, not a rewrite — that is how `src/survival.ts` was added.
- Survival has no hunger/thirst bar, no temperature, no tool durability, no ore
  tiers and no villagers or animal mobs. Only trees and rocks are harvestable;
  the rest of the island's props still break into build scrap.
- Vehicles, driveables, revives/downed state, squad voice, emotes, quests,
  paid cosmetics, cross-device saves.
- The Neon Ranger reference image was not attached to the chat, so the outfit is
  an original procedural interpretation of the brief (blocky head/hands/feet,
  human proportions, legendary neon armour). Send the image and it can be matched
  exactly.

## Running a real multiplayer server

> New to this? **[MULTIPLAYER.md](MULTIPLAYER.md)** walks through it in plain language,
> including the two-window test and a one-click Render blueprint (`render.yaml`).

`npm run dev` already serves the relay on `ws://localhost:3000/ws`. For a server
that outlives your dev process:

```bash
node server/relay.mjs                                               # :8787
PORT=8080 ALLOWED_ORIGINS=https://zeropoint.freebuff.site node server/relay.mjs
curl localhost:8787/health
```

Ship `server/relay.mjs`, `server/relay-core.mjs`, `package.json` and
the `ws` dependency to any host with a persistent Node process (Fly.io, Render,
Railway, a VPS), put TLS in front of it, and make sure the proxy forwards
WebSocket upgrades for `/ws` so clients can use `wss://`.

Then point the game at it — at build time:

```bash
VITE_RELAY_URL=wss://relay.example.com/ws npm run build
```

or at run time, by adding this to `index.html` **before** the module script:

```html
<script>window.__ZEROPOINT_RELAY__ = 'wss://relay.example.com/ws';</script>
```

With neither set the client uses `<same origin>/ws`, which is what the dev server
serves. The published static build has no relay of its own, so it needs one of
the two above.

### What the server enforces

| Rule | Limit |
| --- | --- |
| Players per room (`?room=`) | 50 |
| Largest accepted movement step | 9 m between updates |
| Hit range (shooter ↔ target) | 140 m |
| Damage per hit | capped at 90 |
| Hits per second | 14 (token bucket) |
| Kill accepted only when | the target's tracked HP is ≤ 1 |
| Chat length | 160 chars |
| Join timeout / dead clients dropped | 5 s / 30 s of silence (clients ping every 2 s) |

### Parties

Friends play together with a code:

1. **CREATE PARTY** on the play panel gives you a 4-character code and makes you the leader.
2. Friends press **JOIN WITH CODE**, type it, and appear in your member list (up to 4).
3. The leader presses **PLAY**: the relay broadcasts `launch`, and every member starts the same
   match — same seed, same bus route, one team, no friendly fire between you.
4. `?party=CODE` joins automatically, so `https://…/?party=CODE` works as an invite link.

A party is just a relay room (`party-<CODE>`), so everyone must be pointed at the same relay.
Only the room host may launch — the relay drops `launch` from anyone else. The party connection
is kept while you play and re-established when you return to the menu.

### What is still client-authoritative

Movement, and therefore line-of-sight for hits: the server checks range, damage,
rate and health, but it does not simulate the world. Finishing the job means
running the same `Player` / `Bot` / `combat` code in a server tick (inputs up,
snapshots down) and adding prediction/reconciliation on the client; the wire
protocol does not have to change.

## Architecture

```
src/
  main.ts        bootstrap, render loop, input polling, menu ↔ match switching
  engine.ts      renderer, cameras, lights, sky, frame clock
  world.ts       island terrain, 8 named locations, props, colliders, loot spots
  player.ts      player state, movement physics, inventory, character animation
  character.ts   blocky character rig (merged geometry) + weapon/glider models
  combat.ts      hitscan, projectiles, damage, destruction hooks
  loot.ts        loot table, ground items, chests, pickup queries
  bots.ts        AI opponents (loot, rotate, engage, heal)
  storm.ts       shrinking circle + visuals
  match.ts       match state machine, bus, camera, scoring, net sync
  net.ts         WebSocket client + protocol types
  hud.ts         in-match HUD and minimap
  menu.ts        lobby UI: play, modes, locker, shop, battle pass, settings, results
  progression.ts XP, levels, battle pass, shop rotation, profile persistence
  config.ts      all tunables: weapons, rarities, skins, POIs, storm phases, modes
server/
  multiplayer.ts WebSocket relay plugin for the dev server
```

Everything that a designer would tune is in `src/config.ts`. Adding a weapon is a
new entry in `WEAPONS`; adding a location is a new entry in `POIS` plus a builder
in `world.ts`; adding a skin is a new entry in `SKINS`.

## Notes on the preview

The cloud preview browser runs the game through a remote GPU path and currently
delivers ~6 frames per second, so the simulation (which clamps `dt` to 50 ms) runs
in slow motion there. Rendering itself measured at ~5.6 ms per frame; on local
hardware it runs at normal speed.
