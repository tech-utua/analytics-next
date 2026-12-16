---
'@segment/analytics-next': minor
---

feat(conversion-sdk): add `decorateUrl()` and `navigate()` for the quiz → P1 redirect. They build the `_cp` redirect token from the current state, skip it above 2048 characters, and deliver the queue by `sendBeacon`/`keepalive` before navigating, without waiting for the flush lock or retry backoff. `identify` is now delivered with `keepalive`.
