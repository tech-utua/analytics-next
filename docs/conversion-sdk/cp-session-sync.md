# Script síncrono do `<head>`: `cp-session.min.js` (AU-792)

Decide a sessão e o `render_id` **antes** do GTM e do GPT, para o anúncio já sair com `session_id` e `render_id`
no targeting. É gerado do mesmo código do session manager do SDK (uma só regra de sessão, INV-7).

Desenho e decisões: `acquisition-context/conversion-pipeline/session-manager-sincrono.md` (AU-786). Issue:
[AU-792](https://tech-utua.atlassian.net/browse/AU-792).

## Instalação (Ad Inserter)

Primeiro bloco do `<head>`, **antes** do GTM, dos pixels e dos blocos GPT. Sem `async`, sem `defer`, fora de
otimizadores que movem ou adiam scripts (WP Rocket e afins):

```html
<script src="https://assets.<host>/js/cp-session.min.js" data-cookie-domain=".<domínio registrável>"></script>
```

- `data-cookie-domain`: `domain` do cookie de sessão, por exemplo `.utua.com.br`, para a sessão valer em
  `chat.utua.com.br`. Sem o atributo, o script usa o domínio registrável do host (`chat.utua.com.br` →
  `.utua.com.br`; `localhost` e IP ficam sem `domain`).
- O SDK usa o mesmo `domain` quando o site não configura `sessionCookieDomain` (lê de `window.UTUA_HANDOFF`).
  Os dois precisam gravar igual: com `domain` diferente ficam dois cookies com o mesmo nome.
- Ele substitui, no mesmo site, os blocos **"Remove Paramets"**, **"session manager"** e os snippets inline
  `OC_INLINE_SNIPPET` e `CP_INLINE_SNIPPET`. A troca no Ad Inserter é do piloto (AU-799) e do rollout (AU-800).

## O que ele faz, em ordem

1. Tira `oc` e `_cp` da URL (`history.replaceState`, mantendo os outros parâmetros e o `#`) e guarda os valores
   crus no `sessionStorage` para o SDK (mesmas chaves dos snippets inline).
2. Decide a sessão: `_cp` de redirect com até 120 s de idade adota o `sid` do quiz (jornada 6). Depois, as guardas:
   G1 (30 min parado), G3 (`_cp` fora da janela) e as de chegada da AU-791 contra a origem da sessão: G2 (`oc` de
   outro envio), G4 (outro click id), G5 (outra campanha) e G6 (outro referrer externo). `UTUA_HANDOFF.guard` diz
   qual disparou.
3. Gera o `render_id` do documento (UUID v4).
4. Publica as globais e empurra `googletag.setConfig({ targeting: { session_id, render_id } })` na fila
   `googletag.cmd` (cria a fila se o GPT ainda não carregou).
5. Na volta do bfcache (`pageshow` com `persisted`), refaz a G1, gera `render_id` novo e atualiza o targeting.

A identidade (`aid`/`uid` do `_cp`) e o `context.handoff` continuam com o SDK (`handoff-enrichment`), que lê o
mesmo `_cp` cru e adota antes de o primeiro evento sair. O SDK não decide a sessão de novo quando o script rodou.

## Globais

| Global | Conteúdo |
|---|---|
| `window.UTUA_SESSION_ID` | Sessão decidida. Os blocos GPT continuam lendo daqui. O SDK atualiza quando a sessão gira com a página aberta |
| `window.UTUA_RENDER_ID` | `render_id` do documento. O SDK troca quando a sessão gira com a página aberta |
| `window.UTUA_HANDOFF` | `UtuaHandoffV1`: `guard`, `isNewSession`, `renderSource`, `handoff`, `sidAdopted`, `identitySource`, `cookieDomain`. Só diagnóstico; nunca o token cru |

## No evento

- `context.renderId`: o `render_id` do documento, em todo evento (`session-enrichment`). Vai para a coluna
  `render_id` (worker, AU-789).
- `context.renderSource`: `sync` (veio do script) ou `sdk` (o script não rodou: o GPT ficou sem as chaves nessa
  carga). Sem coluna; ler com `JSONExtractString(context, 'renderSource')`.
- Quando a sessão gira com a página aberta (30 min parado), o SDK gera `render_id` novo e atualiza o targeting:
  um `render_id` nunca cobre duas sessões (INV-11).

## Precedência do `session_id` no SDK (A5)

1. `getSessionId()` do site, se devolver UUID v4.
2. Session manager do SDK, que lê o storage gravado pelo script.
3. `window.UTUA_SESSION_ID`, só com storage bloqueado (semeia a memória para o evento bater com o GAM).

Valem a mesma ordem para os eventos, o getter `_sessionId` do stub e o `decorateUrl`/`navigate`.

⚠️ **Site com `getSessionId`:** a sessão do site é outra que a do script (`UTUA_SESSION_ID`). O primeiro evento gira
o `render_id` para não juntar duas sessões, mas o anúncio já foi pedido com a sessão e o `render_id` do script: nessa
carga, evento e anúncio não casam. Para casar, o site precisa deixar de usar `getSessionId` ou não usar o script.

## Falhas

| Situação | Efeito |
|---|---|
| Script não carrega (R2/Cloudflare fora, bloqueador) | GPT sem as chaves nessa carga; o SDK decide a sessão e marca `renderSource: "sdk"` |
| Script lança erro | Tudo em `try/catch`: a página segue, sem globais; mesmo caminho acima |
| Navegador sem ES2020 (antes de Chrome 80 / Safari 13.1) | O script não roda (erro de sintaxe isolado nele); mesmo caminho acima |
| Storage bloqueado | Sessão só da carga, igual ao SDK |

## Tamanho, cache e deploy

- Teto de **4,5 KB gzip** no `size-limit` (`packages/browser/package.json`). Era 3 KB no desenho (AU-786); subiu
  quando as guardas de chegada da AU-791 entraram no script. Sai em ES2020 de propósito: cada byte conta.
- `yarn workspace @segment/analytics-next build:conversion-sdk` gera `dist/umd/cp-session.min.js` e copia para
  `script/`.
- O `deploy-sdk-r2.yml` sobe `js/cp-session.min.js` no R2 com `Cache-Control: public, max-age=3600,
  stale-while-revalidate=86400` e faz o purge por zona junto com o `cp-sdk`.
- Nome fixo (o Ad Inserter não muda a cada versão). **Reverter** = rodar o deploy da tag anterior, que sobe o
  arquivo de novo e faz o purge.
