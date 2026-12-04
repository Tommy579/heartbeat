# Product Hunt Launch Day Playbook — Heartbeat

- **Produit** : Heartbeat — Monitoring simple de cron jobs, scripts, workers et tâches planifiées
- **URL de production** : `https://heartbeat-web-production.up.railway.app`
- **Offre Pro** : 9 EUR / mois via Polar.sh
- **Fuseau de référence** : Product Hunt réinitialise à `00:01 PT` (`09:01 CET` en hiver / `08:01 CEST` en été). Toutes les heures ci-dessous sont exprimées en relatif (`H-24` à `H+48`, `H0 = 00:01 PT`).

---

## 1. Checklist horaire de H-24 à H+48

### Phase Préparation (`H-24` à `H-1`)

- **`H-24` — Gel technique & Smoke Test prod**
  - Geler les déploiements sur Railway (`web` et `worker`) sauf correctif critique.
  - Vérifier `/api/health`, la création d'un monitor de test, l'envoi d'un ping et la réception d'une alerte (email / webhook / Discord).
  - Vérifier le tunnel de checkout Polar.sh pour le plan Pro à `9 EUR/mois` (page tarifaire, redirection, activation du quota Pro).
- **`H-18` — Pré-chargement Product Hunt**
  - Programmer ou mettre en brouillon le lancement sur Product Hunt pour `00:01 PT`.
  - Vérifier : nom, tagline, 3 topics, galerie d'images / vidéo démo, lien exact `https://heartbeat-web-production.up.railway.app/?utm_source=producthunt&utm_medium=launch`.
  - Préparer le **Maker Comment** dans un éditeur texte pour copier-coller instantané à `H0`.
- **`H-12` — Vérification des assets et pages clés**
  - Relire la landing page : proposition de valeur claire en moins de 5 secondes, démo/CTA fonctionnel, aucune faute ni lien cassé.
  - Tester le flow d'inscription depuis zéro en navigation privée jusqu'au premier ping reçu.
  - Préparer un bloc-notes avec les réponses types FAQ (différence vs UptimeRobot/Healthchecks, sécurité, RGPD, facturation Polar.sh, roadmap).
