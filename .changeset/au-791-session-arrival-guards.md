---
'@segment/analytics-next': minor
---

feat(conversion-collector): rotate the session on arrival guards (AU-791)

On the first session lookup of each page load, the SDK compares the arrival with the origin of the live session and opens a new session when the `oc` `tId` changes (G2) or, for an external or missing referrer, when the click id, compared in lowercase (G4), the `utm_source`/`utm_medium`/`utm_campaign` (G5) or the registrable domain of the external referrer (G6) changes. Referrers from the same site, its subdomains or our own domains (`utua.*`, `ravenfind.com`, `emufind.com`) are internal and never rotate; `googlesyndication.com` and `doubleclick.net` do not trigger G6. Empty arrival values never rotate. The origin is stored in the `_utua_session_origin` cookie (with `sessionCookieDomain`) and in localStorage, with UTM and click id as short hashes. A session adopted or opened by the `_cp` handoff (G3) is not rotated in the same load and takes its origin from the arrival URL. Sessions from a custom `getSessionId` are not affected.
