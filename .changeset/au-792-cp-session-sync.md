---
'@segment/analytics-next': minor
---

feat(conversion-sdk): add `cp-session.min.js`, a synchronous `<head>` script built from the SDK session manager. It strips `oc`/`_cp` from the URL, decides the session (adopting the quiz `sid` within 120 s), generates the document `render_id` and publishes `window.UTUA_SESSION_ID`, `window.UTUA_RENDER_ID` and `window.UTUA_HANDOFF` plus the GPT targeting before the GPT loads. Every event now carries `context.renderId` and `context.renderSource`; the render id rotates with the session when it expires with the page open. The stub `_sessionId` getter follows the same precedence as events. Removes the unused `utua_anonymous_id` key and `getOrCreateAnonymousId` export: `enableContextEnrichment` no longer overrides the event `anonymousId`.
