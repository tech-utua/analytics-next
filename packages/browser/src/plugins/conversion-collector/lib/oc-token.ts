import { base64UrlToUtf8 } from './base64url'

/**
 * Parâmetro `oc` do OneControl (contrato enviado pelo OneControl em
 * 11/12/2026). Quando o lead clica num link de e-mail, o redirect do
 * OneControl acrescenta `oc=<base64url sem padding de um JSON>`.
 *
 * O valor não é assinado: qualquer pessoa pode montar um. Serve só para
 * atribuição e análise, nunca para login nem para preencher dados na página.
 * `uId` identifica uma pessoa (dado pessoal pela LGPD).
 *
 * Vetores: ./__tests__/fixtures/oc-token-vectors.json
 */

/** Nome do parâmetro de URL. */
export const OC_PARAM = 'oc'

/** Versão do formato aceita. Outra versão é ignorada inteira. */
export const OC_VERSION = 1

/**
 * Maior `oc` aceito. O OneControl diz que fica em torno de 500; o teto deixa
 * folga sem aceitar lixo.
 */
export const OC_MAX_LENGTH = 2048

/** Metadados do clique de e-mail, só com os campos conhecidos e válidos. */
export interface OcMetadata {
  v: 1
  /** Canal; hoje sempre `"email"`. */
  ch?: string
  /** Organização no OneControl. */
  oId?: string
  /** Projeto no OneControl (UTUA França: be394bdc-…). */
  pId?: string
  /** Lead no OneControl, `<pId>.<uuid>`. Dado pessoal. Muda por projeto. */
  uId?: string
  /** `"c"` campanha, `"j"` jornada. */
  ty?: 'c' | 'j'
  /** Campanha ou jornada. */
  cId?: string
  /** Passo da jornada; em campanha é igual ao `cId`. */
  sId?: string
  /** Template enviado (variante A/B). */
  stId?: string
  /** Disparo. `tId` + `uId` identificam um envio. */
  tId?: string
}

const ID_FIELDS = ['oId', 'pId', 'uId', 'cId', 'sId', 'stId', 'tId'] as const

/** IDs: letras, dígitos, `.`, `_`, `:` e `-`, começando por letra ou dígito. */
const ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/

/** Valores que aparecem quando quem monta serializa um vazio. */
const PLACEHOLDER_VALUES = new Set(['null', 'undefined', 'nan', 'none'])

const CHANNEL_REGEX = /^[a-z][a-z0-9_-]{0,31}$/

function isId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ID_REGEX.test(value) &&
    !PLACEHOLDER_VALUES.has(value.toLowerCase())
  )
}

/**
 * Lê o `oc`. Campos ausentes ficam de fora, campos desconhecidos são
 * descartados e um campo conhecido com valor inválido é descartado sozinho.
 * Devolve `null` quando o valor é ilegível, a versão não é 1 ou não sobra
 * nenhum ID. Nunca lança.
 */
export function decodeOcToken(
  raw: string | null | undefined
): OcMetadata | null {
  if (typeof raw !== 'string' || raw === '' || raw.length > OC_MAX_LENGTH) {
    return null
  }

  const json = base64UrlToUtf8(raw)
  if (json === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const p = parsed as Record<string, unknown>

  if (p.v !== OC_VERSION) return null

  const meta: OcMetadata = { v: 1 }
  if (typeof p.ch === 'string' && CHANNEL_REGEX.test(p.ch)) meta.ch = p.ch
  if (p.ty === 'c' || p.ty === 'j') meta.ty = p.ty

  let ids = 0
  for (const key of ID_FIELDS) {
    const value = p[key]
    if (isId(value)) {
      meta[key] = value
      ids++
    }
  }
  if (ids === 0) return null

  // O uId vem como `<pId>.<uuid>`; se não bater com o pId do mesmo token, o
  // token foi montado errado ou alterado, e o uId não é confiável.
  if (
    meta.uId !== undefined &&
    meta.pId !== undefined &&
    !meta.uId.startsWith(`${meta.pId}.`)
  ) {
    delete meta.uId
  }

  return meta
}
