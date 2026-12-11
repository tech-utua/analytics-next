---
'@segment/analytics-next': minor
---

feat(conversion-collector): read the OneControl `oc` email-click param

OneControl appends `oc` (base64url JSON, unsigned) to the landing URL when a lead clicks an email link. The new `onecontrol-enrichment` before-plugin removes it from the address bar as soon as the SDK script runs, keeps the decoded metadata (`oId`, `pId`, `uId`, `ty`, `cId`, `sId`, `stId`, `tId`) in `sessionStorage` and adds it to every event as the optional `context.onecontrol` field. The decoder ignores unknown fields, drops invalid known fields one by one and ignores any version other than 1. `oc` never reaches `query_params` or the page URLs in the payload. An inline snippet (`OC_INLINE_SNIPPET`) strips it before GTM and pixels, since the SDK loads async. The base64url helpers move from `cp-token.ts` to `base64url.ts`.
