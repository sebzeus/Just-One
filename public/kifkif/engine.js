// Moteur du jeu : les règles, sans aucun affichage.
// Utilisé tel quel par le mode « un téléphone » (dans le navigateur) et par le serveur des salles (Cloudflare).
//
// Règles officielles reprises :
//  - une pile de N cartes (13 par défaut) ; chaque manche consomme la carte du dessus ;
//  - bonne réponse : la carte est gagnée ;
//  - le Devin passe : la carte est perdue ;
//  - mauvaise réponse : la carte est perdue ET la suivante aussi ;
//  - les indices identiques (ou trop proches du mot) sont éliminés avant d'être montrés au Devin.

import { WORDS, LEVELS, wordsFor } from './words.js';

export const MIN_PLAYERS = 3;      // en local ; en ligne, 2 joueurs suffisent pour essayer
export const MAX_PLAYERS = 12;
export const CARD_CHOICES = [8, 13, 18];

// ---------- Comparaison de mots ----------
// « Pomme-de-terre », « pomme de terre » et « POMMES DE TERRE » sont le même mot.
const ARTICLES = /^(LE|LA|LES|UN|UNE|DES|DU|L'|L’)\s*/;
export function normalize(s) {
  let t = String(s ?? '').toUpperCase().trim().replace(ARTICLES, '');
  t = t.replace(/Œ/g, 'OE').replace(/Æ/g, 'AE').normalize('NFD').replace(/[̀-ͯ]/g, '');
  return t.replace(/[^A-Z0-9]/g, '');
}
// Comme normalize, mais en ignorant aussi les pluriels (s / x) de chaque mot
export function stem(s) {
  const t = String(s ?? '').toUpperCase().trim().replace(ARTICLES, '')
    .replace(/Œ/g, 'OE').replace(/Æ/g, 'AE').normalize('NFD').replace(/[̀-ͯ]/g, '');
  return t.split(/[^A-Z0-9]+/).filter(Boolean)
    .map(w => (w.length > 3 && /[SX]$/.test(w) ? w.slice(0, -1) : w)).join('');
}
export function sameWord(a, b) {
  const x = stem(a), y = stem(b);
  return x.length > 0 && x === y;
}

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function cleanName(s) {
  return String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}
export function cleanClue(s) {
  return String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().toUpperCase().slice(0, 30);
}

// ---------- Création ----------
export function newGame() {
  return {
    phase: 'lobby',
    players: [],          // [{ id, name, away }]
    hostId: null,
    category: 'Tous',
    level: 'normal',      // facile | normal | difficile
    total: 13,
    deck: [], reserve: [],
    round: 0, word: null, devinId: null,
    clues: {},            // { idJoueur: 'INDICE' }
    auto: {},             // { idJoueur: 'doublon' | 'mot' } calculé à la vérification
    manual: {},           // { idJoueur: true } éliminé à la main
    guess: '', result: null, penalty: null, accepted: false,
    won: [], lost: [],
    excluded: [],         // mots écartés avec « Déjà eu » (pour l'historique de chacun)
    history: [],          // mots déjà sortis dans cette salle, du plus ancien au plus récent
  };
}

export function addPlayer(g, id, name) {
  name = cleanName(name) || 'Joueur';
  const existing = g.players.find(p => p.id === id);
  if (existing) { existing.away = false; return existing; }
  if (g.players.length >= MAX_PLAYERS) return null;
  // Deux joueurs ne peuvent pas avoir le même prénom
  let final = name, n = 2;
  while (g.players.some(p => p.name.toUpperCase() === final.toUpperCase())) final = `${name} ${n++}`;
  const p = { id, name: final, away: false };
  g.players.push(p);
  if (!g.hostId) g.hostId = id;
  return p;
}

// Un joueur s'est déconnecté (il peut revenir) ou est parti pour de bon
export function setAway(g, id, away) {
  const p = g.players.find(x => x.id === id);
  if (!p) return;
  p.away = away;
  fixHost(g);
  if (g.phase === 'clues') checkAllClues(g);
}

export function removePlayer(g, id) {
  const idx = g.players.findIndex(p => p.id === id);
  if (idx < 0) return;
  const wasDevin = g.devinId === id;
  g.players.splice(idx, 1);
  delete g.clues[id]; delete g.manual[id]; delete g.auto[id];
  fixHost(g);
  if (g.phase === 'lobby' || g.phase === 'gameover') return;
  if (present(g).length < 2) { g.phase = 'lobby'; return; }
  if (wasDevin && ['clues', 'compare', 'guess'].includes(g.phase)) {
    // Le Devin est parti : on remet la carte sur la pile et on recommence la manche avec le suivant
    g.deck.unshift(g.word);
    g.round--;
    g.devinId = g.players[idx % g.players.length]?.id ?? null;
    startRound(g, true);
    return;
  }
  if (g.phase === 'clues') checkAllClues(g);
}

function present(g) { return g.players.filter(p => !p.away); }

function fixHost(g) {
  const host = g.players.find(p => p.id === g.hostId);
  if (!host || host.away) {
    const next = present(g)[0] || g.players[0];
    g.hostId = next ? next.id : null;
  }
}

// Ordre de pioche : d'abord les mots jamais vus (au hasard), puis ceux vus il y a le plus longtemps.
// « history » = mots déjà joués, du plus ancien au plus récent.
export function pickWords(category, history = [], level = 'normal') {
  const list = wordsFor(category, level);
  const when = new Map();
  history.forEach((w, i) => when.set(normalize(w), i));
  const fresh = shuffle(list.filter(w => !when.has(normalize(w))));
  const old = list.filter(w => when.has(normalize(w))).sort((a, b) => when.get(normalize(a)) - when.get(normalize(b)));
  return [...fresh, ...old];
}

// Réunit l'historique de plusieurs téléphones en un seul, du plus ancien au plus récent.
// Un mot vu récemment par au moins un joueur compte comme récent.
export function mergeHistories(lists) {
  const best = new Map();
  for (const list of lists) {
    if (!Array.isArray(list) || !list.length) continue;
    list.forEach((w, i) => {
      const k = normalize(w), score = (i + 1) / list.length;
      if (!best.has(k) || best.get(k).score < score) best.set(k, { w, score });
    });
  }
  return [...best.values()].sort((a, b) => a.score - b.score).map(x => x.w);
}

// ---------- Déroulement ----------
export function startGame(g, { category, total, exclude, level } = {}) {
  if (LEVELS.includes(level)) g.level = level;
  if (category && WORDS[category]) g.category = category;
  if (CARD_CHOICES.includes(Number(total))) g.total = Number(total);
  const history = mergeHistories([Array.isArray(exclude) ? exclude.slice(-2000) : [], g.history || []]);
  const words = pickWords(g.category, history, g.level);
  g.deck = shuffle(words.slice(0, g.total));
  g.reserve = words.slice(g.total, g.total + 60);
  g.round = 0; g.won = []; g.lost = []; g.excluded = [];
  g.devinId = null;
  startRound(g);
}

// Mots déjà sortis dans cette salle (pour ne pas les resservir à la partie suivante)
function remember(g, word) {
  if (!word) return;
  g.history = (g.history || []).filter(w => w !== word);
  g.history.push(word);
  if (g.history.length > 1000) g.history = g.history.slice(-1000);
}

function startRound(g, keepDevin = false) {
  g.word = g.deck.shift();
  remember(g, g.word);
  g.round++;
  if (!keepDevin || !g.devinId) g.devinId = nextDevin(g);
  g.clues = {}; g.auto = {}; g.manual = {};
  g.guess = ''; g.result = null; g.penalty = null; g.accepted = false;
  g.phase = 'clues';
}

function nextDevin(g) {
  const ps = g.players;
  if (!ps.length) return null;
  const start = ps.findIndex(p => p.id === g.devinId);
  for (let i = 1; i <= ps.length; i++) {
    const p = ps[(start + i + ps.length) % ps.length];
    if (!p.away) return p.id;
  }
  return ps[0].id;
}

// Ceux qui doivent écrire un indice : tous les présents sauf le Devin
export function clueGivers(g) {
  return g.players.filter(p => p.id !== g.devinId && !p.away);
}

function checkAllClues(g) {
  const givers = clueGivers(g);
  if (givers.length > 0 && givers.every(p => g.clues[p.id])) toCompare(g);
}

function toCompare(g) {
  const entries = Object.entries(g.clues);
  const count = {};
  for (const [, c] of entries) { const s = stem(c); count[s] = (count[s] || 0) + 1; }
  const w = stem(g.word);
  g.auto = {};
  for (const [id, c] of entries) {
    const s = stem(c);
    if (!s) g.auto[id] = 'vide';
    else if (s === w || (w.length >= 4 && s.includes(w)) || (s.length >= 4 && w.includes(s))) g.auto[id] = 'mot';
    else if (count[s] > 1) g.auto[id] = 'doublon';
  }
  g.manual = {};
  g.phase = 'compare';
}

export function activeClues(g) {
  return Object.entries(g.clues)
    .filter(([id]) => !g.auto[id] && !g.manual[id])
    .map(([, c]) => c);
}

function devinAway(g) {
  const d = g.players.find(p => p.id === g.devinId);
  return !d || d.away;
}

// Applique une action d'un joueur. Renvoie un message d'erreur, ou null si tout va bien.
export function act(g, pid, a) {
  const me = g.players.find(p => p.id === pid);
  if (!me) return 'Tu ne fais pas partie de cette partie.';
  const isDevin = pid === g.devinId;
  const isHost = pid === g.hostId;

  switch (a?.t) {
    case 'start': {
      if (g.phase !== 'lobby' && g.phase !== 'gameover') return 'La partie a déjà commencé.';
      if (!isHost) return "Seul l'hôte peut lancer la partie.";
      if (present(g).length < 2) return 'Il faut au moins 2 joueurs.';
      startGame(g, a);
      return null;
    }
    case 'settings': {
      if (g.phase !== 'lobby' && g.phase !== 'gameover') return null;
      if (!isHost) return null;
      if (a.category && WORDS[a.category]) g.category = a.category;
      if (CARD_CHOICES.includes(Number(a.total))) g.total = Number(a.total);
      if (LEVELS.includes(a.level)) g.level = a.level;
      return null;
    }
    case 'clue': {
      if (g.phase !== 'clues') return null;
      if (isDevin) return 'Le Devin ne donne pas d\'indice !';
      const c = cleanClue(a.text);
      if (!c) return 'Écris un indice.';
      g.clues[pid] = c;
      checkAllClues(g);
      return null;
    }
    case 'unclue': {
      if (g.phase !== 'clues' || isDevin) return null;
      delete g.clues[pid];
      return null;
    }
    case 'change': {
      // « Déjà eu » / « Changer de mot » : remplace la carte sans pénalité, avant la vérification
      if (g.phase !== 'clues' || isDevin) return null;
      g.excluded.push(g.word);   // mot inconnu ou déjà eu : on ne le reproposera pas
      const next = g.reserve.shift() || pickWords('Tous', g.history || [], g.level)[0];
      g.word = next;
      remember(g, next);
      g.clues = {};
      return null;
    }
    case 'toggle': {
      if (g.phase !== 'compare' || isDevin) return null;
      if (!(a.id in g.clues) || g.auto[a.id]) return null;
      if (g.manual[a.id]) delete g.manual[a.id]; else g.manual[a.id] = true;
      return null;
    }
    case 'reveal': {
      if (g.phase !== 'compare' || isDevin) return null;
      g.phase = 'guess';
      return null;
    }
    case 'guess': {
      if (g.phase !== 'guess') return null;
      if (!isDevin && !devinAway(g)) return 'C\'est au Devin de répondre.';
      const text = String(a.text ?? '').trim().slice(0, 40);
      if (!text) return 'Écris ta réponse.';
      g.guess = text;
      if (sameWord(text, g.word)) {
        g.result = 'correct'; g.won.push(g.word);
      } else {
        g.result = 'wrong'; g.lost.push(g.word);
        // Règle officielle : une erreur fait aussi perdre la carte suivante
        if (g.deck.length) { g.penalty = g.deck.shift(); g.lost.push(g.penalty); }
      }
      g.phase = 'result';
      return null;
    }
    case 'skip': {
      if (g.phase !== 'guess') return null;
      if (!isDevin && !devinAway(g)) return 'C\'est au Devin de décider.';
      g.result = 'skip'; g.guess = ''; g.lost.push(g.word);
      g.phase = 'result';
      return null;
    }
    case 'accept': {
      // Les autres joueurs acceptent une réponse proche (faute de frappe, synonyme évident…)
      if (g.phase !== 'result' || g.result !== 'wrong' || isDevin) return null;
      g.result = 'correct'; g.accepted = true;
      g.lost = g.lost.filter(w => w !== g.word && w !== g.penalty);
      g.won.push(g.word);
      if (g.penalty) { g.deck.unshift(g.penalty); g.penalty = null; }
      return null;
    }
    case 'next': {
      if (g.phase !== 'result') return null;
      if (g.deck.length === 0) g.phase = 'gameover';
      else startRound(g);
      return null;
    }
    case 'lobby': {
      if (g.phase !== 'gameover') return null;
      g.phase = 'lobby';
      return null;
    }
    default:
      return null;
  }
}

// Ce qu'un joueur a le droit de voir (le Devin ne voit ni le mot ni les indices trop tôt)
export function viewFor(g, pid) {
  const isDevin = pid === g.devinId;
  const finished = g.phase === 'result' || g.phase === 'gameover';
  const v = {
    phase: g.phase,
    players: g.players.map(p => ({ id: p.id, name: p.name, away: p.away })),
    hostId: g.hostId, devinId: g.devinId,
    category: g.category, total: g.total, level: g.level,
    round: g.round, deckLeft: g.deck.length,
    won: g.won.length, lost: g.lost.length,
    wonWords: g.phase === 'gameover' ? g.won : [], lostWords: g.phase === 'gameover' ? g.lost : [],
    word: (!isDevin || finished) ? g.word : null,
    result: g.result, guess: g.guess, penalty: !!g.penalty, accepted: g.accepted,
    excluded: g.excluded,
    submitted: Object.keys(g.clues),
    myClue: g.clues[pid] || '',
    clues: [],
  };
  const all = Object.entries(g.clues).map(([id, text]) => ({
    id, text, name: g.players.find(p => p.id === id)?.name || '?',
    auto: g.auto[id] || null, manual: !!g.manual[id],
  }));
  if (g.phase === 'compare' && !isDevin) v.clues = all;
  if (g.phase === 'guess') v.clues = isDevin ? all.filter(c => !c.auto && !c.manual) : all;
  if (g.phase === 'result') v.clues = all;
  return v;
}

export function scoreMessage(won, total) {
  const r = total ? won / total : 0;
  if (won === total) return ['🏆', 'Score parfait ! Vous êtes télépathes.'];
  if (r >= 0.85) return ['🌟', 'Incroyable ! Vos amis vont être jaloux.'];
  if (r >= 0.65) return ['🎉', 'Excellent ! Une vraie équipe.'];
  if (r >= 0.45) return ['😊', 'Pas mal du tout !'];
  if (r >= 0.25) return ['🙂', 'Correct… on peut faire mieux !'];
  return ['😅', "L'entraînement s'impose…"];
}
