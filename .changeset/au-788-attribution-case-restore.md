---
'@segment/analytics-next': patch
---

fix(conversion-collector): keep the landing case of click ids and UTMs on internal navigation (AU-788)

The utua.com.br theme forwards the query params lowercased on its internal links, so the next page carried `fbclid=iwar…` while the landing had `fbclid=IwAR…`, and the collector stored the lowercased value (it prefers `context.campaign`, read from the current URL). The new `attribution-case-restore` before-plugin puts back the landing value kept in `sessionStorage` whenever the current value matches it ignoring case. A different value is a new click and is kept.
