---
'@segment/analytics-next': patch
---

fix(storage): getAndSync só regrava o storage cujo valor mudou (AU-795)

Antes, toda leitura do `anonymousId` regravava o `ajs_anonymous_id` por `document.cookie`. Agora que o collector grava esse cookie pelo servidor, isso o rebaixaria a cookie de script e o Safari voltaria a cortá-lo para 24 h depois de clique pago (INV-17). O resync de um storage que perdeu o valor e a conversão do formato legado (número para string) continuam iguais.
