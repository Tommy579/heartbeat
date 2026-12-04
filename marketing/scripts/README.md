# Scripts Marketing CLI — Heartbeat

Outils CLI autonomes en **Node.js >= 22 (ESM)**, sans aucune dépendance externe (`node:*` uniquement), destinés à industrialiser la préparation, la publication et l'audit du lancement **Heartbeat v1.0.0**.

**Cibles principales :**
- **Web App (Prod) :** `https://heartbeat-web-production.up.railway.app`
- **Checkout Polar (Pro — 9 EUR/mois) :** `https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA`

---

## Prérequis & Conventions

- **Runtime :** Node.js `>= 22.0.0` (`node -v`).
- **Dépendances :** 0 paquet npm requis (utilise uniquement les modules natifs `node:fs`, `node:path`, `node:url`, etc.).
- **Conventions communes :**
  - `--help` / `-h` : affiche l'aide détaillée et les options.
  - `--dry-run` : exécute le script en simulation sans modifier de fichiers sur disque.
  - `--format markdown|json` : sortie lisible humaine (Markdown) ou exploitable par pipeline (JSON).

---

## 1. `utm-builder.mjs` — Générateur d'URLs UTM

Génère des URLs UTM propres et normalisées pour la Web App et le checkout Polar.sh sur les 6 canaux de lancement (`producthunt`, `r_saas`, `r_selfhosted`, `showhn`, `outreach`, `github`), avec export Markdown/JSON et journalisation locale optionnelle en JSONL.

### Options principales
- `-c, --channel <liste>` : canaux séparés par des virgules ou répétés (défaut : tous les canaux).
- `-t, --target <all|web|polar>` : cible de génération (défaut : `all`).
- `-p, --path <route>` : route web ciblée sur l'app (défaut : `/`).
- `--campaign <nom>` : valeur `utm_campaign` (défaut : `launch_v1`).
- `--content <valeur>` / `--term <valeur>` : surcharge `utm_content` ou ajoute `utm_term`.
- `-f, --format <markdown|md|json>` : format de sortie (défaut : `markdown`).
- `-o, --output <fichier>` : écrit le résultat dans un fichier.
- `--log [fichier]` : ajoute une entrée dans un journal JSONL (défaut : `marketing/scripts/logs/utm-history.jsonl`).
- `--dry-run` : affiche le rendu sans écrire `--output` ni `--log`.

### Exemples CLI concrets

```bash
# Prévisualiser tous les liens UTM (web + Polar) sur les 6 canaux sans rien écrire
node marketing/scripts/utm-builder.mjs --dry-run

# Générer les liens Show HN et Product Hunt pour le jour J avec journalisation
node marketing/scripts/utm-builder.mjs \
  --channel producthunt,showhn \
  --campaign launch_j0 \
  --log

# Exporter uniquement les liens Reddit vers /pricing en JSON
node marketing/scripts/utm-builder.mjs \
  -c r_saas -c r_selfhosted \
  -t web \
  -p /pricing \
  -f json \
  -o marketing/scripts/logs/reddit-utm.json

# Générer un lien Polar direct pour l'outreach batch 3
node marketing/scripts/utm-builder.mjs \
  --channel outreach \
  --target polar \
  --campaign outreach_batch3 \
  --content dm_cron_pain
```

---

## 2. `community-watch.mjs` — Veille Communautaire Organique

Surveille les discussions publiques pertinentes (Hacker News / Algolia API, Reddit JSON public, GitHub Search) autour des signaux d'intention (*cron failed silently*, *dead man's switch*, *self-hosted uptime monitoring*, *alert fatigue / flapping*) afin d'alimenter les réponses techniques et l'outreach ciblé.

### Options principales
- `-s, --source <hn,reddit,github>` : plateformes à interroger (défaut : `hn,reddit`).
- `-q, --query <mots-clés>` : requête personnalisée (remplace les requêtes par défaut).
- `--subreddits <liste>` : subreddits ciblés (défaut : `selfhosted,SaaS,SideProject,devops`).
- `--since-hours <n>` : fenêtre temporelle en heures (défaut : `48`).
- `--limit <n>` : nombre maximal de résultats par source (défaut : `15`).
- `-f, --format <markdown|json>` : format de sortie.
- `--dry-run` : affiche les requêtes planifiées sans appel réseau externe.

### Exemples CLI concrets

