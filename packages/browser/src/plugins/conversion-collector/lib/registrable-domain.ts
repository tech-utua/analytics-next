/**
 * Domínio registrável de um host (`chat.utua.com.br` → `utua.com.br`), sem
 * lista pública de sufixos: só os sufixos de dois níveis que aparecem nos
 * nossos domínios (`com.br`, `com.uy`, `com.ph`, `co.uk`...). Usado para o
 * `domain` do cookie de sessão quando o site não informa
 * (`session-manager-sincrono.md`, D-2 da AU-792).
 */
const SECOND_LEVEL = /^(com|net|org|gov|edu|co|ac)$/

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export function registrableDomain(host: string): string | undefined {
  const clean = host.trim().toLowerCase().replace(/\.$/, '')
  if (!clean || IPV4.test(clean) || clean.includes(':')) return undefined
  const labels = clean.split('.')
  if (labels.length < 2) return undefined
  const take =
    labels.length >= 3 &&
    labels[labels.length - 1]!.length === 2 &&
    SECOND_LEVEL.test(labels[labels.length - 2]!)
      ? 3
      : 2
  return labels.slice(-take).join('.')
}

/** `domain` do cookie de sessão para o host (`.utua.com.br`), ou `undefined`. */
export function cookieDomainForHost(host: string): string | undefined {
  const domain = registrableDomain(host)
  return domain ? `.${domain}` : undefined
}
