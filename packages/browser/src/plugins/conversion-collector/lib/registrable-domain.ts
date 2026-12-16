/**
 * Domínio registrável aproximado, sem a lista pública de sufixos: os dois
 * últimos rótulos, ou três sob TLD de país com segundo nível comum
 * (`l.facebook.com` → `facebook.com`, `chat.utua.com.br` → `utua.com.br`).
 * Usado pelas guardas de chegada (referrer, AU-791) e pelo `domain` do cookie
 * de sessão quando o site não informa (D-2 da AU-792).
 */
const SECOND_LEVELS = ['com', 'net', 'org', 'gov', 'edu', 'co', 'ac']

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

export function registrableDomain(host: string): string {
  const labels = stripWww(host.trim()).replace(/\.$/, '').split('.')
  if (labels.length <= 2) return labels.join('.')
  const tld = labels[labels.length - 1]!
  const sld = labels[labels.length - 2]!
  const take = tld.length === 2 && SECOND_LEVELS.includes(sld) ? 3 : 2
  return labels.slice(-take).join('.')
}

/**
 * `domain` do cookie de sessão para o host (`.utua.com.br`), ou `undefined`
 * quando o host não tem domínio registrável (IP, `localhost`, rótulo único).
 */
export function cookieDomainForHost(host: string): string | undefined {
  const clean = host.trim()
  if (!clean || IPV4.test(clean) || clean.includes(':')) return undefined
  const domain = registrableDomain(clean)
  return domain.includes('.') ? `.${domain}` : undefined
}
