// Tests des règles du jeu : npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../public/kifkif/engine.js';
import { WORDS } from '../public/kifkif/words.js';

function game(n = 4, total = 13) {
  const g = E.newGame();
  for (let i = 0; i < n; i++) E.addPlayer(g, 'p' + i, 'Joueur' + i);
  E.startGame(g, { total });
  return g;
}
const givers = g => E.clueGivers(g).map(p => p.id);

test('comparaison de mots tolérante', () => {
  assert.ok(E.sameWord('pomme de terre', 'POMME-DE-TERRE'));
  assert.ok(E.sameWord('Pommes de terre', 'POMME DE TERRE'));
  assert.ok(E.sameWord('elephant', 'ÉLÉPHANT'));
  assert.ok(E.sameWord('la tour eiffel', 'TOUR EIFFEL'));
  assert.ok(E.sameWord('oeuf', 'ŒUF'));
  assert.ok(E.sameWord('chats', 'CHAT'));
  assert.ok(!E.sameWord('chien', 'CHAT'));
  assert.ok(!E.sameWord('', 'CHAT'));
});

test('la liste de mots est propre', () => {
  for (const [cat, list] of Object.entries(WORDS)) {
    assert.equal(new Set(list).size, list.length, `doublon dans ${cat}`);
    assert.ok(list.length >= 60, `${cat} trop courte`);
  }
});

test('partie : pile, Devin, indices, doublons', () => {
  const g = game(4, 13);
  assert.equal(g.phase, 'clues');
  assert.equal(g.deck.length, 12);
  assert.equal(g.devinId, 'p0');
  assert.equal(E.act(g, 'p0', { t: 'clue', text: 'x' }), "Le Devin ne donne pas d'indice !");
  const [a, b, c] = givers(g);
  E.act(g, a, { t: 'clue', text: 'Rouge' });
  E.act(g, b, { t: 'clue', text: 'rouges' });
  assert.equal(g.phase, 'clues');
  E.act(g, c, { t: 'clue', text: g.word.toLowerCase() });
  assert.equal(g.phase, 'compare');
  assert.equal(g.auto[a], 'doublon');
  assert.equal(g.auto[b], 'doublon');
  assert.equal(g.auto[c], 'mot');
  assert.deepEqual(E.activeClues(g), []);
});

test('le Devin ne voit ni le mot ni les indices trop tôt', () => {
  const g = game(3);
  assert.equal(E.viewFor(g, 'p0').word, null);
  assert.ok(E.viewFor(g, 'p1').word);
  E.act(g, 'p1', { t: 'clue', text: 'AAA' });
  assert.equal(E.viewFor(g, 'p2').clues.length, 0, 'les indices restent cachés pendant l\'écriture');
  E.act(g, 'p2', { t: 'clue', text: 'BBB' });
  E.act(g, 'p1', { t: 'toggle', id: 'p2' });
  assert.equal(E.viewFor(g, 'p0').clues.length, 0);
  E.act(g, 'p1', { t: 'reveal' });
  assert.deepEqual(E.viewFor(g, 'p0').clues.map(c => c.text), ['AAA']);
});

function playTo(g, phase) {
  for (const id of givers(g)) E.act(g, id, { t: 'clue', text: 'indice' + id });
  E.act(g, givers(g)[0], { t: 'reveal' });
  assert.equal(g.phase, phase);
}

test('bonne réponse, passer, erreur (2 cartes perdues), accepter', () => {
  const g = game(3, 8);
  playTo(g, 'guess');
  E.act(g, g.devinId, { t: 'guess', text: g.word });
  assert.equal(g.result, 'correct'); assert.equal(g.won.length, 1);
  E.act(g, 'p1', { t: 'next' });
  assert.equal(g.devinId, 'p1');

  playTo(g, 'guess');
  E.act(g, g.devinId, { t: 'skip' });
  assert.equal(g.lost.length, 1);
  E.act(g, 'p0', { t: 'next' });

  playTo(g, 'guess');
  const left = g.deck.length;
  E.act(g, g.devinId, { t: 'guess', text: 'zzzz' });
  assert.equal(g.result, 'wrong'); assert.equal(g.lost.length, 3); assert.equal(g.deck.length, left - 1);
  E.act(g, 'p0', { t: 'accept' });
  assert.equal(g.result, 'correct'); assert.equal(g.won.length, 2); assert.equal(g.lost.length, 1); assert.equal(g.deck.length, left);
});

test('la partie se termine quand la pile est vide', () => {
  const g = game(3, 8);
  let rounds = 0;
  while (g.phase !== 'gameover' && rounds < 20) {
    playTo(g, 'guess');
    E.act(g, g.devinId, { t: 'guess', text: 'faux' });
    E.act(g, givers(g)[0], { t: 'next' });
    rounds++;
  }
  assert.equal(g.phase, 'gameover');
  assert.equal(g.won.length + g.lost.length, 8);
  assert.equal(rounds, 4, 'chaque erreur coûte 2 cartes');
});

