import { cookieDomainForHost } from '../plugins/conversion-collector/lib/registrable-domain'
import { runSyncSession } from '../plugins/conversion-collector/session-enrichment/sync-session'

/**
 * Entrada do `cp-session.min.js` (AU-792): script síncrono para o `<head>`,
 * antes do GTM e do GPT. Tudo em `try/catch`: se falhar, não publica as
 * globais e o SDK decide a sessão sozinho (A2).
 *
 *   <script src="https://assets.<host>/js/cp-session.min.js"
 *           data-cookie-domain=".utua.com.br"></script>
 *
 * Sem `data-cookie-domain`, o `domain` do cookie é o domínio registrável do
 * host (D-2). Ver docs/conversion-sdk/cp-session-sync.md.
 */
try {
  const script = document.currentScript
  const configured = script?.getAttribute('data-cookie-domain')
  runSyncSession({
    cookieDomain: configured || cookieDomainForHost(window.location.hostname),
  })
} catch {
  // A2: o SDK assume
}
