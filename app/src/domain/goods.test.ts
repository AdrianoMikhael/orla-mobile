import { describe, expect, it } from 'vitest'
import { goodOf, partOf } from './goods'

describe('goodOf', () => {
  it.each([
    ['Celulares', 'iPhone 15', 'celular'],
    ['celulares', 'Galaxy S24', 'celular'],
    ['Acessorios', 'Carregador USB-C 20W', 'carregador'],
    ['Acessórios', 'Capa de iPhone 15', 'capa'],
    ['Celulares', 'Capinha Galaxy A15', 'capa'],
    ['Celulares', 'Película de iPhone 13', 'pelicula'],
    ['acessorios', 'Vidro temperado Redmi Note 13', 'pelicula'],
    ['acessorios', 'Cabo carregador USB-C 1 m', 'cabo'],
    ['acessorios', 'Carregador com cabo Lightning', 'carregador'],
    ['acessorios', 'Fone Bluetooth para celular', 'fone'],
    ['acessorios', 'AirPods Pro 2', 'fone'],
    ['acessorios', 'Case AirPods Pro', 'capa'],
    ['acessorios', 'Galaxy Buds FE', 'fone'],
    ['acessorios', 'Redmi Buds 5', 'fone'],
    ['Relógios', 'Galaxy Watch 6', 'relogio'],
    ['acessorios', 'Pulseira Apple Watch 44 mm', 'relogio'],
    ['acessorios', 'Caixa de som JBL', 'som'],
    ['acessorios', 'JBL Go 4', 'som'],
    ['Perfumes', 'Club de Nuit EDP 105 ml', 'perfume'],
    ['acessorios', 'Suporte veicular para celular', 'caixa'],
  ])('%s, %s: %s', (category, name, kind) => expect(goodOf(category, name)).toBe(kind))

  it('o que vem primeiro no nome é o produto, o resto acompanha', () => {
    expect(goodOf('celulares', 'iPhone 13 com capa e película')).toBe('celular')
    expect(goodOf('acessorios', 'Kit capa + película iPhone 13')).toBe('capa')
  })
  it('sem indício no nome, usa a categoria por nome ou slug', () => {
    expect(goodOf('Perfumes', 'Lattafa Asad')).toBe('perfume')
    expect(goodOf('relogios-masculinos', 'Technos Classic')).toBe('relogio')
    expect(goodOf('caixas-de-som', 'Boombox')).toBe('som')
    expect(goodOf('Smartphones', 'Xiaomi 14')).toBe('celular')
  })
  it('sem indício nenhum, é a embalagem', () => {
    expect(goodOf('Acessorios', 'Popsocket')).toBe('caixa')
    expect(goodOf('', '')).toBe('caixa')
  })
})

describe('partOf', () => {
  it.each([
    ['Tela com linhas verdes', 'tela'],
    ['Display não responde ao touch', 'tela'],
    ['Bateria descarrega em 2 horas', 'bateria'],
    ['Não carrega', 'conector'],
    ['Entrada de carga frouxa', 'conector'],
    ['Câmera traseira embaçada', 'camera'],
    ['Vidro da câmera trincado', 'camera'],
    ['Tampa traseira soltando', 'traseira'],
    ['Alto-falante chiando', 'alto_falante'],
    ['Som muito baixo nas ligações', 'alto_falante'],
    ['Aparelho não liga mais', 'placa'],
  ])('%s: %s', (text, part) => expect(partOf(text)).toBe(part))

  it('sem peça citada, nenhuma', () => {
    expect(partOf('Cliente desistiu da compra')).toBeNull()
    expect(partOf('')).toBeNull()
  })
})
