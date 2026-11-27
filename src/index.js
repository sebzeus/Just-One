// Serveur Cloudflare : sert le site (dossier public/) et gère les salles multijoueur.
//  - POST /api/rooms              → crée une salle et renvoie son code (4 lettres)
//  - GET  /api/rooms/ABCD         → la salle existe-t-elle ?
//  - GET  /api/rooms/ABCD/ws      → connexion temps réel (WebSocket) d'un joueur
// Chaque salle est un « Durable Object » : un petit serveur dédié, qui garde la partie en mémoire.

import { DurableObject } from 'cloudflare:workers';
import { newGame, addPlayer, setAway, removePlayer, act, viewFor, mergeHistories } from '../public/kifkif/engine.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE = /^[A-Z]{4}$/;
const PLAYER_ID = /^[A-Za-z0-9-]{8,64}$/;
const ROOM_LIFETIME = 6 * 60 * 60 * 1000;   // une salle inactive depuis 6 h est effacée

function randomCode() {
  const b = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(b, x => LETTERS[x % LETTERS.length]).join('');
}

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/rooms' && request.method === 'POST') {
      for (let i = 0; i < 12; i++) {
        const code = randomCode();
        const room = env.ROOMS.get(env.ROOMS.idFromName(code));
        const r = await room.fetch(`https://room/create?code=${code}`, { method: 'POST' });
        if (r.ok) return json({ code });
      }
      return json({ error: 'Impossible de créer une salle, réessaie.' }, 503);
    }

    const m = path.match(/^\/api\/rooms\/([A-Za-z]{4})(\/ws)?$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!CODE.test(code)) return json({ error: 'Code invalide' }, 400);
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      const target = new URL(request.url);
      target.pathname = m[2] ? '/ws' : '/info';
      return room.fetch(new Request(target, request));
    }

    if (path.startsWith('/api/')) return json({ error: 'Introuvable' }, 404);
    return env.ASSETS.fetch(request);
  },
};

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.game = undefined;   // chargé depuis le stockage au premier besoin
    this.meta = undefined;
    this.seen = undefined;   // { idJoueur: [mots déjà vus sur son téléphone] }
  }

  async load() {
    if (this.game === undefined) {
      this.game = (await this.ctx.storage.get('game')) ?? null;
      this.meta = (await this.ctx.storage.get('meta')) ?? null;
      this.seen = {};
      for (const [key, words] of await this.ctx.storage.list({ prefix: 'seen:' })) this.seen[key.slice(5)] = words;
    }
    return this.game;
  }

  async save() {
    this.meta.lastActivity = Date.now();
    await this.ctx.storage.put({ game: this.game, meta: this.meta });
  }

  async fetch(request) {
    const url = new URL(request.url);
    await this.load();

    if (url.pathname === '/create') {
      if (this.game && Date.now() - (this.meta?.lastActivity ?? 0) < ROOM_LIFETIME) {
        return json({ error: 'Code déjà utilisé' }, 409);
      }
      await this.ctx.storage.deleteAll();
      this.game = newGame();
      this.seen = {};
      this.meta = { code: url.searchParams.get('code'), createdAt: Date.now(), lastActivity: Date.now() };
      await this.save();
      await this.ctx.storage.setAlarm(Date.now() + ROOM_LIFETIME);
      return json({ ok: true });
    }

    if (!this.game) return json({ error: 'Salle introuvable' }, 404);

    if (url.pathname === '/info') {
      return json({ ok: true, phase: this.game.phase, players: this.game.players.length });
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'WebSocket attendu' }, 426);
      const pid = url.searchParams.get('pid') || '';
      const name = url.searchParams.get('name') || '';
      if (!PLAYER_ID.test(pid)) return json({ error: 'Joueur invalide' }, 400);
      const player = addPlayer(this.game, pid, name);
      if (!player) return json({ error: 'La salle est pleine' }, 403);
      await this.save();

      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, [pid]);
      server.serializeAttachment({ pid });
      this.broadcast();
      return new Response(null, { status: 101, webSocket: client });
    }

    return json({ error: 'Introuvable' }, 404);
  }

  async webSocketMessage(ws, message) {
    if (message === 'ping') { ws.send('pong'); return; }
    if (typeof message !== 'string' || message.length > 50000) return;
    let msg;
    try { msg = JSON.parse(message); } catch { return; }
    await this.load();
    if (!this.game) return;
    const { pid } = ws.deserializeAttachment() || {};

    // Mots déjà vus sur le téléphone de ce joueur (envoyés à chaque connexion)
    if (msg.t === 'seen') {
      if (!Array.isArray(msg.words)) return;
      const words = msg.words.filter(w => typeof w === 'string' && w.length <= 40).slice(-1500);
      this.seen[pid] = words;
      await this.ctx.storage.put('seen:' + pid, words);
      return;
    }

    // Au lancement : on évite les mots déjà vus par n'importe quel joueur présent
    if (msg.t === 'start') {
      const here = this.game.players.filter(p => !p.away).map(p => this.seen[p.id] || []);
      msg.exclude = mergeHistories([Array.isArray(msg.exclude) ? msg.exclude : [], ...here]);
    }

    if (msg.t === 'leave') {
      removePlayer(this.game, pid);
      await this.save();
      try { ws.close(1000, 'parti'); } catch { /* déjà fermé */ }
      this.broadcast();
      return;
    }

    const error = act(this.game, pid, msg);
    if (error) { ws.send(JSON.stringify({ type: 'error', message: error })); return; }
    await this.save();
    this.broadcast();
  }

  async webSocketClose(ws) { await this.disconnected(ws); }
  async webSocketError(ws) { await this.disconnected(ws); }

  async disconnected(ws) {
    await this.load();
    if (!this.game) return;
    const { pid } = ws.deserializeAttachment() || {};
    // Encore connecté depuis un autre onglet ? Alors il n'est pas absent.
    const stillHere = this.ctx.getWebSockets(pid).some(s => s !== ws && s.readyState === WebSocket.OPEN);
    if (!stillHere && this.game.players.some(p => p.id === pid)) {
      setAway(this.game, pid, true);
      await this.save();
      this.broadcast();
    }
  }

  broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() || {};
      if (!this.game.players.some(p => p.id === pid)) continue;
      try { ws.send(JSON.stringify({ type: 'state', you: pid, game: viewFor(this.game, pid) })); } catch { /* fermé */ }
    }
  }

  async alarm() {
    await this.load();
    const idle = Date.now() - (this.meta?.lastActivity ?? 0);
    if (idle >= ROOM_LIFETIME) {
      for (const ws of this.ctx.getWebSockets()) { try { ws.close(1000, 'salle expirée'); } catch { /* */ } }
      await this.ctx.storage.deleteAll();
      this.game = null; this.meta = null;
    } else {
      await this.ctx.storage.setAlarm(Date.now() + ROOM_LIFETIME - idle + 1000);
    }
  }
}
