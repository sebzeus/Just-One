# Jeux S3B Labs — Kif-Kif

En ligne : https://jeux.s3blabs.com (menu) et https://jeux.s3blabs.com/kifkif/ (le jeu).

- `public/index.html` : le menu des jeux.
- `public/kifkif/` : le jeu (fonctionne sans réseau en mode « un téléphone »).
  - `engine.js` : les règles, partagées avec le serveur ; `words.js` : la liste de mots.
- `src/index.js` : serveur Cloudflare (salles multijoueur, une « salle » temps réel par code, effacée après 6 h sans activité).
- `index.html` à la racine : l'ancienne version (GitHub Pages + Firebase), conservée pour mémoire.

## Commandes
```bash
npm install
npm test                                              # règles du jeu
npm run dev                                           # en local sur http://localhost:8790
BASE=http://localhost:8790 node scripts/test-multi.mjs   # 4 téléphones simulés
npm run deploy                                        # mise en ligne
BASE=https://jeux.s3blabs.com node scripts/test-multi.mjs
```

**Avant chaque mise en ligne d'un changement du jeu**, augmenter `VERSION` dans `public/kifkif/sw.js`
(`kifkif-1` → `kifkif-2`…), sinon les téléphones gardent l'ancienne version en cache.
