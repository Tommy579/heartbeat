# Heartbeat — Templates de Cold Outreach (Email, DM & Relance J+4)

Templates personnalisables pour l'acquisition outbound autour de **Heartbeat** (monitoring de tâches cron, jobs planifiés, workers et webhooks avec alerting instantané).

---

## Variables de personnalisation

| Variable | Description | Exemple |
| :--- | :--- | :--- |
| `{{first_name}}` | Prénom du destinataire | `Alex` |
| `{{project}}` | Nom de la newsletter, chaîne, blog ou produit | `Console.dev` |
| `{{pain_point}}` | Point de friction identifié chez la cible | `un cron de facturation qui échoue silencieusement` |

**Lien principal à utiliser (avec tracking UTM) :**
`https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email`

**Offre découverte :** Plan **Pro à 9 EUR/mois** (alertes multi-canaux, historique étendu, monitors haute fréquence et gestion d'incidents).

---

## 1. Newsletters Dev / DevOps / SaaS (TLDR, Console.dev, Pointer, etc.)

### 1A. Email initial (Angle curation / outil pragmatique)

**Objet :** Outil DevOps minimaliste pour {{project}} : surveiller les crons silencieux

Bonjour {{first_name}},

Je lis régulièrement {{project}} et j'apprécie particulièrement votre sélection d'outils concrets pour les équipes techniques.

Nous venons de lancer **Heartbeat**, un moniteur léger conçu pour éviter {{pain_point}} : un simple appel HTTP en fin de script suffit pour détecter les jobs qui ne tournent plus, prennent du retard ou échouent en silence, avec alertes immédiates.

Le produit est déjà en ligne avec un tier gratuit et une **offre découverte Pro à 9 EUR/mois** pour les équipes qui veulent des contrôles rapprochés et le suivi d'incidents.

Vous pouvez jeter un œil directement ici :
https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

Si cela correspond à la ligne éditoriale de {{project}}, je serais ravi de vous partager un accès Pro ou quelques métriques techniques pour un prochain numéro.

Bien à vous,
Tom — Fondateur de Heartbeat

---

### 1B. DM (X / LinkedIn)

Salut {{first_name}}, bravo pour les derniers numéros de {{project}}. On vient de sortir **Heartbeat** pour régler un classique sous-estimé : {{pain_point}}. Zéro SDK lourd, un ping HTTP et une alerte dès qu'un job manque à l'appel, avec une offre découverte **Pro à 9 EUR/mois**. Curieux d'avoir ton avis pour une éventuelle mention dans {{project}} : https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

---

### 1C. Relance J+4 (Email ou DM)

**Objet :** Re: Outil DevOps minimaliste pour {{project}}

Bonjour {{first_name}},

Je me permets une courte relance au cas où mon message précédent se soit perdu sous la pile d'envois de la semaine.

Si vous préparez une rubrique outils/infra dans {{project}}, **Heartbeat** répond directement à {{pain_point}} en moins de deux minutes de setup, avec notre **offre découverte Pro à 9 EUR/mois** :
https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

Un simple « pas pour cette fois » suffit si le timing n'est pas le bon. Merci d'avance !

Tom

---

## 2. Créateurs YouTube & Blogueurs Self-Hosted / Homelab

### 2A. Email initial (Angle tutoriel / vidéo pratique)

**Objet :** Idée vidéo / article pour {{project}} : détecter les crons & backups HS

Bonjour {{first_name}},

J'ai vu votre contenu récent sur {{project}} — très clair sur la partie automatisation et maintenance serveur.

Beaucoup de lecteurs en homelab ou self-hosted rencontrent le même piège : {{pain_point}} (backup nocturne bloqué, renouvellement SSL raté, script de sync coupé sans erreur visible).

J'ai développé **Heartbeat** pour régler ça proprement : un check heartbeat ultra-simple à brancher sur n'importe quel cron Docker, script bash ou worker. Si le ping n'arrive pas dans la fenêtre prévue, l'alerte part tout de suite.

On propose une **offre découverte Pro à 9 EUR/mois** (et je peux bien sûr vous ouvrir un compte Pro offert pour tester en vidéo/article). Lien vers l'app :
https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

Est-ce qu'un test ou un comparatif autour du monitoring de crons pourrait intéresser l'audience de {{project}} ?

À bientôt,
Tom

---

### 2B. DM (X / Discord / YouTube / LinkedIn)

Salut {{first_name}}, super boulot sur {{project}} ! Petite idée de sujet qui parle à tout le monde en homelab : éviter {{pain_point}} quand un script silencieux plante. On a lancé **Heartbeat** (ping cron en 1 ligne + alertes) avec une offre découverte **Pro à 9 EUR/mois**. Je peux te filer un accès complet si tu veux le tester pour {{project}} : https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

---

### 2C. Relance J+4 (Email ou DM)

**Objet :** Re: Idée vidéo / article pour {{project}}

Salut {{first_name}},

Petite relance rapide concernant **Heartbeat** et le sujet autour de {{pain_point}}.

Si tu veux un outil simple à montrer dans un prochain épisode ou billet sur {{project}}, je peux te préparer un compte de démo pré-configuré (notre offre découverte **Pro est à 9 EUR/mois**) :
https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

Dis-moi simplement si ça vaut le coup qu'on en reparle.

Tom

---

## 3. Fondateurs Indie / Micro-SaaS / Agences (crons de facturation, backups, syncs)

### 3A. Email initial (Angle ROI / tranquillité d'esprit en production)

**Objet :** Vos crons de prod sur {{project}} vous préviennent-ils s'ils ne tournent plus ?

Bonjour {{first_name}},

En suivant l'évolution de {{project}}, je sais à quel point les automatisations critiques (facturation, exports clients, sauvegardes) tournent en arrière-plan sans qu'on y pense — jusqu'au jour où survient {{pain_point}}.

Les outils d'uptime classiques vérifient si votre site répond, mais pas si votre job de 3h du matin s'est réellement exécuté. **Heartbeat** comble exactement ce trou : vous appelez une URL dédiée à la fin de chaque tâche planifiée, et vous êtes immédiatement prévenu en cas de retard, d'oubli ou d'échec.

Nous proposons en ce moment une **offre découverte Pro à 9 EUR/mois** pour couvrir l'ensemble de vos jobs et backups critiques sans gonfler votre facture infra :
https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

Cela prend littéralement 60 secondes à brancher sur un premier cron. Souhaitez-vous que je vous aide à configurer votre premier monitor sur {{project}} ?

Cordialement,
Tom — Heartbeat

---

### 3B. DM (X / LinkedIn)

Hello {{first_name}}, félicitations pour {{project}} ! Question rapide : comment vous savez aujourd'hui si un cron de facturation ou un backup ne s'est pas lancé ? On a créé **Heartbeat** exactement pour éviter {{pain_point}}. Setup en 1 ligne curl, et offre découverte **Pro à 9 EUR/mois** ici : https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

---

### 3C. Relance J+4 (Email ou DM)

**Objet :** Re: Vos crons de prod sur {{project}}

Bonjour {{first_name}},

Je remonte ce message une dernière fois : avec {{project}}, le coût d'un {{pain_point}} passé inaperçu dépasse vite quelques heures de support ou de rattrapage manuel.

Pour sécuriser vos crons de facturation et sauvegardes en moins d'une minute, l'**offre découverte Pro à 9 EUR/mois** est accessible directement ici :
https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email

Si vous avez déjà une solution en place qui vous convient, aucun souci et bonne continuation sur {{project}} !

Tom

---

## Checklist avant envoi

1. Remplacer `{{first_name}}`, `{{project}}` et `{{pain_point}}` par des éléments vérifiés (dernier numéro publié, stack réelle, cas d'usage concret).
2. Conserver le lien UTM `https://heartbeat-web-production.up.railway.app?utm_source=outreach&utm_medium=email` intact pour attribuer les inscriptions.
3. Programmer la relance à **J+4** uniquement en l'absence de réponse.