test('absents, départ du Devin, changement d\'hôte', () => {
  const g = game(4);
  const [a, b, c] = givers(g);
  E.act(g, a, { t: 'clue', text: 'un' });
  E.act(g, b, { t: 'clue', text: 'deux' });
  E.setAway(g, c, true);
  assert.equal(g.phase, 'compare', 'on n\'attend pas un joueur déconnecté');

  const h = game(3);
  const word = h.word;
  E.removePlayer(h, 'p0');   // le Devin (et hôte) part
  assert.equal(h.hostId, 'p1');
  assert.equal(h.word, word, 'la carte est rejouée');
  assert.equal(h.round, 1);
  assert.equal(h.devinId, 'p1');
});

test('prénoms en double et nettoyés', () => {
  const g = E.newGame();
  E.addPlayer(g, 'aaaaaaaa1', 'Léa');
  const p = E.addPlayer(g, 'aaaaaaaa2', 'léa');
  assert.equal(p.name, 'léa 2');
  const q = E.addPlayer(g, 'aaaaaaaa3', '<img src=x>Bob');
  assert.ok(!q.name.includes('<'));
});

test('niveaux de difficulté', async () => {
  const { wordsFor, LISTS } = await import('../public/kifkif/words.js');
  const facile = new Set(wordsFor('Animaux', 'facile'));
  assert.ok(facile.has('CHAT') && !facile.has('ORNITHORYNQUE'));
  assert.ok(new Set(wordsFor('Animaux', 'difficile')).has('ORNITHORYNQUE'));
  assert.ok(!new Set(wordsFor('Animaux', 'difficile')).has('CHAT'));
  for (const cat of Object.keys(LISTS)) for (const l of ['facile', 'normal', 'difficile']) {
    assert.ok(wordsFor(cat, l).length >= 25, `${cat}/${l} trop court pour une partie de 18 cartes`);
  }
  const g = E.newGame();
  for (let i = 0; i < 3; i++) E.addPlayer(g, 'p' + i, 'J' + i);
  E.act(g, 'p0', { t: 'settings', level: 'facile', category: 'Animaux', total: 18 });
  E.act(g, 'p0', { t: 'start' });
  assert.equal(g.level, 'facile');
  assert.ok([g.word, ...g.deck].every(w => facile.has(w)));
  assert.equal(E.viewFor(g, 'p1').level, 'facile');
});

test('« je ne connais pas ce mot » en cours de route', () => {
  const g = game(4);
  const [a, b] = givers(g);
  const old = g.word;
  E.act(g, a, { t: 'clue', text: 'premier' });
  assert.equal(E.act(g, g.devinId, { t: 'change' }), null);
  assert.equal(g.word, old, 'le Devin ne peut pas changer le mot');
  E.act(g, b, { t: 'change' });
  assert.notEqual(g.word, old);
  assert.deepEqual(g.clues, {}, 'les indices déjà écrits sont effacés');
  assert.ok(g.excluded.includes(old), 'le mot inconnu ne sera plus proposé');
  assert.equal(g.round, 1, 'aucune carte perdue');
  assert.equal(g.lost.length, 0);
});

test('anti-répétition : jamais vus d\'abord, puis les plus anciens', async () => {
  const { wordsFor } = await import('../public/kifkif/words.js');
  const all = wordsFor('Animaux', 'facile');            // 48 mots
  const history = all.slice(0, 44);                       // 44 déjà vus, du plus ancien au plus récent
  const fresh = new Set(all.slice(44));                   // 4 jamais vus
  for (let i = 0; i < 50; i++) {
    const order = E.pickWords('Animaux', history, 'facile');
    assert.deepEqual(new Set(order.slice(0, 4)), fresh, 'les jamais vus sortent en premier');
    assert.deepEqual(order.slice(4, 8), history.slice(0, 4), 'puis les plus anciens');
  }
  const g = E.newGame();
  for (let i = 0; i < 3; i++) E.addPlayer(g, 'p' + i, 'J' + i);
  E.startGame(g, { category: 'Animaux', level: 'facile', total: 8, exclude: history });
  const deck = [g.word, ...g.deck];
  for (const w of fresh) assert.ok(deck.includes(w));
  assert.ok(!deck.some(w => history.slice(-30).includes(w)), 'aucun mot vu récemment');
});

test('anti-répétition : fusion des mémoires de plusieurs téléphones', () => {
  const merged = E.mergeHistories([['A', 'B', 'C', 'D'], ['D', 'X'], []]);
  assert.equal(new Set(merged).size, 5);
  assert.ok(merged.indexOf('A') < merged.indexOf('C'));
  assert.ok(merged.indexOf('D') < merged.indexOf('X') || merged.at(-1) === 'X' || merged.at(-1) === 'D');
  assert.ok(['D', 'X'].includes(merged.at(-1)), 'un mot vu récemment par quelqu\'un reste récent');
});

test('anti-répétition : la salle se souvient d\'une partie à l\'autre', () => {
  const g = E.newGame();
  for (let i = 0; i < 3; i++) E.addPlayer(g, 'p' + i, 'J' + i);
  E.startGame(g, { category: 'Animaux', level: 'facile', total: 13 });
  const first = new Set([g.word, ...g.deck]);
  while (g.phase !== 'gameover') {
    playTo(g, 'guess');
    E.act(g, g.devinId, { t: 'skip' });
    E.act(g, givers(g)[0], { t: 'next' });
  }
  E.startGame(g, { category: 'Animaux', level: 'facile', total: 13 });
  const second = [g.word, ...g.deck];
  assert.equal(second.filter(w => first.has(w)).length, 0, 'la 2e partie ne reprend pas les mots de la 1re');
});