```bash
# Vérifier les requêtes de veille sans appel réseau
node marketing/scripts/community-watch.mjs --dry-run

# Chercher des discussions récentes (< 24h) sur HN et Reddit autour du monitoring de crons
node marketing/scripts/community-watch.mjs \
  --source hn,reddit \
  --query "cron monitoring OR dead man switch" \
  --since-hours 24 \
  --format markdown

# Exporter en JSON les signaux sur r/selfhosted et r/devops
node marketing/scripts/community-watch.mjs \
  --source reddit \
  --subreddits selfhosted,devops \
  --limit 20 \
  --format json \
  --output marketing/scripts/logs/watch-reddit.json
```

---

## 3. `content-formatter.mjs` — Formatage Multi-Canaux des Brouillons

Adapte un brouillon Markdown source aux contraintes éditoriales de chaque canal (`producthunt`, `showhn`, `r_saas`, `r_selfhosted`, `x`, `outreach`) : respect des limites de caractères (ex. titre Show HN <= 80 car., tagline PH <= 60 car., thread X <= 280 car./post), nettoyage du formatage non supporté et injection optionnelle des liens UTM générés.

### Options principales
- `-i, --input <fichier>` : fichier brouillon Markdown en entrée.
- `-c, --channel <canal>` : canal cible (`producthunt`, `showhn`, `r_saas`, `r_selfhosted`, `x`, `outreach`).
- `--campaign <nom>` : campagne UTM à injecter dans les CTA (défaut : `launch_v1`).
- `--strict` : échoue (code de sortie `1`) si une contrainte de longueur ou de ton est dépassée.
- `-f, --format <markdown|json>` : format de sortie.
- `-o, --output <fichier>` : fichier de sortie formaté.
- `--dry-run` : valide et prévisualise la transformation sans écrire de fichier.

### Exemples CLI concrets

```bash
# Valider la longueur d'un post Show HN sans écrire de fichier
node marketing/scripts/content-formatter.mjs \
  --input marketing/drafts/showhn.md \
  --channel showhn \
  --strict \
  --dry-run

# Formater un post Reddit r/selfhosted avec liens UTM de lancement
node marketing/scripts/content-formatter.mjs \
  --input marketing/drafts/reddit-selfhosted.md \
  --channel r_selfhosted \
  --campaign launch_j0 \
  --output marketing/scripts/logs/r_selfhosted-ready.md

# Découper un texte en thread X/Twitter et exporter le JSON
node marketing/scripts/content-formatter.mjs \
  --input marketing/drafts/x-thread.md \
  --channel x \
  --format json
```

---

## 4. `seo-cta-audit.mjs` — Audit SEO, Métadonnées & Conversion CTA

Audite la landing page en production (`https://heartbeat-web-production.up.railway.app`), les fichiers sources locaux (`src/`, `README.md`) ou les brouillons marketing pour vérifier : présence des balises SEO (`<title>`, `meta description`, `canonical`, Open Graph), hiérarchie `H1`, accessibilité des CTA Free/Pro, validité du lien checkout Polar.sh et cohérence des paramètres UTM.

### Options principales
- `-u, --url <url>` : URL HTTP(S) à auditer (défaut : `https://heartbeat-web-production.up.railway.app`).
- `-p, --path <dossier|fichier>` : audit statique local (`README.md`, `src/pages/`, `marketing/`).
- `--check-links` : vérifie le statut HTTP des CTA et du lien checkout Polar.sh.
- `-f, --format <markdown|json>` : format du rapport d'audit.
- `-o, --output <fichier>` : sauvegarde le rapport d'audit.
- `--dry-run` : affiche le plan d'audit et les contrôles exécutés sans requête réseau ni écriture.

### Exemples CLI concrets

```bash
# Simuler l'audit SEO/CTA complet sans requête réseau
node marketing/scripts/seo-cta-audit.mjs --dry-run

# Auditer la landing page en production et vérifier les CTA + lien Polar.sh
node marketing/scripts/seo-cta-audit.mjs \
  --url https://heartbeat-web-production.up.railway.app \
  --check-links \
  --format markdown

# Auditer le README et les pages locales Astro avant release
node marketing/scripts/seo-cta-audit.mjs \
  --path README.md \
  --format json \
  --output marketing/scripts/logs/seo-audit.json
```

---

## Vérification rapide (Syntaxe & Dry-Run)

```bash
node --check marketing/scripts/utm-builder.mjs
node marketing/scripts/utm-builder.mjs --help
node marketing/scripts/utm-builder.mjs --dry-run
```
