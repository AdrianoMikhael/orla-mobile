/** Copia o texto. Devolve `false` quando o navegador recusa; quem chama mostra o texto para copiar à mão. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
