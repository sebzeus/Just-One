// Test de bout en bout du multijoueur : 4 « téléphones » simulés jouent une partie complète.
// Usage : BASE=http://localhost:8790 node scripts/test-multi.mjs
//         BASE=https://jeux.s3blabs.com node scripts/test-multi.mjs
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:8790';
const WS_BASE = BASE.replace(/^http/, 'ws');
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Phone {
  constructor(name) { this.name = name; this.pid = 'test-' + crypto.randomUUID(); this.state = null; this.errors = []; }
  connect(code) {
    this.code = code;
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${WS_BASE}/api/rooms/${code}/ws?pid=${this.pid}&name=${encodeURIComponent(this.name)}`);
      this.ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.type === 'state') { this.state = m.game; resolve(); }
        if (m.type === 'error') this.errors.push(m.message);
      };
      this.ws.onerror = reject;
    });
  }
  send(a) { this.ws.send(JSON.stringify(a)); }
  close() { this.ws.close(); }
  get g() { return this.state; }
}

async function until(fn, label, ms = 4000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(30); }
  throw new Error('Délai dépassé : ' + label);
}

let step = 0;
const ok = msg => console.log(`✔ ${++step}. ${msg}`);

// 1. Création et arrivée des joueurs
const r = await fetch(`${BASE}/api/rooms`, { method: 'POST' });
const { code } = await r.json();
assert.match(code, /^[A-Z]{4}$/);
ok(`salle créée : ${code}`);

assert.equal((await fetch(`${BASE}/api/rooms/ZZZQ`)).status, 404);
ok('une salle inexistante répond « introuvable »');

const [seb, lea, tom, zoe] = ['Seb', 'Léa', 'Tom', 'Zoé'].map(n => new Phone(n));
for (const p of [seb, lea, tom, zoe]) await p.connect(code);
await until(() => seb.g.players.length === 4, '4 joueurs');
assert.equal(seb.g.hostId, seb.pid);
ok('4 joueurs dans la salle, le créateur est l\'hôte');

lea.send({ t: 'start' });
await until(() => lea.errors.length, 'refus');
assert.match(lea.errors[0], /hôte/);
ok('seul l\'hôte peut lancer');

seb.send({ t: 'settings', total: 8, category: 'Animaux' });
seb.send({ t: 'start', exclude: [] });
const all = [seb, lea, tom, zoe];
await until(() => all.every(p => p.g.phase === 'clues'), 'début');
const byId = id => all.find(p => p.pid === id);
let devin = byId(seb.g.devinId);
assert.equal(devin, seb);
assert.equal(seb.g.word, null, 'le Devin ne reçoit pas le mot');
assert.ok(lea.g.word);
assert.equal(lea.g.total, 8);
ok(`partie lancée (8 cartes, Animaux) : le Devin ne voit pas le mot, les autres voient « ${lea.g.word} »`);

// 2. Une manche : doublon + bonne réponse
lea.send({ t: 'clue', text: 'Jungle' });
tom.send({ t: 'clue', text: 'jungles' });
await until(() => zoe.g.submitted.length === 2, 'indices reçus');
assert.equal(zoe.g.clues.length, 0, 'les indices des autres restent cachés pendant l\'écriture');
zoe.send({ t: 'clue', text: 'Poils' });
await until(() => all.every(p => p.g.phase === 'compare'), 'vérification');
assert.equal(seb.g.clues.length, 0, 'le Devin ne voit rien pendant la vérification');
assert.equal(lea.g.clues.filter(c => c.auto === 'doublon').length, 2);
ok('les deux « jungle » sont éliminés automatiquement, le Devin ne voit rien');

lea.send({ t: 'reveal' });
await until(() => seb.g.phase === 'guess', 'devinette');
assert.deepEqual(seb.g.clues.map(c => c.text), ['POILS']);
const word1 = lea.g.word;
seb.send({ t: 'guess', text: word1.toLowerCase() });
await until(() => tom.g.phase === 'result', 'résultat');
assert.equal(tom.g.result, 'correct');
ok('le Devin ne reçoit que l\'indice valide et trouve le mot');

// 3. Erreur = 2 cartes perdues, puis l'équipe accepte
tom.send({ t: 'next' });
await until(() => lea.g.phase === 'clues' && lea.g.round === 2, 'manche 2');
devin = byId(lea.g.devinId);
assert.equal(devin, lea);
for (const p of [seb, tom, zoe]) p.send({ t: 'clue', text: 'indice' + p.name });
await until(() => seb.g.phase === 'compare', 'vérif 2');
seb.send({ t: 'reveal' });
await until(() => lea.g.phase === 'guess', 'devinette 2');
lea.send({ t: 'guess', text: 'pas ça' });
await until(() => seb.g.phase === 'result', 'résultat 2');
assert.equal(seb.g.result, 'wrong'); assert.equal(seb.g.lost, 2); assert.equal(seb.g.deckLeft, 5);
seb.send({ t: 'accept' });
await until(() => tom.g.result === 'correct', 'acceptation');
assert.equal(tom.g.won, 2); assert.equal(tom.g.lost, 0); assert.equal(tom.g.deckLeft, 6);
ok('mauvaise réponse = 2 cartes perdues ; « on accepte » rend les 2 cartes');

// 4. Coupure réseau pendant les indices : on n'attend pas l'absent, il revient ensuite
seb.send({ t: 'next' });
await until(() => tom.g.round === 3, 'manche 3');
assert.equal(tom.g.devinId, tom.pid);
zoe.close();
await until(() => seb.g.players.find(p => p.pid === zoe.pid || p.id === zoe.pid)?.away, 'Zoé absente');
seb.send({ t: 'clue', text: 'aaa' });
lea.send({ t: 'clue', text: 'bbb' });
await until(() => seb.g.phase === 'compare', 'vérif sans Zoé');
ok('un téléphone se coupe : la partie continue sans l\'attendre');
await zoe.connect(code);
await until(() => !seb.g.players.find(p => p.id === zoe.pid).away, 'Zoé revenue');
assert.equal(zoe.g.phase, 'compare');
assert.equal(seb.g.players.length, 4);
ok('le téléphone revient et retrouve la partie en cours (même joueur, pas de doublon)');

// 5. Le Devin quitte la salle : la carte est rejouée avec le joueur suivant
zoe.send({ t: 'reveal' });
await until(() => tom.g.phase === 'guess', 'devinette 3');
tom.send({ t: 'skip' });
await until(() => seb.g.phase === 'result', 'résultat 3');
seb.send({ t: 'next' });
await until(() => seb.g.round === 4, 'manche 4');
const d4 = byId(seb.g.devinId);
const someone = all.find(p => p !== d4);
const word4 = someone.g.word;
d4.send({ t: 'leave' });
await until(() => someone.g.players.length === 3, 'départ');
assert.notEqual(someone.g.devinId, d4.pid);
const watcher = all.find(p => p !== d4 && p.pid !== someone.g.devinId);
await until(() => watcher.g.players.length === 3, 'départ vu');
assert.equal(watcher.g.word, word4, 'même carte');
ok(`${d4.name} (Devin) quitte : même carte, nouveau Devin, plus que 3 joueurs`);

// 6. Fin de partie
const left = all.filter(p => p !== d4);
for (let i = 0; i < 20 && left[0].g.phase !== 'gameover'; i++) {
  const g = left[0].g;
  const dv = left.find(p => p.pid === g.devinId);
  if (g.phase === 'clues') for (const p of left) if (p !== dv && !p.g.myClue) p.send({ t: 'clue', text: 'x' + p.name + i });
  if (g.phase === 'compare') left.find(p => p !== dv).send({ t: 'reveal' });
  if (g.phase === 'guess') dv.send({ t: 'skip' });
  if (g.phase === 'result') left[0].send({ t: 'next' });
  await sleep(150);
}
await until(() => left.every(p => p.g.phase === 'gameover'), 'fin');
const end = left[0].g;
assert.equal(end.wonWords.length + end.lostWords.length, 8);
ok(`fin de partie : ${end.won} / 8 cartes gagnées`);

const host = left.find(p => p.pid === end.hostId);
host.send({ t: 'lobby' });
await until(() => left.every(p => p.g.phase === 'lobby'), 'retour salle');
ok('l\'hôte ramène tout le monde dans la salle pour rejouer');

for (const p of left) p.close();
assert.deepEqual(all.flatMap(p => p.errors.filter(e => !/hôte/.test(e))), []);

// 7. Anti-répétition : on évite les mots déjà vus sur N'IMPORTE QUEL téléphone de la salle
{
  const { wordsFor } = await import('../public/kifkif/words.js');
  const animals = wordsFor('Animaux', 'facile');                 // 48 mots
  const seenA = animals.slice(0, 30), seenB = animals.slice(30, 44), fresh = animals.slice(44);
  const res = await fetch(`${BASE}/api/rooms`, { method: 'POST' });
  const room = (await res.json()).code;
  const [a, b, c] = ['Anne', 'Bob', 'Chloé'].map(n => new Phone(n));
  for (const p of [a, b, c]) await p.connect(room);
  a.send({ t: 'seen', words: seenA });
  b.send({ t: 'seen', words: seenB });
  await sleep(300);
  a.send({ t: 'settings', category: 'Animaux', level: 'facile', total: 8 });
  a.send({ t: 'start', exclude: [] });
  const trio = [a, b, c];
  await until(() => trio.every(p => p.g.phase === 'clues'), 'partie anti-répétition');
  for (let i = 0; i < 40 && a.g.phase !== 'gameover'; i++) {
    const g = a.g, dv = trio.find(p => p.pid === g.devinId);
    if (g.phase === 'clues') for (const p of trio) if (p !== dv && !p.g.myClue) p.send({ t: 'clue', text: 'x' + p.name + i });
    if (g.phase === 'compare') trio.find(p => p !== dv).send({ t: 'reveal' });
    if (g.phase === 'guess') dv.send({ t: 'skip' });
    if (g.phase === 'result') a.send({ t: 'next' });
    await sleep(150);
  }
  await until(() => a.g.phase === 'gameover', 'fin anti-répétition');
  const played = a.g.lostWords;
  assert.equal(played.length, 8);
  for (const w of fresh) assert.ok(played.includes(w), `mot jamais vu « ${w} » joué`);
  const recent = [...seenA.slice(-20), ...seenB.slice(-10)];
  assert.ok(!played.some(w => recent.includes(w)), 'aucun mot vu récemment par Anne ou Bob');
  ok('anti-répétition : les 4 mots jamais vus sortent, aucun mot vu récemment par un joueur de la salle');
  for (const p of trio) p.close();
}
console.log(`\nTout est bon (${step} vérifications).`);
process.exit(0);
