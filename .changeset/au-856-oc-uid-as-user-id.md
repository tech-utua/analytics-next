---
'@segment/analytics-next': minor
---

feat(conversion-collector): adopt the OneControl `oc` `uId` as `userId` (AU-856)

When a new `oc` arrives on the page (in the URL or saved by the inline snippet), the SDK adopts its `uId` as the user id, the same way the `_cp` handoff adopts its `uid`. Events built before the adoption also go out with it. A browser without a user id keeps its `anonymous_id`; a browser with a different user id drops the stored traits and gets a new `anonymous_id` from the upstream rule. Metadata read only from the tab session (later pages) does not change the identity, and a later `identify` from the page wins. Nothing from the `oc` goes into `traits`.
