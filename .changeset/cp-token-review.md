---
'@segment/analytics-next': minor
---

fix(conversion-collector): tighten the `_cp` token codec after review

`decodeCpToken` now rejects `ts` at or above 10^10 (milliseconds from `Date.now()`), `aid`/`uid` placeholders such as `"null"` and `"-1"`, and ids over 128 characters. `encodeCpToken` returns `string | null` and returns `null` whenever the decoder would reject its own output, so a redirect never carries a token the destination drops. The docs state that `meta` carries no PII (INV-8).
