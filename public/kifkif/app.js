// Interface du jeu. Les règles sont dans engine.js (partagé avec le serveur).
import { CATEGORIES, LEVELS, LEVEL_LABELS } from './words.js';
import * as E from './engine.js';

const root = document.getElementById('root');

// ============================================================
// Petits outils
// ============================================================
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};
function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}
const myId = store.get('kk_pid', null) || (() => { const id = uid(); store.set('kk_pid', id); return id; })();

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const wrap = document.createElement('div'); wrap.className = 'confetti-wrap';
  const colors = ['#FF6B35', '#FFD166', '#06D6A0', '#118AB2', '#EF476F', '#9B5DE5'];
  for (let i = 0; i < 60; i++) {
    const p = document.createElement('div'); p.className = 'confetti-piece';
    const s = 8 + Math.random() * 8;
    p.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};width:${s}px;height:${s}px;animation-delay:${Math.random() * .6}s;animation-duration:${1 + Math.random() * .8}s`;
    wrap.appendChild(p);
  }
  document.body.appendChild(wrap);
  setTimeout(() => wrap.remove(), 2600);
}
let lastConfetti = '';
function confettiOnce(key) { if (key !== lastConfetti) { lastConfetti = key; confetti(); } }

// Garder l'écran allumé pendant une partie (si le téléphone le permet)
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* refusé : pas grave */ }
}

// Historique des mots déjà joués sur ce téléphone, du plus ancien au plus récent
const played = {
  all() { const h = store.get('kk_hist', []); return Array.isArray(h) ? h : []; },
  add(words) {
    const fresh = words.filter(Boolean);
    if (!fresh.length) return;
    const h = played.all().filter(w => !fresh.includes(w));   // un mot revu repasse en « récent »
    store.set('kk_hist', [...h, ...fresh].slice(-2000));
  },
  clear() { store.del('kk_hist'); },
};

// ============================================================
// Affichage : un écran = une fonction qui renvoie du HTML.
// Les boutons portent data-a="action" ; un seul gestionnaire de clics pour tout.
// ============================================================
let screen = 'home';
const ui = { mode: null, joinOpen: false };   // petits états d'écran

function render() {
  // On garde le texte en cours de saisie et le focus quand l'écran se redessine
  const active = document.activeElement;
  const keep = active && active.id && root.contains(active) ? { id: active.id, value: active.value, start: active.selectionStart } : null;

  root.innerHTML = SCREENS[screen]?.() ?? SCREENS.home();

  if (keep) {
    const el = document.getElementById(keep.id);
    if (el && 'value' in el) {
      if (el.dataset.keep !== 'no') el.value = keep.value;
      el.focus();
      try { el.setSelectionRange(keep.start, keep.start); } catch { /* */ }
    }
  } else {
    const auto = root.querySelector('[data-autofocus]');
    if (auto && matchMedia('(pointer: fine)').matches) auto.focus();
  }
  updateButtons();
  renderNet();
}

function go(s) { screen = s; window.scrollTo(0, 0); render(); }

// Active/désactive les boutons qui dépendent d'un champ (data-needs="idDuChamp")
function updateButtons() {
  root.querySelectorAll('[data-needs]').forEach(b => {
    const f = document.getElementById(b.dataset.needs);
    b.disabled = !f || !f.value.trim();
  });
}
root.addEventListener('input', updateButtons);
root.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target.id) return;
  const b = root.querySelector(`[data-needs="${e.target.id}"]`);
  if (b && !b.disabled) { e.preventDefault(); b.click(); }
});
root.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const fn = ACTIONS[b.dataset.a];
  if (fn) fn(b.dataset, b);
});
root.addEventListener('change', e => {
  const b = e.target.closest('[data-change]');
  if (b) ACTIONS[b.dataset.change]?.({ ...b.dataset, value: b.value }, b);
});
const val = id => (document.getElementById(id)?.value ?? '').trim();

function renderNet() {
  const el = document.getElementById('net');
  if (el) el.innerHTML = navigator.onLine ? '' : '<span class="net-pill">Hors ligne — le mode « un téléphone » fonctionne</span>';
}
addEventListener('online', render);
addEventListener('offline', render);

const dots = '<div class="dots"><span></span><span></span><span></span></div>';

function topline(g, label) {
  return `<div class="topline">
    <span class="counter">Carte ${g.round} / ${g.total}</span>
    <div class="scorebar"><span class="pill ok">✅ ${num(g.won)}</span><span class="pill bad">❌ ${num(g.lost)}</span><span class="pill left">🃏 ${g.deckLeft ?? g.deck.length}</span></div>
  </div>${label ? `<div style="text-align:center;margin-bottom:12px"><span class="badge">${label}</span></div>` : ''}`;
}
const num = x => Array.isArray(x) ? x.length : (x ?? 0);

function clueChips(list, { toggle = false, names = true } = {}) {
  if (!list.length) return '<div class="sub" style="text-align:center;width:100%">😬 Aucun indice…</div>';
  return `<div class="clues">${list.map(c => {
    const off = c.auto || c.manual;
    const why = c.auto === 'doublon' ? 'doublon' : c.auto === 'mot' ? 'trop proche du mot' : c.auto === 'vide' ? 'vide' : c.manual ? 'éliminé' : (names ? esc(c.name) : '');
    const tag = toggle && !c.auto ? 'button' : 'div';
    const attrs = toggle && !c.auto ? ` data-a="${toggle}" data-id="${esc(c.id)}" aria-pressed="${!off}"` : '';
    return `<${tag} class="clue ${off ? 'off' : ''}"${attrs}>${esc(c.text)}${why ? `<small>${why}</small>` : ''}</${tag}>`;
  }).join('')}</div>`;
}

function resultBanner(g) {
  const word = esc(g.word);
  if (g.result === 'correct') {
    return `<div class="result correct"><span class="e">🎉</span><div class="t">Bravo ! C'était « ${word} »</div>${g.accepted ? `<div class="s">Réponse « ${esc(g.guess)} » acceptée par l'équipe</div>` : ''}</div>`;
  }
  if (g.result === 'wrong') {
    return `<div class="result wrong"><span class="e">😬</span><div class="t">Raté ! C'était « ${word} »</div>
      <div class="s">Réponse donnée : « ${esc(g.guess)} »${g.penalty ? '<br>Pénalité : la carte suivante est perdue aussi' : ''}</div></div>`;
  }
  return `<div class="result skip"><span class="e">⏭️</span><div class="t">Carte passée : « ${word} »</div><div class="s">Une carte perdue, sans pénalité</div></div>`;
}

