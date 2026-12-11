import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OC_MAX_LENGTH, OC_PARAM, OcMetadata, decodeOcToken } from '../oc-token'

interface Vectors {
  valid: { name: string; token: string; expected: OcMetadata }[]
  invalid: { name: string; token: string }[]
}

const vectors = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'oc-token-vectors.json'), 'utf8')
) as Vectors

describe('decodeOcToken', () => {
  it.each(vectors.valid.map((v) => [v.name, v] as const))(
    'lê o vetor: %s',
    (_name, v) => {
      expect(decodeOcToken(v.token)).toEqual(v.expected)
    }
  )

  it.each(vectors.invalid.map((v) => [v.name, v] as const))(
    'ignora: %s',
    (_name, v) => {
      expect(decodeOcToken(v.token)).toBeNull()
    }
  )

  it('lê o valor do jeito que o snippet do OneControl gera (atob)', () => {
    const token = vectors.valid[0]!.token
    const viaSnippet = JSON.parse(
      atob(token.replace(/-/g, '+').replace(/_/g, '/'))
    ) as unknown
    expect(decodeOcToken(token)).toEqual(viaSnippet)
  })

  it('não lança com entradas estranhas', () => {
    for (const raw of [undefined, null, '=', 'a', '%%%', 'x'.repeat(5000)]) {
      expect(() => decodeOcToken(raw)).not.toThrow()
      expect(decodeOcToken(raw)).toBeNull()
    }
  })

  it('exporta o nome do param e o teto', () => {
    expect(OC_PARAM).toBe('oc')
    expect(OC_MAX_LENGTH).toBe(2048)
  })
})