- **`H-4` — Pré-briefing des soutiens proches**
  - Prévenir un cercle restreint de proches/bêta-testeurs que la page sera en ligne à `00:01 PT`, en partageant uniquement le créneau et en demandant des retours honnêtes (jamais d'upvote).
- **`H-1` — Mise en poste**
  - Ouvrir les onglets : Dashboard Product Hunt, Railway logs/metrics, Polar.sh dashboard, boîte mail support, comptes X/LinkedIn.
  - Vérifier une dernière fois la latence et l'absence d'incident ouvert sur Heartbeat.

### Phase Lancement & Propulsion (`H0` à `H+12`)

- **`H0` (`00:01 PT`) — Mise en ligne & Maker Comment**
  - Confirmer que le listing est bien publié et accessible publiquement.
  - Publier le **Maker Comment** dans les **5 premières minutes** (contexte du problème des cron jobs silencieux, fonctionnement en 1 curl, lien vers l'essai gratuit et l'offre Pro à 9 EUR/mois).
  - Récupérer l'URL canonique du post Product Hunt.
- **`H+0h15` — Première vague d'annonce (X/Twitter & Indie Hackers)**
  - Publier le post d'annonce sur X/Twitter avec capture/vidéo démo et lien direct vers la page Product Hunt.
  - Répondre immédiatement aux éventuels premiers commentaires précoces.
- **`H+1` à `H+3` — Réseau direct & premiers retours**
  - Envoyer les DM personnalisés aux contacts directs (utilisateurs actuels, pairs devs, fondateurs) pour recueillir leur avis sur le produit et le positionnement.
  - Surveiller les inscriptions entrantes et vérifier qu'aucun webhook Polar.sh ou notification outbox ne reste bloqué.
- **`H+4` à `H+6` — Pic Europe / Matinée côte Est US**
  - Publier le post LinkedIn orienté retour d'expérience technique (« pourquoi les cron jobs cassent en silence »).
  - Partager dans 2 à 3 communautés indie / Discord / Slack pertinentes (dans les canaux `#show-and-tell` ou `#launches` autorisés).
  - Répondre à 100 % des commentaires Product Hunt en moins de 15 minutes.
- **`H+8` à `H+10` — Relance d'après-midi & Micro-itération UX**
  - Analyser les questions récurrentes des commentaires : ajouter les précisions manquantes dans la FAQ de la landing ou répondre par un mini-exemple de code.
  - Publier une mise à jour intermédiaire sur X/Twitter (leçon apprise, retour utilisateur marquant ou mini-démo d'un cas d'usage).
- **`H+12` — Bilan mi-parcours**
  - Vérifier les métriques : trafic referral Product Hunt, taux d'inscription, premiers monitors créés, conversions Polar.sh Pro (9 EUR/mois).
  - Vérifier la charge CPU/RAM sur Railway et la file d'attente du worker.

### Phase Consolidation (`H+13` à `H+24`)

- **`H+13` à `H+18` — Fenêtre côte Ouest US**
  - Rester actif pour répondre aux commentaires nord-américains dans la foulée.
  - Publier un court thread ou reply sur X mettant en avant un cas concret (ex. backup nocturne raté, webhook de paiement, job de facturation).
- **`H+20` à `H+23` — Dernière ligne droite**
  - Remercier publiquement les commentateurs et utilisateurs qui ont testé l'outil dans la journée.
  - Partager un bilan transparent de fin de journée (« build in public ») sans sollicitation artificielle.
- **`H+24` (`00:01 PT` J+1) — Clôture du classement du jour**
  - Enregistrer le classement final, le nombre de commentaires, les inscriptions et le MRR généré.
  - Continuer à répondre aux commentaires tardifs sous 1 heure.

### Phase Post-Lancement (`H+25` à `H+48`)

- **`H+26` à `H+30` — Remerciements & Suivi onboarding**
  - Répondre aux derniers messages Product Hunt, DM et emails de feedback.
  - Envoyer un message de bienvenue/suivi utile aux nouveaux inscrits qui n'ont pas encore envoyé leur premier ping.
- **`H+36` — Rétrospective & Triage produit**
  - Compiler toutes les demandes de fonctionnalités et frictions relevées pendant le lancement dans une liste priorisée.
  - Publier un post récapitulatif transparent sur X et LinkedIn (chiffres réels, retours clés, prochaines étapes).
- **`H+48` — Clôture de l'opération lancement**
  - Corriger les petits bugs UX remontés durant les 48 h et remercier les contributeurs concernés.
  - Mettre à jour la landing page si le lancement a apporté des preuves sociales ou des retours majeurs.

---

## 2. Modèles de messages d'activation éthiques (sans demande d'upvote directe)

> **Règle Product Hunt** : ne jamais demander d'upvote (« upvotez-nous », « soutenez avec un vote ») ni envoyer de lien avec incitation au vote. Toujours inviter à **découvrir, tester et donner un avis sincère**.

### A. X / Twitter (Post principal de lancement)

```text
Après avoir découvert trop tard qu'un cron job de backup tournait dans le vide depuis 4 jours, j'ai construit Heartbeat.

L'idée : un simple appel HTTP à la fin de votre script. Si le ping n'arrive pas à l'heure prévue, vous recevez une alerte immédiate.

On est sur Product Hunt aujourd'hui pour recueillir vos retours techniques :
👉 [LIEN_PRODUCT_HUNT]

Test gratuit en ligne ici : https://heartbeat-web-production.up.railway.app
Preneur de vos avis sur la simplicité du setup !
```

### B. X / Twitter (Post mi-journée « Build in public »)

```text
Lancement de Heartbeat en cours sur Product Hunt.

Ce qui revient le plus dans les premiers retours : le besoin d'un monitoring de cron sans usine à gaz ni facture à 3 chiffres (offre Pro à 9 €/mois via Polar).

Si vous gérez des workers, sauvegardes ou tâches planifiées, curieux de savoir ce qui manque dans votre stack actuelle :
👉 [LIEN_PRODUCT_HUNT]
```

### C. LinkedIn (Post narratif orienté problème & feedback)

```text
Un site web qui tombe, ça se voit en 30 secondes.
Un cron job de facturation ou de sauvegarde qui cesse silencieusement de tourner, ça se découvre parfois 2 semaines plus tard.

C'est exactement pour éviter ces pannes silencieuses que j'ai développé Heartbeat :
• Vous ajoutez une URL de ping à la fin de votre cron, worker ou script
• Vous définissez la fréquence attendue et la marge de tolérance
• En cas de retard ou d'absence de signal, Heartbeat ouvre un incident et vous alerte

Aujourd'hui, Heartbeat est présenté sur Product Hunt :
[LIEN_PRODUCT_HUNT]

Démo live : https://heartbeat-web-production.up.railway.app (plan gratuit pour démarrer, Pro à 9 €/mois).

Si vous maintenez des tâches planifiées en prod, votre regard critique sur le produit et le positionnement m'intéresse énormément en commentaire.
```

### D. Communautés Indie / Discord / Slack (canaux `#show-and-tell` / `#launches`)

```text
Salut la team 👋

Je partage avec vous le lancement de **Heartbeat** aujourd'hui sur Product Hunt : un outil minimaliste de monitoring de cron jobs, workers et tâches planifiées (dead man's switch).

🔗 Page Product Hunt : [LIEN_PRODUCT_HUNT]
🌐 App en prod : https://heartbeat-web-production.up.railway.app
💳 Modèle : tier gratuit + Pro à 9 €/mois via Polar.sh

J'aimerais surtout avoir vos retours sans filtre sur :
1. La clarté de la landing page
2. L'onboarding jusqu'au premier ping
3. Ce qui vous ferait remplacer votre setup actuel (ou au contraire ce qui bloque)

Merci d'avance pour vos retours !
```

### E. DM contacts directs (pairs devs, bêta-testeurs, connaissances)

**Variante 1 — Contact technique / développeur :**
```text
Salut [Prénom], j'espère que tu vas bien !
Je lance aujourd'hui Heartbeat sur Product Hunt — c'est le petit SaaS de monitoring de cron jobs et workers dont je t'avais parlé : [LIEN_PRODUCT_HUNT]

Si tu as 2 minutes entre deux tâches, j'aimerais vraiment ton avis honnête en commentaire (sur l'UX, le pricing à 9 €/mois ou un cas d'usage qui te manque). Merci beaucoup !
```

**Variante 2 — Utilisateur existant / bêta-testeur :**
```text
Salut [Prénom], merci encore pour tes retours pendant les tests de Heartbeat !
Le produit est en ligne sur Product Hunt aujourd'hui : [LIEN_PRODUCT_HUNT]

Si tu as l'occasion de partager ton retour d'expérience réel en commentaire sur la façon dont tu l'utilises, ça aidera énormément les autres makers à comprendre à quoi ça sert en vrai. À très vite !
```

---

## 3. Protocole de réponse aux commentaires (24 premières heures)

### Objectifs de SLA & Posture
- **Délai cible** : `< 15 minutes` entre `H0` et `H+14`, `< 45 minutes` sur les plages creuses.
- **Ton** : direct, reconnaissant, technique sans jargon inutile, transparent sur les limites actuelles.
- **Règle d'or** : toujours répondre avec de la substance (jamais un simple « Thanks! ») et terminer si pertinent par une question ouverte pour nourrir la conversation.

### Workflow en 4 étapes pour chaque commentaire
1. **Accuser réception & personnaliser** : citer le prénom ou le point précis soulevé par la personne.
2. **Répondre factuellement** : confirmer si la fonctionnalité existe déjà, expliquer le choix technique (ou le pricing `9 EUR/mois` via Polar.sh), ou reconnaître honnêtement un manque.
3. **Apporter une action concrète** : lien vers la doc/landing (`https://heartbeat-web-production.up.railway.app`) ou ajout explicite à la roadmap court terme.
4. **Relancer brièvement** : poser une question courte sur son cas d'usage (ex. fréquence des crons, canaux d'alerte préférés).