function gameoverCard(g, buttons) {
  const won = num(g.won), lost = num(g.lost);
  const [emoji, msg] = E.scoreMessage(won, g.total);
  const wonWords = g.wonWords ?? g.won, lostWords = g.lostWords ?? g.lost;
  return `<div class="card center">
    <div class="big-emoji">${emoji}</div>
    <h2>Partie terminée !</h2>
    <div class="sub">${esc(msg)}</div>
    <div class="stats"><div class="stat ok"><b>${won}</b><span>sur ${g.total}</span></div><div class="stat bad"><b>${lost}</b><span>perdues</span></div></div>
    ${wonWords.length ? `<div class="label">Trouvés</div><div class="wordlist">${wonWords.map(esc).join(' · ')}</div>` : ''}
    ${lostWords.length ? `<div class="label" style="margin-top:10px">Perdus</div><div class="wordlist">${lostWords.map(esc).join(' · ')}</div>` : ''}
    <div class="stack">${buttons}</div>
  </div>
  <a class="promo" href="https://clicly.app/?utm_source=kifkif&utm_medium=fin-de-partie" target="_blank" rel="noopener">📸 Vous organisez une fête ? Récupérez les photos de tous vos invités avec <b>Clicly</b> →</a>`;
}

const LEVEL_HINTS = { facile: 'Mots connus de tous, idéal avec des enfants', normal: 'Un mélange de mots faciles et moyens', difficile: 'Des mots plus rares, pour les experts' };
function levelChoices(current, action) {
  return `<div class="choices" style="margin-bottom:6px">${LEVELS.map(l => `<button class="choice ${l === current ? 'on' : ''}" style="font-size:1rem;flex:1" data-a="${action}" data-level="${l}">${LEVEL_LABELS[l]}</button>`).join('')}</div><div class="sub" style="font-size:.82rem;margin-bottom:16px">${LEVEL_HINTS[current] || ''}</div>`;
}

const rulesHtml = `<details class="rules">
  <summary>📖 Les règles</summary>
  <ol>
    <li>À chaque carte, un joueur est le <strong>Devin</strong> : il ne regarde pas.</li>
    <li>Les autres voient le mot et écrivent chacun <strong>un seul mot</strong> comme indice, sans se concerter.</li>
    <li>Les indices <strong>identiques</strong> (ou trop proches du mot) sont <strong>éliminés</strong>.</li>
    <li>Le Devin voit les indices restants et a <strong>une seule réponse</strong>.</li>
    <li>✅ Trouvé : carte gagnée · ⏭️ Passer : carte perdue · ❌ Raté : carte perdue <strong>et la suivante aussi</strong>.</li>
    <li>Objectif : gagner le plus de cartes possible !</li>
  </ol>
</details>`;

// ============================================================
// Écrans communs
// ============================================================
const SCREENS = {};
const ACTIONS = {};

