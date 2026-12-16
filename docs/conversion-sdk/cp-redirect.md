# `_cp` de redirect: saída do quiz para a P1

No redirect do fim do quiz para a P1, o quiz pede ao SDK uma URL com o token `_cp` (tipo
`redirect`), que leva `anonymous_id`, `user_id` (BGID) e `session_id` para a página de destino.
Antes de navegar, o SDK entrega a fila de eventos, para que os últimos eventos do quiz não se
percam no redirect.

O SDK **não mexe no DOM** e não decora links sozinho. Quem decide quando sair é o quiz (D11/D12,
09/12/2026). Link externo não leva `_cp`.

Código: `packages/browser/src/plugins/conversion-collector/lib/cp-decorate.ts` (montagem da URL),
`batch-buffer.ts` (`flushForExit`) e `conversion-sdk/conversion-client.ts` (`decorateUrl`,
`navigate`). Formato do token: `lib/cp-token.ts` e a spec
`acquisition-context/conversion-pipeline/cp-token-spec.md`.

## API

As duas funções existem no global (`window.analytics`, `window.ConversionAnalytics`) **só depois
que o SDK carregou**. O stub não as enfileira.

### `decorateUrl(url, { meta? })`

Síncrona. Devolve:

| Campo | Significado |
|-------|-------------|
| `url` | URL final. Com `_cp` novo quando `decorated`; sem nenhum `_cp` quando não decora. |
| `decorated` | `true` se o `_cp` entrou. |
| `cp` | O token colocado, para o quiz pôr no Outbound Click. |
| `reason` | Por que não decorou (tabela abaixo). |
| `length` | Tamanho de `url`. |

O token é montado na hora com os mesmos valores que os eventos levam: `aid` = `anonymous_id`
dos eventos, `sid` = a sessão dos eventos (vencida depois de 30 min parada abre outra), `ts` =
agora em segundos, `o` = hostname da página. `uid` só vai quando o `user_id` é **BGID** (D2): o
id passado no `identify` ou o trait `bgid`. Quando o SDK caiu no SHA-256 do e-mail, o `_cp` sai
sem `uid`. Um `_cp` que
já esteja na URL é **trocado** pelo novo. `meta` é livre e opcional, **sem PII** (INV-8).

| `reason` | Quando |
|----------|--------|
| `sdk_not_ready` | Chamada antes do SDK terminar de carregar (só pela API ESM). |
| `invalid_url` | URL vazia, que o navegador não consegue ler (`https://[`) ou com esquema que não é `http(s)` (`javascript:`, `mailto:`, inclusive `" javascript:"` e `"java\nscript:"`). |
| `no_session` | Sem `anonymous_id` ou `session_id`. |
| `encode_failed` | O token não fecha (ex.: `meta` grande demais para o teto de 1024). |
| `url_too_long` | A URL com `_cp` passaria de **2048** caracteres. Também vai para o console. |

### `navigate(url, { meta?, decorate? })`

Decora (a menos que `decorate: false`), entrega a fila e chama `location.assign`. Devolve o
mesmo objeto de `decorateUrl`. Nunca lança e nunca espera rede. A URL é validada sempre,
inclusive com `decorate: false` e antes do SDK carregar: com `reason: 'invalid_url'` não navega.

A entrega de saída não espera a trava do flush normal nem o backoff de retry. Manda a fila em
fatias de até 64 KB por `sendBeacon`; se o navegador recusar o beacon, manda o resto por
`fetch` com `keepalive`. Eventos que já estavam num envio em andamento vão de novo (o redirect
cancelaria aquele envio), então pode haver duplicata rara: quem lê `session_events` deduplica
por `message_id`.

### `identify`

Sai com `keepalive`, porque costuma rodar logo antes do redirect.

## Uso no quiz (AU-798)

O **Outbound Click é emitido pelo quiz**, não pelo SDK (OQ-19, decidido em 16/12/2026).
Fluxo recomendado:

```js
var a = window.ConversionAnalytics
if (a && typeof a.navigate === 'function') {
  try {
    var r = a.decorateUrl(p1Url)
    var host = ''
    try {
      host = new URL(r.url, location.href).host
    } catch (e) {}
    var go = function () {
      a.navigate(r.url, { decorate: false })
    }
    a.track('Outbound Click', {
      destination_url: r.url,
      destination_host: host,
      cp: r.cp || null,
      decorated: r.decorated,
      skip_reason: r.reason || null,
    }).then(go, go)
  } catch (e) {
    // Nada do tracking pode segurar o redirect.
    location.assign(p1Url)
  }
} else {
  // SDK ainda não carregou: segue sem _cp. O redirect nunca espera o SDK.
  location.assign(p1Url)
}
```

- Espere o `track` resolver antes do `navigate`: é quando o evento entra na fila que vai ser
  entregue.
- `decorate: false` reaproveita a URL que já tem o `cp` do Outbound Click. Chamar
  `navigate(p1Url)` direto também funciona, mas gera outro `_cp` (outro `ts`).
- Quantos redirects saem sem `_cp` (SDK não carregado, `url_too_long`) se mede pelo
  `skip_reason` do Outbound Click e pela chegada na P1 (AU-793).
