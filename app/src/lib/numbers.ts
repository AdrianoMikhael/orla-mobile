/** Só inteiros sem sinal; vazio, fração e letra viram `NaN`, que os comandos recusam. */
export const parseUnits = (text: string): number => (/^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN)
