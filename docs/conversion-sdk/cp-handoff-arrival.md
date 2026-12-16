# Chegada pelo `_cp` (quiz → P1)

O quiz chama a função do SDK que monta o `_cp` (AU-794) e redireciona o lead para a P1 com
`_cp=<token>` na URL. Na P1, o SDK lê o token, decide a sessão, adota a identidade da origem e
marca os eventos da sessão. Card: [AU-793](https://tech-utua.atlassian.net/browse/AU-793).

Código: `packages/browser/src/plugins/conversion-collector/lib/cp-arrival.ts`,
`lib/cp-inline-snippet.ts` e `enrichment/handoff-enrichment.ts`. Formato do token:
`lib/cp-token.ts` e `acquisition-context/conversion-pipeline/cp-token-spec.md`.

## O que o SDK faz

1. **Tira o `_cp` da URL** com `history.replaceState`, mantendo os outros params, o `#` e o
   `history.state`. Acontece na avaliação do script (`browser-entry.ts`), antes de qualquer await.
2. **Ignora o que não serve (INV-5):** token ilegível ou do tipo `email` (o e-mail usa o `oc`
   desde a D15) não muda sessão nem identidade. A página segue como se não houvesse `_cp`.
3. **Decide a sessão pela G3**, antes do primeiro evento:
   - `ts` do token a até **2 min** da hora da chegada (em qualquer direção): adota o `sid` da
     origem. A hora é a da chegada à página, gravada junto com o token, não a da leitura pelo SDK.
   - Acima de 2 min: abre sessão nova.
   - Com `getSessionId` do host, a sessão é do host: o `sid` do token não é adotado, e o handoff
     fica na sessão que o host devolve.
4. **Adota a identidade** quando o SDK carrega: `user.id(uid)` (quando o token traz `uid`) e
   depois `user.anonymousId(aid)`. O `user.id()` do upstream zera o `anonymous_id` quando o `uid`
   muda; o `aid` da origem entra no lugar. O `anonymous_id` local nunca fica ligado a outro `uid`
   (INV-13). Quando o token traz outra pessoa (outro `uid` ou outro `aid`), os traits guardados
   são apagados antes, para não irem no `identify` da nova. O `aid` também vai para o
   `utua_anonymous_id`, que o `enableContextEnrichment` lê em todo evento.
5. **Marca os eventos da sessão aberta pelo token** com campos opcionais que o worker já lê
   (AU-789):

   ```json
   "context": {
     "identity": { "source": "handoff" },
     "handoff": { "v": 1, "type": "redirect", "from": "quiz.utua.com.br", "age_ms": 1840, "meta": {} }
   }
   ```

   O handoff fica em `localStorage.utua_handoff` com o `sid`, e vale enquanto a sessão for a
   mesma (inclusive em outras abas). `meta` só vem quando o token trouxe. Depois de um `identify`
   com `userId` na sessão, `identity.source` passa a `identify` (vale também em sessão sem `_cp`).
6. **Manda o evento `handoff_in`** uma vez por chegada, depois que os plugins carregam, com
   `handoff_from`, `handoff_age_ms` e `continued_session` (se a sessão da origem foi de fato
   adotada).
7. **O token bruto não vai no evento:** o `_cp` é tirado de `context.page` (`url`, `search`,
   `referrer`) e de `properties` (`url`, `search`, `referrer`, `query_params`).

## Snippet inline (antes do GPT)

O SDK carrega async. Para o `_cp` sair da URL antes do GTM, do GPT e do KV do GAM, ponha
`CP_INLINE_SNIPPET` no `<head>`, antes deles, no mesmo lugar do snippet do `oc`. O snippet só
guarda o token cru em `sessionStorage.__bg_analytics_cp_raw`, a hora da chegada em
`__bg_analytics_cp_at` e limpa a barra de endereço; o SDK decodifica quando carrega.

## Fora deste card

- **Sessão antes do GPT:** o `session_id` que vai para o GAM nasce no bloco inline do site. Ler o
  `_cp` e aplicar a G3 antes do GPT é do bundle síncrono (AU-792). Até lá, o GAM pode receber a
  sessão anterior na primeira página.
- **Qual id é o `user_id`:** AU-807. Aqui o `uid` do token vira o `userId` do SDK.
- **E-mail:** usa o `oc` (AU-813). A G2 é do AU-791.
