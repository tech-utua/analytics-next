# Parâmetro `oc` do OneControl (clique de e-mail)

Quando o lead clica num link de e-mail do OneControl, o redirect do tracking deles acrescenta
`oc=<valor>` à URL de destino. O SDK lê esse valor, tira da URL e leva os metadados do envio em
todos os eventos da sessão da aba, em `context.onecontrol`.

Código: `packages/browser/src/plugins/conversion-collector/lib/oc-token.ts`,
`lib/oc-capture.ts`, `lib/oc-inline-snippet.ts` e `enrichment/onecontrol-enrichment.ts`.
Vetores: `lib/__tests__/fixtures/oc-token-vectors.json`.

## Formato (contrato do OneControl, 11/12/2026)

JSON em base64url sem padding, sem criptografia nem assinatura, ~500 caracteres.

| Campo | Significado |
|-------|-------------|
| `v` | Versão do formato; hoje `1`. Outra versão é ignorada inteira. |
| `ch` | Canal; hoje `"email"`. |
| `oId` | Organização no OneControl. |
| `pId` | Projeto no OneControl (UTUA França: `be394bdc-6466-49a8-9221-e6dd74b2cbce`). |
| `uId` | Lead no OneControl, `<pId>.<uuid>`; mesmo `userId` da API deles. **Dado pessoal (LGPD).** |
| `ty` | `"c"` campanha, `"j"` jornada. |
| `cId` | Campanha ou jornada. |
| `sId` | Passo da jornada; em campanha é igual ao `cId`. |
| `stId` | Template enviado (cada variante de teste A/B tem o seu). |
| `tId` | Disparo. `tId` + `uId` identificam um envio. |

Campos sem valor não vêm. Campos novos são ignorados. Se o OneControl falhar ao montar o `oc`,
o redirect chega sem ele e a página funciona normalmente.

## O que o SDK faz

1. **Tira o `oc` da URL** com `history.replaceState`, mantendo os outros params, o `#` e o
   `history.state`. Isso acontece na avaliação do script do SDK, antes do `page` inicial.
2. **Decodifica de forma tolerante:** só a versão 1; descarta campos desconhecidos; descarta
   sozinho um campo conhecido com valor inválido (tipo errado, `"null"`, `"-1"`, `ty` fora de
   `c`/`j`, `uId` que não começa com `<pId>.`). Sem nenhum ID válido, ignora o `oc`.
3. **Guarda na sessão da aba** (`sessionStorage.__bg_analytics_oc`). Um `oc` novo e válido
   substitui o anterior; um `oc` ilegível é tirado da URL e ignorado.
4. **Põe em `context.onecontrol`** em todo evento (`page`, `track`, `identify`, ...).
5. **Nunca deixa o `oc` em `query_params`, `context.page.url/search/referrer` nem em
   `properties.url/search/referrer`.**
6. **Adota o `uId` como `userId` num clique novo** (`oc` na URL ou no snippet desta página), do
   mesmo jeito que o `_cp` adota o `uid`. Sem isso, quem abre o e-mail em outro navegador não
   passa pelo `identify` do quiz e os eventos saem sem `user_id` (piloto da ZA, ~90% das sessões
   de e-mail). Premissa (decisão de 23/12/2026): o `uId` é o mesmo valor do `project.uid` que o
   quiz manda no `identify`.
   - Navegador sem `userId`: só grava o id; o `anonymous_id` fica.
   - Navegador com outro `userId`: apaga os traits guardados, e o upstream troca o
     `anonymous_id`, para os dados de uma pessoa não irem nos eventos da outra.
   - Metadados que vêm só da sessão (páginas seguintes da aba) não mexem na identidade, e um
     `identify` da página depois do clique vence.
   - Nada do `oc` vai para `traits`. O valor não é assinado (qualquer um monta um): serve para
     atribuição e análise, nunca para login nem para preencher dados na página.

## Snippet inline: obrigatório antes do GTM

O SDK carrega `async`, então sozinho ele não garante tirar o `oc` antes do GTM, do GA e dos
pixels (pedido 2 do OneControl). Cole este snippet no `<head>`, **antes** do GTM e de qualquer
pixel. Ele guarda o `oc` cru na sessão e limpa a URL; o SDK decodifica quando carregar.

```html
<script>(function(w){try{var l=w.location,s=l.search;if(!/[?&]oc=/.test(s))return;var p=s.slice(1).split("&"),k=[],v=null;for(var i=0;i<p.length;i++){if(p[i].split("=")[0]==="oc"){v=p[i].slice(3)}else if(p[i]){k.push(p[i])}}if(v!==null){try{w.sessionStorage.setItem("__bg_analytics_oc_raw",decodeURIComponent(v))}catch(e){}}w.history.replaceState(w.history.state,"",l.pathname+(k.length?"?"+k.join("&"):"")+l.hash)}catch(e){}})(window);</script>
```

O texto vem de `OC_INLINE_SNIPPET` (exportado pelo plugin) e é testado em
`lib/__tests__/oc-inline-snippet.test.ts`. Se mudar um, mude o outro.

## O que chega ao Collector

```json
"context": {
  "sessionId": "…",
  "onecontrol": {
    "v": 1, "ch": "email",
    "oId": "…", "pId": "be394bdc-6466-49a8-9221-e6dd74b2cbce",
    "uId": "be394bdc-6466-49a8-9221-e6dd74b2cbce.…",
    "ty": "c", "cId": "…", "sId": "…", "stId": "…", "tId": "…"
  }
}
```

`context.onecontrol` é **opcional** e não muda o contrato v1: collectors atuais ignoram a chave e
ela já chega em `context_json`. Para colunas próprias, ver o `normalize()` em
[backend-contract.md](./backend-contract.md).

## Cuidados no backend

- **Robôs e pré-visualização:** o mesmo link chega sempre com o mesmo `oc`, inclusive de
  antivírus e pré-visualização de e-mail. Contar clique humano por `tId` + `uId` com sessão que
  teve interação, e não por evento `page`.
- **LGPD:** `uId` é dado pessoal. Mesmo tratamento de `user_id`: retenção, acesso e exclusão.
- **Não confiar no valor:** serve para atribuição e análise. Nunca para login, para preencher
  dados ou para fundir identidades sem outra confirmação.