SCREENS.home = () => {
  const hist = played.all().length;
  const saved = store.get('kk_local', null);
  const session = store.get('kk_session', null);
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const showInstall = isIos && !standalone && !store.get('kk_hide_install', false);
  return `
    ${showInstall ? `<div class="banner">📲 <span>Astuce : touche <b>Partager</b> puis <b>Sur l'écran d'accueil</b> pour l'installer comme une app (marche même sans réseau).</span><button data-a="hideInstall" aria-label="Fermer">✕</button></div>` : ''}
    ${saved && saved.g && saved.g.phase !== 'gameover' ? `<div class="card center"><div class="title">Partie en cours 📱</div><div class="sub">Carte ${saved.g.round} / ${saved.g.total} · ${saved.g.players.map(p => esc(p.name)).join(', ')}</div>
      <div class="row"><button class="btn btn-secondary" data-a="dropLocal">Abandonner</button><button class="btn btn-primary" data-a="resumeLocal">▶️ Reprendre</button></div></div>` : ''}
    ${session ? `<div class="card center"><div class="title">Salle ${esc(session.code)} 🌐</div><div class="sub">Tu jouais en tant que <b>${esc(session.name)}</b></div>
      <div class="row"><button class="btn btn-secondary" data-a="dropSession">Oublier</button><button class="btn btn-primary" data-a="resumeSession">🔌 Revenir</button></div></div>` : ''}
    <div class="card">
      <h2>On joue ? 👋</h2>
      <div class="sub">Choisissez comment jouer</div>
      <div class="modes">
        <button class="mode" data-a="pickLocal"><span class="ic">📱</span><b>Un téléphone</b><small>On se le passe · sans réseau</small></button>
        <button class="mode" data-a="pickMulti" ${navigator.onLine ? '' : 'disabled'}><span class="ic">🌐</span><b>Chacun le sien</b><small>${navigator.onLine ? 'Une salle, un code' : 'Réseau nécessaire'}</small></button>
      </div>
      ${rulesHtml}
      ${hist ? `<div class="row" style="justify-content:space-between;align-items:center"><span class="sub">📚 ${hist} mots déjà joués sur ce téléphone (évités dans les prochaines parties)</span><button class="btn btn-secondary small" data-a="clearHist" style="flex:none">Effacer</button></div>` : ''}
    </div>`;
};
ACTIONS.hideInstall = () => { store.set('kk_hide_install', true); render(); };
ACTIONS.clearHist = () => { if (confirm('Effacer la liste des mots déjà joués ?')) { played.clear(); render(); } };
ACTIONS.home = () => { keepAwake(false); go('home'); };

// ============================================================
// MODE « UN TÉLÉPHONE » — tout se passe dans le navigateur, sans réseau
// ============================================================
let L = null;   // { g: partie, sub: sous-étape, giver: index du joueur qui écrit }

function saveLocal() { if (L) store.set('kk_local', L); }
function localSettings() {
  return store.get('kk_local_settings', { names: ['', '', '', ''], category: 'Tous', total: 13 });
}

ACTIONS.pickLocal = () => go('localSetup');
ACTIONS.resumeLocal = () => { L = store.get('kk_local', null); if (L) { keepAwake(true); go('local'); } };
ACTIONS.dropLocal = () => { if (confirm('Abandonner la partie en cours ?')) { store.del('kk_local'); L = null; render(); } };

SCREENS.localSetup = () => {
  const s = localSettings();
  return `<div class="card">
    <h2>Un seul téléphone 📱</h2>
    <div class="sub" style="margin-bottom:16px">Entrez les prénoms dans l'ordre où vous êtes assis : le téléphone tournera dans cet ordre.</div>
    <label class="label">Joueurs (${s.names.length})</label>
    <div class="names">${s.names.map((n, i) => `<div class="name-row">
      <span class="num">${i + 1}</span>
      <input class="field" id="name${i}" data-change="setName" data-i="${i}" value="${esc(n)}" placeholder="Joueur ${i + 1}" maxlength="16" autocomplete="off" enterkeyhint="next">
      ${s.names.length > E.MIN_PLAYERS ? `<button class="icon-btn" data-a="delName" data-i="${i}" aria-label="Retirer">✕</button>` : ''}
    </div>`).join('')}</div>
    ${s.names.length < 8 ? `<button class="btn btn-secondary small" data-a="addName" style="margin:-6px 0 16px">➕ Ajouter un joueur</button>` : ''}
    <label class="label">Catégorie</label>
    <select class="field" id="cat" data-change="setLocalCat" style="margin-bottom:16px">${CATEGORIES.map(c => `<option ${c === s.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <label class="label">Difficulté des mots</label>
    ${levelChoices(s.level || 'normal', 'setLocalLevel')}
    <label class="label">Nombre de cartes</label>
    <div class="choices">${E.CARD_CHOICES.map(n => `<button class="choice ${n === s.total ? 'on' : ''}" data-a="setLocalTotal" data-n="${n}">${n}</button>`).join('')}</div>
    <div class="row"><button class="btn btn-secondary" data-a="home">← Retour</button><button class="btn btn-primary" data-a="startLocal">🚀 Lancer</button></div>
  </div>`;
};
function readNames() {
  const s = localSettings();
  s.names = s.names.map((_, i) => document.getElementById('name' + i)?.value ?? s.names[i]);
  store.set('kk_local_settings', s);
  return s;
}
ACTIONS.setName = () => readNames();
ACTIONS.addName = () => { const s = readNames(); s.names.push(''); store.set('kk_local_settings', s); render(); document.getElementById('name' + (s.names.length - 1))?.focus(); };
ACTIONS.delName = d => { const s = readNames(); s.names.splice(Number(d.i), 1); store.set('kk_local_settings', s); render(); };
ACTIONS.setLocalCat = d => { const s = readNames(); s.category = d.value; store.set('kk_local_settings', s); };
ACTIONS.setLocalTotal = d => { const s = readNames(); s.total = Number(d.n); store.set('kk_local_settings', s); render(); };
ACTIONS.setLocalLevel = d => { const s = readNames(); s.level = d.level; store.set('kk_local_settings', s); render(); };
ACTIONS.startLocal = () => {
  const s = readNames();
  const g = E.newGame();
  s.names.forEach((n, i) => E.addPlayer(g, 'p' + i, n.trim() || `Joueur ${i + 1}`));
  E.startGame(g, { category: s.category, total: s.total, level: s.level || 'normal', exclude: played.all() });
  L = { g, sub: 'intro', giver: 0 };
  saveLocal(); keepAwake(true); go('local');
};

const nameOf = (g, id) => g.players.find(p => p.id === id)?.name ?? '?';
function localView() { return { ...L.g, deckLeft: L.g.deck.length }; }

SCREENS.local = () => {
  if (!L) return SCREENS.home();
  const g = L.g, gv = localView();
  const devin = esc(nameOf(g, g.devinId));
  const givers = E.clueGivers(g);

  if (g.phase === 'clues') {
    if (L.sub === 'intro') {
      return `${topline(gv, '✍️ Indices')}<div class="card center">
        <div class="big-emoji">🙈</div>
        <div class="title" style="color:var(--red)">${devin}, c'est toi le Devin !</div>
        <div class="sub" style="margin-bottom:18px">Ferme les yeux ou éloigne-toi.<br>Les autres vont écrire leurs indices chacun leur tour.</div>
        <button class="btn btn-primary wide" data-a="lStartClues">✅ ${devin} ne regarde plus</button>
        <div class="row"><button class="btn btn-secondary small" data-a="lQuit">🏠 Quitter</button></div>
      </div>`;
    }
    const giver = givers[L.giver];
    const gname = esc(giver.name);
    if (L.sub === 'pass') {
      return `${topline(gv, '✍️ Indices')}<div class="card center">
        <div class="warn">🙈 ${devin} ne doit pas regarder !</div>
        <div class="big-emoji">📱</div>
        <div class="title">Passe le téléphone à</div>
        <div class="mystery" style="margin:6px 0 18px">${gname}</div>
        <button class="btn btn-primary wide" data-a="lShowWord">👁️ Je suis ${gname}, voir le mot</button>
      </div>`;
    }
    // Écriture de l'indice
    const first = L.giver === 0;
    return `${topline(gv, `✍️ Indice ${L.giver + 1} / ${givers.length}`)}<div class="card">
      <div class="warn">🙈 ${devin} ne doit pas regarder !</div>
      <div class="word-box"><span class="label">🎯 Mot à faire deviner à ${devin}</span><div class="mystery">${esc(g.word)}</div></div>
      <label class="label" for="clueIn">💡 ${gname}, ton indice (un seul mot)</label>
      <input class="field upper" id="clueIn" data-keep="no" maxlength="30" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done" data-autofocus>
      <div class="hint">Un seul mot · pas le mot lui-même · pas de la même famille. Les indices identiques seront éliminés !</div>
      <div class="row" style="margin-top:0"><button class="btn btn-secondary small" data-a="lChange">🤷 Je ne connais pas ce mot</button>${first ? `<button class="btn btn-secondary small" data-a="lChange" data-seen="1">🚫 Déjà eu</button>` : ''}</div>
      <button class="btn btn-primary wide" style="margin-top:14px" data-a="lClue" data-needs="clueIn" disabled>${L.giver === givers.length - 1 ? '✅ Valider et comparer' : '✅ Valider, joueur suivant'}</button>
    </div>`;
  }

  if (g.phase === 'compare') {
    const list = E.viewFor(g, givers[0].id).clues;
    return `${topline(gv, '🔍 Vérification')}<div class="card">
      <div class="warn">🙈 ${devin} ne regarde toujours pas !</div>
      <div class="okbox">Les doublons sont déjà rayés. Touchez un indice pour éliminer (ou remettre) un indice trop proche d'un autre.</div>
      ${clueChips(list, { toggle: 'lToggle' })}
      <button class="btn btn-primary wide" style="margin-top:18px" data-a="lReveal">🎯 C'est bon, au tour de ${devin}</button>
    </div>`;
  }

  if (g.phase === 'guess') {
    if (L.sub !== 'guessing') {
      return `${topline(gv, '🤔 Devinette')}<div class="card center">
        <div class="big-emoji">🎭</div>
        <div class="title">Donne le téléphone à</div>
        <div class="mystery" style="margin:6px 0 18px">${devin}</div>
        <button class="btn btn-primary wide" data-a="lGuessing">👀 Je suis ${devin}, voir les indices</button>
      </div>`;
    }
    const list = E.activeClues(g).map(text => ({ text }));
    return `${topline(gv, '🤔 Devinette')}<div class="card">
      <span class="label" style="text-align:center">💡 Tes indices (${list.length})</span>
      ${clueChips(list, { names: false })}
      <div class="sep"></div>
      <label class="label" for="guessIn" style="text-align:center">${devin}, ta réponse :</label>
      <input class="field upper" id="guessIn" data-keep="no" maxlength="40" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" data-autofocus>
      <div class="row"><button class="btn btn-secondary" data-a="lSkip">⏭️ Passer</button><button class="btn btn-success" data-a="lGuess" data-needs="guessIn" disabled>✅ Valider</button></div>
      <div class="hint" style="text-align:center">Passer fait perdre 1 carte. Une mauvaise réponse en fait perdre 2.</div>
    </div>`;
  }

  if (g.phase === 'result') {
    if (g.result === 'correct') confettiOnce('L' + g.round + g.word);
    const all = E.viewFor(g, givers[0]?.id).clues;
    return `${topline(gv)}<div class="card">
      ${resultBanner(g)}
      ${g.result === 'wrong' ? `<div class="row"><button class="btn btn-secondary small" data-a="lAccept">👍 En fait c'est bon, on accepte</button></div>` : ''}
      <div class="sep"></div>
      <span class="label" style="text-align:center">Les indices</span>
      ${clueChips(all)}
      <button class="btn btn-primary wide" style="margin-top:18px" data-a="lNext">${g.deck.length ? '➡️ Carte suivante' : '🏁 Voir le score'}</button>
    </div>`;
  }

  if (g.phase === 'gameover') {
    return gameoverCard(g, `<button class="btn btn-primary wide" data-a="lReplay">🔄 Rejouer avec les mêmes joueurs</button><button class="btn btn-secondary wide" data-a="lQuit">🏠 Accueil</button>`);
  }
  return SCREENS.home();
};

function lAct(pid, a) {
  const err = E.act(L.g, pid, a);
  if (err) { toast(err); return false; }
  if (L.g.phase === 'result') played.add([L.g.word]);
  saveLocal();
  return true;
}
ACTIONS.lStartClues = () => { L.giver = 0; L.sub = 'write'; saveLocal(); render(); };
ACTIONS.lShowWord = () => { L.sub = 'write'; saveLocal(); go('local'); };
ACTIONS.lChange = d => {
  const givers = E.clueGivers(L.g);
  const old = L.g.word;
  if (!d.seen && L.giver > 0 && !confirm('Changer de mot ? Les indices déjà écrits seront effacés et on recommence avec le premier joueur.')) return;
  if (!lAct(givers[0].id, { t: 'change', seen: !!d.seen })) return;
  played.add([old]);
  // Si d'autres avaient déjà écrit, on rend le téléphone au premier joueur
  if (L.giver > 0) { L.giver = 0; L.sub = 'pass'; saveLocal(); go('local'); } else render();
};
ACTIONS.lClue = () => {
  const givers = E.clueGivers(L.g);
  if (!lAct(givers[L.giver].id, { t: 'clue', text: val('clueIn') })) return;
  if (L.g.phase === 'clues') { L.giver++; L.sub = 'pass'; saveLocal(); }
  document.activeElement?.blur();
  go('local');
};
ACTIONS.lToggle = d => { lAct(E.clueGivers(L.g)[0].id, { t: 'toggle', id: d.id }); render(); };
ACTIONS.lReveal = () => { if (lAct(E.clueGivers(L.g)[0].id, { t: 'reveal' })) { L.sub = 'handover'; saveLocal(); go('local'); } };
ACTIONS.lGuessing = () => { L.sub = 'guessing'; saveLocal(); render(); };
ACTIONS.lGuess = () => { lAct(L.g.devinId, { t: 'guess', text: val('guessIn') }); document.activeElement?.blur(); go('local'); };
ACTIONS.lSkip = () => { lAct(L.g.devinId, { t: 'skip' }); go('local'); };
ACTIONS.lAccept = () => { lAct(E.clueGivers(L.g)[0].id, { t: 'accept' }); confettiOnce('A' + L.g.round); render(); };
ACTIONS.lNext = () => { lAct(L.g.devinId, { t: 'next' }); L.sub = 'intro'; L.giver = 0; saveLocal(); go('local'); };
ACTIONS.lReplay = () => {
  const g = L.g;
  E.startGame(g, { category: g.category, total: g.total, level: g.level, exclude: played.all() });
  L.sub = 'intro'; L.giver = 0; saveLocal(); go('local');
};
ACTIONS.lQuit = () => {
  if (L.g.phase !== 'gameover' && !confirm('Quitter la partie ? Tu pourras la reprendre depuis l\'accueil.')) return;
  if (L.g.phase === 'gameover') store.del('kk_local');
  L = null; keepAwake(false); go('home');
};

// ============================================================
// MODE « CHACUN SON TÉLÉPHONE » — salle sur le serveur Cloudflare
// ============================================================
const N = { code: '', name: '', ws: null, game: null, status: 'off', retry: 0, timer: null, ping: null, leaving: false };

ACTIONS.pickMulti = () => { ui.joinOpen = false; go('multiSetup'); };

SCREENS.multiSetup = () => {
  const name = store.get('kk_name', '');
  const pre = ui.prefillCode || '';
  return `<div class="card">
    <h2>Chacun son téléphone 🌐</h2>
    <div class="sub" style="margin-bottom:16px">Un joueur crée la salle, les autres la rejoignent avec le code ou le lien.</div>
    <label class="label" for="nameIn">Ton prénom</label>
    <input class="field" id="nameIn" value="${esc(name)}" maxlength="16" placeholder="Ex : Sébastien" autocomplete="given-name" enterkeyhint="done" ${name ? '' : 'data-autofocus'}>
    ${pre || ui.joinOpen ? `
      <label class="label" for="codeIn" style="margin-top:16px">Code de la salle</label>
      <input class="field code" id="codeIn" value="${esc(pre)}" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go">
      <div class="row"><button class="btn btn-secondary" data-a="home">← Retour</button><button class="btn btn-blue" data-a="joinRoom">🔑 Rejoindre</button></div>
      ${pre ? '' : `<div class="row"><button class="btn btn-secondary small" data-a="toggleJoin">Ou créer une salle</button></div>`}
    ` : `
      <div class="stack"><button class="btn btn-primary wide" data-a="createRoom">➕ Créer une salle</button><button class="btn btn-secondary wide" data-a="toggleJoin">🔑 J'ai un code</button></div>
      <div class="row"><button class="btn btn-secondary small" data-a="home">← Retour</button></div>
    `}
  </div>`;
};
ACTIONS.toggleJoin = () => { store.set('kk_name', val('nameIn')); ui.joinOpen = !ui.joinOpen; ui.prefillCode = ''; render(); };

function askName() {
  const name = E.cleanName(val('nameIn'));
  if (!name) { toast('Entre ton prénom !'); document.getElementById('nameIn')?.focus(); return null; }
  store.set('kk_name', name);
  return name;
}

ACTIONS.createRoom = async (_, btn) => {
  const name = askName(); if (!name) return;
  btn.disabled = true; btn.textContent = 'Création…';
  try {
    const r = await fetch('/api/rooms', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erreur');
    connect(d.code, name);
  } catch (e) {
    toast(navigator.onLine ? 'Impossible de créer la salle, réessaie.' : 'Pas de réseau.');
    btn.disabled = false; btn.textContent = '➕ Créer une salle';
  }
};

ACTIONS.joinRoom = async (_, btn) => {
  const name = askName(); if (!name) return;
  const code = val('codeIn').toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { toast('Le code fait 4 lettres.'); return; }
  btn.disabled = true; btn.textContent = 'Connexion…';
  try {
    const r = await fetch(`/api/rooms/${code}`);
    if (r.status === 404) { toast('Salle introuvable. Vérifie le code.'); btn.disabled = false; btn.textContent = '🔑 Rejoindre'; return; }
    if (!r.ok) throw new Error();
    ui.prefillCode = '';
    connect(code, name);
  } catch {
    toast('Connexion impossible, réessaie.');
    btn.disabled = false; btn.textContent = '🔑 Rejoindre';
  }
};

ACTIONS.resumeSession = () => { const s = store.get('kk_session', null); if (s) connect(s.code, s.name); };
ACTIONS.dropSession = () => { store.del('kk_session'); render(); };

function connect(code, name) {
  N.code = code; N.name = name; N.leaving = false; N.game = null;
  store.set('kk_session', { code, name });
  window.history.replaceState(null, '', `?salle=${code}`);
  keepAwake(true);
  go('multi');
  openSocket();
}

function openSocket() {
  clearTimeout(N.timer); clearInterval(N.ping);
  if (N.ws) { try { N.ws.onclose = null; N.ws.close(); } catch { /* */ } }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/api/rooms/${N.code}/ws?pid=${encodeURIComponent(myId)}&name=${encodeURIComponent(N.name)}`;
  N.status = N.game ? 'reconnecting' : 'connecting';
  const ws = new WebSocket(url);
  N.ws = ws;
  ws.onopen = () => {
    N.retry = 0; N.status = 'on';
    // On donne à la salle la liste des mots déjà vus sur ce téléphone, pour qu'ils ne reviennent pas
    try { ws.send(JSON.stringify({ t: 'seen', words: played.all().slice(-1500) })); } catch { /* */ }
    N.ping = setInterval(() => { try { ws.send('ping'); } catch { /* */ } }, 20000); };
  ws.onmessage = ev => {
    if (ev.data === 'pong') return;
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'error') { toast(m.message); return; }
    if (m.type === 'state') {
      const before = N.game;
      N.game = m.game;
      const memo = `${N.game.round}|${N.game.phase === 'result' ? N.game.word : ''}|${N.game.excluded?.length || 0}`;
      if (memo !== N.memo) {
        N.memo = memo;
        if (N.game.phase === 'result' && N.game.word) played.add([N.game.word]);
        if (N.game.excluded?.length) played.add(N.game.excluded);
      }
      if (N.game.phase === 'result' && N.game.result === 'correct') confettiOnce('N' + N.game.round + N.game.word);
      if (before && before.phase === 'clues' && N.game.phase === 'clues' && before.round === N.game.round && before.word && before.word !== N.game.word) toast('Le mot a été changé : nouvel indice à écrire !');
      const phaseChanged = !before || before.phase !== N.game.phase || before.round !== N.game.round;
      if (screen === 'multi') { if (phaseChanged) window.scrollTo(0, 0); render(); }
    }
  };
  ws.onclose = ev => {
    clearInterval(N.ping);
    if (N.leaving || screen !== 'multi') return;
    if (ev.code === 1000 && ev.reason === 'salle expirée') { store.del('kk_session'); toast('La salle a expiré.'); go('home'); return; }
    N.status = 'reconnecting'; render();
    // La salle n'existe plus ? (erreur avant ouverture)
    if (!N.game && N.retry >= 2) {
      fetch(`/api/rooms/${N.code}`).then(r => { if (r.status === 404) { store.del('kk_session'); toast('Cette salle n\'existe plus.'); go('home'); } }).catch(() => {});
    }
    const delay = Math.min(10000, 800 * 2 ** N.retry++);
    N.timer = setTimeout(openSocket, delay);
  };
}
// Téléphone qui se réveille : on se reconnecte tout de suite
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (screen === 'multi' && N.code && (!N.ws || N.ws.readyState > 1)) { N.retry = 0; openSocket(); }
  if (screen === 'multi' || screen === 'local') keepAwake(true);
});
addEventListener('online', () => { if (screen === 'multi' && N.ws && N.ws.readyState > 1) { N.retry = 0; openSocket(); } });

