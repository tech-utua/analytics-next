---
'@segment/analytics-next': minor
---

feat(conversion-collector): read the `_cp` handoff token on arrival (AU-793)

The quiz redirects the lead to the landing page with a `_cp` redirect token. The SDK now removes it from the address bar as soon as the script runs, continues the origin session when the token is at most 2 minutes old (G3) or opens a new one otherwise, and adopts the origin `anonymousId` and `userId` (a different `userId` never keeps the local `anonymousId`, INV-13). Every event of the session opened by the token carries the optional `context.handoff` (`v`, `type`, `from`, `age_ms`, `meta`) and `context.identity.source = "handoff"`, and a `handoff_in` event is sent once per arrival. Unreadable and email tokens are ignored. The raw token never reaches the payload. `CP_INLINE_SNIPPET` strips it before GPT, like the `oc` snippet.
