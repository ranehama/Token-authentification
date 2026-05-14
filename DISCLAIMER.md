# ⚠️ DISCLAIMER — Contexte Pédagogique

## À propos de ce projet

Ce projet, **Connecta**, est une application web développée dans le cadre d'un **exercice académique de cybersécurité**. Il a été conçu exclusivement à des fins **éducatives et pédagogiques**.

---

## Objectif

L'objectif de ce projet est de démontrer concrètement la différence entre :

- Une **implémentation vulnérable** d'un système d'authentification par token (branche `vulnerable`)
- Une **implémentation sécurisée** du même système (branche `secure`)

La vulnérabilité illustrée est le **token d'authentification prévisible** :
- Version vulnérable : `token = base64(userId:timestamp)` — calculable, forgeable
- Version sécurisée : `token = crypto.randomBytes(32)` — aléatoire, stocké côté serveur, expirant

---

## Avertissement important

> **Ce projet contient volontairement des failles de sécurité dans la branche `vulnerable`.**

Ces failles ont été introduites **intentionnellement** pour illustrer des concepts de sécurité informatique. En particulier :

- Le token d'authentification peut être forgé sans connaître le mot de passe
- Il est possible de se connecter en tant qu'un autre utilisateur en reconstruisant son token
- Ces comportements sont **attendus et documentés** dans le cadre de la démonstration

---

## Usage autorisé

✅ Utilisation dans un environnement local (`localhost`) à des fins de démonstration  
✅ Présentation dans le cadre d'un cours ou d'un examen de cybersécurité  
✅ Analyse du code source pour comprendre les vulnérabilités et leurs correctifs  

---

## Usage interdit

❌ Déploiement sur un serveur public ou accessible sur Internet  
❌ Utilisation des techniques démontrées sur des systèmes réels sans autorisation explicite  
❌ Utilisation malveillante des vulnérabilités présentées  

---

## Cadre légal

Toute tentative d'exploitation de vulnérabilités sur des systèmes sans autorisation est **illégale** et peut être poursuivie pénalement conformément aux lois en vigueur sur la cybercriminalité (notamment la loi sur la fraude informatique).

Ce projet ne doit **jamais** être utilisé en dehors d'un environnement de test contrôlé.

---

## Auteur

Projet réalisé dans le cadre d'un cours de **sécurité des applications web**.  
Toutes les données utilisées dans les démonstrations sont fictives.

---

*"La connaissance des vulnérabilités est le premier pas vers leur correction."*

---

## Version 2 — Stockage DB avec token prévisible

Cette version (`v2`) ajoute le stockage du token vulnérable en base de données (`vulnerable_sessions`). Elle démontre qu'**un token stocké en DB n'est pas suffisant** si le token reste prévisible. Un attaquant peut calculer le token exact (`base64(userId:timestamp)`) et il sera présent en DB car le serveur vient de le générer à la connexion.

> **Leçon** : Ce n'est pas le stockage qui sécurise — c'est l'imprévisibilité du token.
