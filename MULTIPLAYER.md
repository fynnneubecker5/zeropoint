# Multiplayer, explained simply

The game is two pieces:

1. **The game** — a website (`zeropoint.freebuff.site`). It runs in the browser and
   needs nothing else.
2. **The relay** — a tiny program that lets players see each other. It has to be
   running somewhere all the time. A plain website can't be that program, which is
   why PLAY alone gives you bots.

That's the whole confusion: **you need to start the relay once, somewhere that
stays on.** Below are the two ways to do it.

---

## A. Test it right now, on one computer (2 minutes, nothing to sign up for)

Only works with two windows on the same computer — good for trying it out.

```bash
npm install      # once
npm run dev      # starts the game AND the relay on port 3000
```

Then:

1. Open <http://localhost:3000> in a normal window.
2. Open <http://localhost:3000> in a second window (or an incognito window).
3. In window 1: **CREATE PARTY** → you get a code like `FPZR`.
4. In window 2: **JOIN WITH CODE** → type `FPZR`.
5. Both windows now show two members. Press **PLAY** in window 1 — both windows
   drop into the same match and can shoot each other.

That is real multiplayer: two separate game clients talking through the relay.

---

## B. Play with a friend anywhere (about 10 minutes, free)

You need to put the relay on the internet once. **Render** is the easiest host for
this project — it reads the included `render.yaml` and configures itself.

1. Put this project on GitHub (a private repo is fine).
2. Go to <https://render.com> → sign up with GitHub (free).
3. Click **New → Blueprint**, pick this repository, click **Apply**.
   Render reads `render.yaml`, runs `node server/relay.mjs` and gives you a URL like
   `https://zeropoint-relay.onrender.com`.
4. Check it works: open `https://zeropoint-relay.onrender.com/health` — you should
   see `{"ok":true,...}`.
5. Open the game with the relay address attached:

   ```
   https://zeropoint.freebuff.site/?relay=wss://zeropoint-relay.onrender.com/ws
   ```

   The game remembers that address, so the plain URL works from then on.
6. Create a party, copy the code, and send your friend **both** the game link and
   the code. They open the link, press JOIN WITH CODE, and you're in the same match.

### Notes

- Free Render services fall asleep when nobody plays; the first connection after
  that takes ~30 seconds to wake up. The second connection is instant.
- The relay only allows the game's origin by default (`ALLOWED_ORIGINS` in
  `render.yaml`). If you host the game elsewhere, change that value.
- Any other Node host works the same way: build `npm ci --omit=dev`, run
  `node server/relay.mjs`, forward WebSocket upgrades for `/ws` (there's also a
  `Dockerfile`).
- Prefer to host your own? `docker build -t zeropoint-relay . && docker run -p 8080:8080 zeropoint-relay`,
  then use `?relay=wss://your-domain/ws` (needs HTTPS/WSS in front of it).

---

## Common questions

**"Why can't the website just do it?"** A website can only answer requests; it
can't keep 50 connections open and pass messages between them. The relay does that.

**"Do I need to run it every time?"** For friends far away, yes — one server can
serve every match forever. It costs nothing on the free tier and you never touch it
again after setup.

**"I typed the code and it said No relay reachable."** The game can't find a relay.
Either the relay isn't running, or the game URL doesn't have `?relay=wss://…` yet.

**"Does the relay see my gameplay?"** It relays positions and hit events in memory,
but it keeps no database and writes nothing to disk.