### Matrice de réponses rapides par type de commentaire

| Type de commentaire | Ligne de conduite | Trame de réponse |
| :--- | :--- | :--- |
| **Félicitations simples** | Remercier + demander quel type de jobs la personne surveille. | « Merci [Prénom] ! Par curiosité, quel type de tâches planifiées ou workers te donnent le plus de sueurs froides en prod ? » |
| **Comparaison concurrents** *(Healthchecks, Cronitor, UptimeRobot)* | Valoriser les alternatives, puis clarifier le positionnement ciblé de Heartbeat. | « Excellents outils ! On a voulu garder Heartbeat ultra-léger : configuration d'un monitor en une ligne curl, interface lisible sans bruit, et un tarif Pro fixe à 9 €/mois sans surprise par siège. Qu'est-ce qui est le plus important pour toi dans un outil comme celui-ci ? » |
| **Question technique** *(grace period, fuseaux, intégrations, latence)* | Répondre précisément avec les capacités actuelles et le comportement réel en prod. | « Très bonne question : tu peux définir la période attendue + une fenêtre de grâce avant déclenchement d'incident. En cas de retard, le worker passe le monitor en LATE puis DOWN et déclenche les notifications. Tu utilises plutôt Slack, Discord, email ou webhooks custom ? » |
| **Question pricing / Polar.sh** | Expliquer la simplicité du palier Pro à 9 EUR/mois et l'absence de frais cachés. | « L'objectif était de rester accessible aux indie hackers et petites équipes : plan gratuit pour tester en prod, et offre Pro à 9 €/mois gérée via Polar.sh (facturation et portail client inclus). Est-ce que ce palier correspond à ton volume de crons ? » |
| **Demande de fonctionnalité absente** | Ne pas survendre ; noter publiquement et évaluer l'impact. | « C'est noté dans le backlog ! Ce n'est pas encore dispo aujourd'hui, mais c'est exactement le genre de retour qu'on veut prioriser après le lancement. Comment gères-tu ce besoin actuellement ? » |
| **Bug / Friction UX signalée** | Remercier vivement, reproduire tout de suite, confirmer le correctif dès déploiement. | « Merci beaucoup d'avoir pris le temps de signaler ça, je regarde tout de suite côté prod et je reviens vers toi dès que c'est corrigé ! » |

### Gestion des commentaires critiques ou sceptiques
- Ne jamais être sur la défensive.
- Valider l'objection si elle est fondée (« Tu as raison, cette partie de l'onboarding mérite d'être simplifiée »).
- Transformer la critique en amélioration concrète documentée dans les heures qui suivent.
