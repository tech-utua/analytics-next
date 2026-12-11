/**
 * base64url sem padding (RFC 4648 §5), compartilhado pelos tokens `_cp` e
 * `oc`. Trabalha em UTF-8 e nunca lança.
 */

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/

export function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Devolve o texto UTF-8 ou `null` se o valor não for base64url válido. */
export function base64UrlToUtf8(raw: string): string | null {
  // Resto 1 nunca sai de base64 válido.
  if (!BASE64URL_REGEX.test(raw) || raw.length % 4 === 1) return null
  const padded =
    raw.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((raw.length + 3) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