function send(a) {
  if (N.ws && N.ws.readyState === 1) { N.ws.send(JSON.stringify(a)); return true; }
  toast('Connexion perdue, reconnexion en cours…');
  return false;
}

function leaveRoom() {
  N.leaving = true;
  try { if (N.ws && N.ws.readyState === 1) N.ws.send(JSON.stringify({ t: 'leave' })); } catch { /* */ }
  setTimeout(() => { try { N.ws?.close(); } catch { /* */ } }, 300);
  clearTimeout(N.timer); clearInterval(N.ping);
  store.del('kk_session');
  N.game = null; N.code = '';
  window.history.replaceState(null, '', location.pathname);
  keepAwake(false);
  go('home');
}

const leaveBtn = '<div class="row"><button class="btn btn-secondary small" data-a="mLeave">🚪 Quitter la salle</button></div>';

SCREENS.multi = () => {
  const g = N.game;
  const banner = N.status === 'reconnecting' ? '<div class="reconnect">📡 Connexion perdue… reconnexion en cours</div>' : '';
  if (!g) return `${banner}<div class="card center"><div class="big-emoji">🔌</div><div class="title">Connexion à la salle ${esc(N.code)}…</div>${dots}${leaveBtn}</div>`;

  const me = myId;
  const isHost = g.hostId === me, isDevin = g.devinId === me;
  const devin = esc(g.players.find(p => p.id === g.devinId)?.name ?? '?');
  const devinAway = g.players.find(p => p.id === g.devinId)?.away;
  const players = g.players;
  const givers = players.filter(p => p.id !== g.devinId && !p.away);

  if (g.phase === 'lobby') {
    const link = `${location.origin}${location.pathname}?salle=${g && N.code}`;
    return `${banner}<div class="card center">
      <span class="label">Code de la salle</span>
      <div class="room-code">${esc(N.code)}</div>
      <div class="row" style="margin-top:4px"><button class="btn btn-blue small" data-a="share" data-link="${esc(link)}">📤 Inviter (lien)</button></div>
      <div class="sep"></div>
      <span class="label">Joueurs (${players.length})</span>
      <div class="chips">${players.map(p => `<span class="chip ${p.id === g.hostId ? 'host' : ''} ${p.away ? 'away' : ''}">${p.id === g.hostId ? '👑 ' : ''}${esc(p.name)}${p.id === me ? ' (toi)' : ''}</span>`).join('')}</div>
      <div class="sep"></div>
      ${isHost ? `
        <label class="label" for="mcat" style="text-align:left">Catégorie</label>
        <select class="field" id="mcat" data-change="mSettings" style="margin-bottom:16px">${CATEGORIES.map(c => `<option ${c === g.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <span class="label" style="text-align:left">Difficulté des mots</span>
        ${levelChoices(g.level || 'normal', 'mLevel')}
        <span class="label" style="text-align:left">Nombre de cartes</span>
        <div class="choices">${E.CARD_CHOICES.map(n => `<button class="choice ${n === g.total ? 'on' : ''}" data-a="mTotal" data-n="${n}">${n}</button>`).join('')}</div>
        <button class="btn btn-primary wide" data-a="mStart" ${players.filter(p => !p.away).length < 2 ? 'disabled' : ''}>🚀 Lancer la partie</button>
        ${players.filter(p => !p.away).length < 3 ? '<div class="hint">Le jeu est plus drôle à partir de 3 joueurs.</div>' : ''}
      ` : `${dots}<div class="sub" style="margin-top:10px">En attente que ${esc(players.find(p => p.id === g.hostId)?.name ?? "l'hôte")} lance la partie…<br>Catégorie : ${esc(g.category)} · ${esc(LEVEL_LABELS[g.level] || 'Normal')} · ${g.total} cartes</div>`}
      ${leaveBtn}
    </div>`;
  }

  const progress = `<div class="chips" style="margin-top:12px">${givers.map(p => `<span class="chip ${g.submitted.includes(p.id) ? 'done' : ''}">${g.submitted.includes(p.id) ? '✓ ' : ''}${esc(p.name)}</span>`).join('')}</div>`;

  if (g.phase === 'clues') {
    if (isDevin) {
      return `${banner}${topline(g, '✍️ Indices')}<div class="card center">
        <div class="big-emoji">🙈</div><div class="title">C'est toi le Devin !</div>
        <div class="sub">Les autres écrivent leurs indices… Ne regarde pas leurs écrans !</div>
        ${progress}${leaveBtn}</div>`;
    }
    if (g.myClue) {
      return `${banner}${topline(g, '✍️ Indices')}<div class="card center">
        <div class="big-emoji">⏳</div><div class="title">Indice envoyé : ${esc(g.myClue)}</div>
        <div class="sub">On attend les autres (${g.submitted.length}/${givers.length})</div>
        ${progress}
        <div class="row"><button class="btn btn-secondary small" data-a="mUnclue">✏️ Modifier mon indice</button></div>
      </div>`;
    }
    return `${banner}${topline(g, '✍️ Ton indice')}<div class="card">
      <div class="word-box"><span class="label">🎯 Mot à faire deviner à ${devin}</span><div class="mystery">${esc(g.word)}</div></div>
      <label class="label" for="mClue">💡 Ton indice (un seul mot)</label>
      <input class="field upper" id="mClue" maxlength="30" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="send" data-autofocus>
      <div class="hint">Un seul mot · pas le mot lui-même · pas de la même famille. Ne montre pas ton indice aux autres !</div>
      <button class="btn btn-primary wide" data-a="mClue" data-needs="mClue" disabled>✅ Envoyer mon indice</button>
      <div class="row"><button class="btn btn-secondary small" data-a="mChange">🤷 Je ne connais pas ce mot</button>${g.submitted.length === 0 ? `<button class="btn btn-secondary small" data-a="mChange" data-seen="1">🚫 Déjà eu</button>` : ''}</div>
      ${progress}
    </div>`;
  }

  if (g.phase === 'compare') {
    if (isDevin) {
      return `${banner}${topline(g, '🔍 Vérification')}<div class="card center"><div class="big-emoji">🙈</div><div class="title">Pas encore !</div>
        <div class="sub">Les autres éliminent les doublons… Tes indices arrivent !</div>${dots}</div>`;
    }
    return `${banner}${topline(g, '🔍 Vérification')}<div class="card">
      <div class="okbox">Les doublons sont rayés automatiquement. Touchez un indice pour éliminer (ou remettre) un indice trop proche d'un autre.</div>
      ${clueChips(g.clues, { toggle: 'mToggle' })}
      <button class="btn btn-primary wide" style="margin-top:18px" data-a="mReveal">🎯 Montrer les indices à ${devin}</button>
    </div>`;
  }

  if (g.phase === 'guess') {
    const canAnswer = isDevin || devinAway;
    const list = isDevin ? g.clues : g.clues.filter(c => !c.auto && !c.manual);
    return `${banner}${topline(g, '🤔 Devinette')}<div class="card">
      <span class="label" style="text-align:center">💡 ${isDevin ? 'Tes indices' : `Indices montrés à ${devin}`} (${list.length})</span>
      ${clueChips(list, { names: !isDevin })}
      <div class="sep"></div>
      ${canAnswer ? `
        ${!isDevin ? `<div class="hint">${devin} s'est déconnecté : vous pouvez répondre à sa place.</div>` : ''}
        <label class="label" for="mGuess" style="text-align:center">Ta réponse :</label>
        <input class="field upper" id="mGuess" maxlength="40" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" data-autofocus>
        <div class="row"><button class="btn btn-secondary" data-a="mSkip">⏭️ Passer</button><button class="btn btn-success" data-a="mGuess" data-needs="mGuess" disabled>✅ Valider</button></div>
        <div class="hint" style="text-align:center">Passer fait perdre 1 carte. Une mauvaise réponse en fait perdre 2.</div>
      ` : `<div class="sub" style="text-align:center">${dots}<br>${devin} réfléchit…</div>`}
    </div>`;
  }

  if (g.phase === 'result') {
    return `${banner}${topline(g)}<div class="card">
      ${resultBanner(g)}
      ${g.result === 'wrong' && !isDevin ? `<div class="row"><button class="btn btn-secondary small" data-a="mAccept">👍 En fait c'est bon, on accepte</button></div>` : ''}
      <div class="sep"></div>
      <span class="label" style="text-align:center">Les indices</span>
      ${clueChips(g.clues)}
      <button class="btn btn-primary wide" style="margin-top:18px" data-a="mNext">${g.deckLeft ? '➡️ Carte suivante' : '🏁 Voir le score'}</button>
    </div>`;
  }

  if (g.phase === 'gameover') {
    return banner + gameoverCard(g, `${isHost ? '<button class="btn btn-primary wide" data-a="mLobby">🔄 Nouvelle partie</button>' : `<div class="sub" style="text-align:center">${esc(players.find(p => p.id === g.hostId)?.name ?? "L'hôte")} peut relancer une partie.</div>`}
      <button class="btn btn-secondary wide" data-a="mLeave">🏠 Quitter la salle</button>`);
  }
  return SCREENS.home();
};

ACTIONS.share = async d => {
  const text = `On joue à Kif-Kif ? Rejoins la salle ${N.code} :`;
  try {
    if (navigator.share) { await navigator.share({ title: 'Kif-Kif', text, url: d.link }); return; }
    await navigator.clipboard.writeText(d.link); toast('Lien copié !');
  } catch { /* partage annulé */ }
};
ACTIONS.mSettings = d => send({ t: 'settings', category: d.value });
ACTIONS.mTotal = d => send({ t: 'settings', total: Number(d.n) });
ACTIONS.mLevel = d => send({ t: 'settings', level: d.level });
ACTIONS.mStart = () => send({ t: 'start', exclude: played.all() });
ACTIONS.mClue = () => { if (send({ t: 'clue', text: val('mClue') })) document.activeElement?.blur(); };
ACTIONS.mUnclue = () => send({ t: 'unclue' });
ACTIONS.mChange = d => {
  if (!d.seen && N.game?.submitted.length && !confirm('Changer de mot ? Les indices déjà envoyés seront effacés pour tout le monde.')) return;
  send({ t: 'change', seen: !!d.seen });
};
ACTIONS.mToggle = d => send({ t: 'toggle', id: d.id });
ACTIONS.mReveal = () => send({ t: 'reveal' });
ACTIONS.mGuess = () => { if (send({ t: 'guess', text: val('mGuess') })) document.activeElement?.blur(); };
ACTIONS.mSkip = () => send({ t: 'skip' });
ACTIONS.mAccept = () => send({ t: 'accept' });
ACTIONS.mNext = () => send({ t: 'next' });
ACTIONS.mLobby = () => send({ t: 'lobby' });
ACTIONS.mLeave = () => {
  const playing = N.game && !['lobby', 'gameover'].includes(N.game.phase);
  if (playing && !confirm('Quitter la salle ? La partie continuera sans toi.')) return;
  leaveRoom();
};

// ============================================================
// Démarrage
// ============================================================
const params = new URLSearchParams(location.search);
const codeParam = (params.get('salle') || '').toUpperCase();
const session = store.get('kk_session', null);

if (/^[A-Z]{4}$/.test(codeParam)) {
  if (session && session.code === codeParam) connect(session.code, session.name);
  else { ui.prefillCode = codeParam; ui.joinOpen = true; go('multiSetup'); }
} else {
  go('home');
}

if ('serviceWorker' in navigator) {
  // Une nouvelle version vient d'arriver : on recharge pour l'afficher,
  // mais seulement sur l'accueil (jamais en pleine partie) ; sinon ce sera à la prochaine ouverture.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading || screen !== 'home') return;
    reloading = true;
    location.reload();
  });
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
