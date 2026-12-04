# Reddit & Hacker News — Playbook de réponses aux objections

**Principes de réponse :**
- Ton sobre, factuel, technique et honnête.
- Aucun superlatif marketing, aucune attaque contre les concurrents.
- Toujours reconnaître quand une alternative gratuite ou self-hosted est plus adaptée au cas d'usage de l'interlocuteur.

---

## 1. « Pourquoi payer 9 EUR/mois alors qu'Uptime Kuma est gratuit ? »

Uptime Kuma est excellent et, si vous avez déjà un VPS fiable à maintenir, c'est souvent le meilleur choix. La différence ne porte pas sur le prix du logiciel, mais sur la contrainte opérationnelle :

- **Indépendance d'infrastructure :** héberger votre outil de monitoring sur le même serveur (ou chez le même fournisseur) que vos apps crée un point de défaillance unique. Si votre VPS tombe, Uptime Kuma tombe avec lui.
- **Zéro maintenance :** pas de Docker à mettre à jour, pas de SQLite à sauvegarder, pas de second VPS dédié à administrer et surveiller lui-même.
- **Monitoring hybride cron + HTTP :** Heartbeat combine les checks HTTP classiques et les pings de tâches planifiées (dead man's switch) avec gestion native de l'anti-flapping et des webhooks signés.

Si vous aimez gérer un second petit VPS pour votre observabilité, restez sur Uptime Kuma. Si vous voulez externaliser cette charge pour 9 EUR/mois, c'est ce que vend Heartbeat.

---

## 2. « Quelle différence avec Healthchecks.io ? »

Healthchecks.io est la référence historique pour le monitoring de cron jobs, et son modèle open source est très solide. Heartbeat répond à un besoin légèrement différent :

- **Un seul outil pour crons et endpoints HTTP :** plutôt que de séparer Healthchecks.io (pour les jobs) et un autre service (pour les API/sites), Heartbeat unifie les deux dans un tableau de bord unique.
- **Expérience moderne et API-first :** pages de statut publiques intégrées, alertes multi-canaux (Email, Slack, Discord, webhooks signés HMAC-SHA256) et logique anti-flapping intégrée sans configuration complexe.
- **Alternative européenne simple :** hébergement et facturation pensés pour les développeurs et petites équipes en Europe, sans grille tarifaire complexe par paliers intermédiaires.

Si vous ne surveillez que des crons et souhaitez auto-héberger Django, Healthchecks.io reste un excellent choix.

---

## 3. « Pourquoi seulement 3 monitors sur le plan Free ? »

C'est un choix volontaire pour garantir la pérennité du service sans subventionner des milliers de comptes dormants ou abusifs :

- **Qualité de délivrabilité et fréquence réelle :** les checks HTTP et le traitement worker consomment des ressources continues, même sur des comptes gratuits. Limiter à 3 monitors permet d'offrir un produit propre, sans publicité et sans brider les fonctionnalités de sécurité (pages de statut, webhooks signés).
- **Tester en conditions réelles :** 3 monitors suffisent pour couvrir une app en prod, un cron critique et un endpoint `/health` avant de décider si l'outil mérite 9 EUR/mois.
- **Pas de verrouillage :** vous pouvez exporter votre configuration ou passer sur un autre outil à tout moment.

---

## 4. « Pourquoi utiliser Polar.sh comme Merchant of Record ? »

Polar.sh agit en tant que **Merchant of Record (MoR)** pour le plan Pro à 9 EUR/mois :

- **Conformité TVA mondiale déléguée :** en tant qu'éditeur indépendant basé en Europe, gérer la TVA multi-pays (B2C/B2B, seuils OSS, factures conformes) avec une passerelle de paiement classique demande beaucoup de temps administratif et de comptabilité fiscale. Polar encaisse, calcule et reverse la TVA à la source.
- **Moins de code de facturation, plus de produit :** webhooks d'abonnement Standard Webhooks propres, portail client prêt à l'emploi et gestion native des abonnements.
- **Expérience de paiement standard :** cartes bancaires et moyens de paiement internationaux pris en charge nativement, avec l'avantage juridique et fiscal du MoR pour une petite structure.

---

## 5. « Comment protégez-vous contre le SSRF sur les HTTP checks ? »

Un service de monitoring HTTP effectue par nature des requêtes vers des URL fournies par les utilisateurs, ce qui en fait une cible classique pour le SSRF (Server-Side Request Forgery). Voici les garde-fous appliqués :

- **Validation stricte des protocoles :** seuls `http://` et `https://` sont acceptés.
- **Blocage des réseaux privés et réservés :** résolution DNS préalable avant la connexion et rejet systématique des plages non routables publiquement (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` incluant les endpoints de métadonnées cloud, `::1`, `fc00::/7`, etc.).
- **Vérification au moment de la connexion (anti-DNS rebinding) :** l'IP résolue et validée est utilisée directement ou recontrôlée afin d'éviter qu'un TTL DNS à `0` ne redirige la requête vers une IP interne entre la validation et l'appel réseau.
- **Restriction des redirections et timeouts courts :** les redirections HTTP sont soit bloquées, soit revalidées à chaque saut contre la même liste d'IP interdites, avec des timeouts stricts et une taille de réponse bornée.

---

## 6. « Comment sont sécurisés les webhooks sortants ? »

Chaque webhook sortant envoyé par Heartbeat est signé cryptographiquement afin que votre serveur puisse vérifier son authenticité et son intégrité :

- **En-tête `X-Heartbeat-Signature` :** calculé via **HMAC-SHA256** sur le corps brut de la requête (`raw body`) à l'aide du secret propre à votre intégration.
- **Vérification en temps constant :** côté récepteur, il suffit de recalculer le HMAC-SHA256 avec votre secret et de le comparer en temps constant (`crypto.timingSafeEqual` en Node.js ou `hmac.compare_digest` en Python) avant de traiter l'événement.
- **Protection contre l'altération :** si un intermédiaire modifie le payload JSON ou tente d'usurper une alerte sans connaître le secret, la signature devient invalide et la requête doit être rejetée (`401`/`403`).

---

## 7. « Comment évitez-vous le spam d'alertes si un service oscille ? »

Un service instable qui alterne `UP` / `DOWN` toutes les minutes est la meilleure façon de créer une fatigue d'alerte et de faire muter vos notifications. Heartbeat applique deux mécanismes complémentaires :

- **Cooldown de 300 secondes (5 minutes) :** après l'envoi d'une alerte pour un monitor donné, une fenêtre de refroidissement de 300s empêche la répétition immédiate de notifications redondantes.
- **Digest anti-flapping (> 5 bascules sur 24h) :** si un monitor change d'état plus de 5 fois sur une fenêtre glissante de 24 heures, il est détecté comme oscillant (*flapping*). Au lieu d'envoyer une alerte unitaire à chaque bascule, les notifications sont regroupées dans un digest synthétique tant que le service ne s'est pas stabilisé.

---

## 8. « Peut-on vraiment monitorer un cron toutes les 30 secondes ? »

Oui, sur le plan **Pro**, la boucle d'évaluation du worker tourne sur un **cycle de 30 secondes**.

Concrètement, voici ce que cela signifie et ses limites physiques à garder en tête :
- **Détection rapide :** un heartbeat attendu toutes les 30s (ou un check HTTP configuré à cet intervalle) est évalué à chaque cycle de 30s du worker, en tenant compte de la période de grâce configurée.
- **Marge de tolérance recommandée :** pour un job qui s'exécute exactement toutes les 30s, prévoyez toujours quelques secondes de *grace period* (ex. 10–15s) pour absorber la gigue réseau ou le temps d'exécution réel de votre script, sans quoi vous déclencherez de faux positifs.
- **Sur le plan Free :** l'intervalle minimum est plus large ; le cycle de 30s est réservé au plan Pro pour absorber la charge worker de façon fiable.
