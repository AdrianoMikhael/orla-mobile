import { toast } from '@ui-sdk/react/toast'

/** A onda que fecha o painel passa primeiro: os dois efeitos juntos pesariam no mesmo instante. */
const AFTER_WAVE_MS = 900
/** Aviso curto no alto da tela, depois que a ação já foi gravada. */
export const notify = (title: string, description?: string): void => void setTimeout(() => toast.success(title, { description }), AFTER_WAVE_MS)
