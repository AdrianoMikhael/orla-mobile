/** O que o desenho sabe mostrar. `caixa` é a embalagem genérica: vale para todo produto sem desenho próprio. */
export type GoodKind = 'celular' | 'relogio' | 'perfume' | 'fone' | 'carregador' | 'cabo' | 'capa' | 'pelicula' | 'som' | 'caixa'
/** Como o produto está: sem unidades (contorno vazio), abaixo do mínimo, em ordem ou em destaque. */
export type GoodState = 'neutro' | 'falta' | 'baixo' | 'ok' | 'alvo'
/** Peças do celular que um relato de garantia pode citar. */
export type PhonePart = 'tela' | 'bateria' | 'placa' | 'camera' | 'conector' | 'alto_falante' | 'traseira'

/** Sem acento, em minúsculas e com hífen virando espaço, para nome e slug passarem pela mesma leitura. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[-_/]+/g, ' ')

/** Em português o que o produto é vem antes do que ele acompanha ("capa de iPhone"): ganha a palavra que aparece primeiro. */
const first = <T>(words: readonly (readonly [T, RegExp])[], text: string): T | null => {
  let found: T | null = null
  let place = Infinity
  for (const [value, test] of words) {
    const index = text.search(test)
    if (index >= 0 && index < place) [found, place] = [value, index]
  }
  return found
}

const goods: [GoodKind, RegExp][] = [
  // Embalagem genérica de propósito: "suporte para celular" não é um celular.
  ['caixa', /\b(suportes?|tripes?|ring light|bast(ao|oes) de selfie|pau de selfie|cart(ao|oes) de memoria|chips?|pendrives?|pen drives?|mochilas?|bolsas?)\b/],
  ['capa', /\b(capas?|capinhas?|cases?|covers?|bumpers?)\b/],
  ['pelicula', /\b(peliculas?|vidros? temperados?|vidros? 3d|protet(or|ores) de tela)\b/],
  ['cabo', /\b(cabos?|cordao de carga)\b/],
  ['carregador', /\b(carregador(es)?|fontes?|tomadas?|adaptador(es)?|power ?banks?|baterias? portate(l|is)|baterias? externas?|charger)\b/],
  ['som', /\b(caix(as?|inhas?) de som|som|sons|audio|speakers?|alto falantes?|soundbars?|jbl (go|flip|charge|clip|boombox|xtreme|partybox|pulse))\b/],
  ['fone', /\b(fones?|fones de ouvido|headphones?|headsets?|earphones?|earbuds?|earpods?|airpods?|buds|auricular(es)?|jbl (tune|wave|live|vibe|endurance|quantum))\b/],
  ['relogio', /\b(relogios?|smart ?watch(es)?|apple watch|watch|(mi|smart) ?band|pulseiras?|amazfit)\b/],
  ['perfume', /\b(perfumes?|perfumaria|colonias?|eau de|parfum|edp|edt|body splash|fragrancias?|desodorantes?)\b/],
  ['celular', /\b(celular(es)?|smart ?phones?|telefones?|aparelhos?|iphones?|galaxy (?!buds|watch|fit|tab)|redmi (?!buds|watch|band)|poco [a-z]\d|moto [a-z]\d|realme|pixel \d)/],
]

/** Qual desenho representa o produto: o nome decide; sem indício nele, a categoria (nome ou slug); por fim, a embalagem. */
export const goodOf = (category: string, name: string): GoodKind => first(goods, plain(name)) ?? first(goods, plain(category)) ?? 'caixa'

const parts: [PhonePart, RegExp][] = [
  ['camera', /\b(cameras?|lentes?|fotos?|flash)\b/],
  ['traseira', /\b(tampa|traseir[ao]|vidro (de tras|traseiro)|carcaca)\b/],
  ['alto_falante', /\b(alto falantes?|som|audio|auricular|chiado|chiando)\b/],
  ['conector', /\b(conector(es)?|entrada (de carga|do carregador|usb)|nao (esta )?carrega(ndo)?|usb)\b/],
  ['bateria', /\b(baterias?|descarrega(ndo)?|nao segura (a )?carga)\b/],
  ['tela', /\b(telas?|display|touch|toque|vidro (da frente|frontal))\b/],
  ['placa', /\b(placa|nao (esta )?liga(ndo)?|reinicia(ndo)?)\b/],
]
/** Peça citada num relato de garantia. Sem indício, nenhuma. */
export const partOf = (text: string): PhonePart | null => {
  const said = plain(text)
  // "Vidro da câmera" e "câmera traseira" falam da câmera, na ordem que for.
  return parts[0][1].test(said) && /\b(camera|lente)s? (traseir|fronta)|(vidro|tampa) da (camera|lente)/.test(said) ? 'camera' : first(parts, said)
}

export const partLabel: Record<PhonePart, string> = { tela: 'Tela', bateria: 'Bateria', placa: 'Placa', camera: 'Câmera', conector: 'Conector', alto_falante: 'Alto-falante', traseira: 'Traseira' }
export const goodStateLabel: Record<GoodState, string> = { neutro: 'sem destaque', falta: 'em falta', baixo: 'estoque baixo', ok: 'em ordem', alvo: 'em destaque' }
