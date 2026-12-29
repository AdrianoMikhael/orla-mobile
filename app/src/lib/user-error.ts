import { ApiError } from '@/api/client'

/** O que a interface mostra quando uma leitura ou gravação falha. */
export interface UserError { message: string; field?: string; code: string }

/** Os textos do servidor vêm sem acento; os que aparecem para quem opera são estes. */
const texts: Record<string, string> = {
  NETWORK: 'O servidor não respondeu. O formulário foi mantido; confira a conexão e tente de novo.',
  RATE_LIMITED: 'Muitas ações em pouco tempo. Espere um minuto e tente de novo.',
  AUTH_RATE_LIMITED: 'Muitas tentativas nesta rede. Espere alguns minutos e tente de novo.',
  LOGIN_RATE_LIMITED: 'Muitas tentativas com este e-mail. Espere alguns minutos e tente de novo.',
  EMAIL_NOT_CONFIGURED: 'A recuperação por e-mail ainda não está ligada nesta loja.',
  INVALID_CREDENTIALS: 'E-mail ou senha incorretos.',
  USER_NOT_ACTIVE: 'Esta conta está bloqueada ou o cadastro não foi confirmado. Se você acabou de se cadastrar, preencha o cadastro de novo para receber outro código.',
  INVALID_ACCESS_CODE: 'Código incorreto, vencido ou já usado. Depois de cinco erros, volte e peça outro.',
  INVALID_SETUP_CODE: 'O código da loja não confere.',
  SIGNUP_CLOSED: 'O cadastro está fechado: a loja já tem as duas contas permitidas.',
  EMAIL_IN_USE: 'Este e-mail já tem conta. Entre com ele ou recupere a senha.',
  INVALID_TOKEN: 'Código inválido, vencido ou já usado.',
  INVALID_RESET_CODE: 'Código incorreto, vencido ou já usado. Depois de cinco erros, volte e peça outro.',
  INVALID_CURRENT_PASSWORD: 'A senha atual não confere.',
  UNAUTHORIZED: 'Sua sessão terminou. Entre de novo.',
  INVALID_REFRESH_TOKEN: 'Sua sessão terminou. Entre de novo.',
  MISSING_REFRESH_TOKEN: 'Sua sessão terminou. Entre de novo.',
  SESSION_CHANGED: 'Outra pessoa entrou neste navegador. A tela vai abrir com a conta dela.',
  FORBIDDEN: 'Seu acesso não permite esta ação.',
  ORIGIN_NOT_ALLOWED: 'O servidor não aceita este endereço. Inclua-o em FRONTEND_URL.',
  INTERNAL_ERROR: 'O servidor falhou ao gravar. Tente de novo em instantes.',
  SERVICE_UNAVAILABLE: 'O servidor está indisponível agora. Tente de novo em instantes.',
  CONFLICT: 'Já existe um registro com estes dados.',
  RECORD_NOT_FOUND: 'Este registro não existe mais.',
  VALIDATION_ERROR: 'O servidor recusou algum dado. Confira os campos.',
  IDEMPOTENCY_CONFLICT: 'A tentativa anterior foi gravada com outros dados. Confira na lista antes de repetir.',

  CASH_SHIFT_REQUIRED: 'Abra o seu caixa antes de registrar.',
  CASH_SHIFT_ALREADY_OPEN: 'Seu caixa já está aberto com outro valor.',
  CASH_SHIFT_CLOSED: 'Este caixa já foi fechado com outra contagem.',
  CASH_SHIFT_NOT_FOUND: 'Este caixa não foi encontrado.',
  CASH_SHIFT_NOT_CLOSED: 'Feche o caixa antes de revisar.',
  CASH_DISCREPANCIES_PENDING: 'Resolva as ocorrências do turno antes de revisar.',
  CASH_DISCREPANCY_RESOLVED: 'Esta ocorrência já foi resolvida.',
  CASH_DISCREPANCY_NOT_FOUND: 'Esta ocorrência não foi encontrada.',
  CASH_DISCREPANCY_MISMATCH: 'O caixa não confirma isso. Confira a referência e o valor registrado.',
  REFERENCE_ALREADY_REPORTED: 'Esta referência já está em outra ocorrência.',
  PAYMENT_REFERENCE_IN_USE: 'Esta referência já está em outro lançamento.',
  PAYMENT_REVERSED: 'Este recebimento foi registrado como revertido.',

  SALE_PRICE_CHANGED: 'O preço mudou enquanto você montava a venda. Confira o novo total.',
  SALE_NOT_FOUND: 'Esta venda não foi encontrada.',
  SALE_CANNOT_REFUND: 'Esta venda não pode mais ser devolvida.',
  PARTIAL_REFUND_EXISTS: 'Parte desta venda já voltou. Devolva o restante item por item.',
  RETURN_EXCEEDS_SALE: 'A quantidade passa do que ainda pode ser devolvido.',
  COUNTER_SALE_REQUIRED: 'Pedido online tem devolução própria.',
  INVALID_ORDER_TRANSITION: 'O pedido já mudou de etapa. A tela mostra a situação atual.',
  PAYMENT_REQUIRED: 'O pagamento ainda não foi confirmado.',
  DELIVERY_AWAITING_CONFIRMATION: 'A entrega ainda não foi confirmada. Aguarde antes de despachar.',

  STORE_PROFILE_REQUIRED: 'Faltam os dados da loja. O proprietário preenche em Gestão, Notas.',
  SALE_NOT_INVOICEABLE: 'Só venda concluída e não devolvida recebe nota.',
  INVOICE_ALREADY_ISSUED: 'Esta venda já tem uma nota com outro CPF ou CNPJ. Cancele a primeira para emitir outra.',
  INVOICE_NOT_FOUND: 'Esta nota não foi encontrada.',
  INVOICE_CANCELLED: 'Esta nota foi cancelada.',
  FISCAL_NOT_CONFIGURED: 'O serviço do governo ainda não foi ligado no servidor.',
  FISCAL_PENDING: 'O governo ainda não respondeu sobre esta nota. Espere um minuto e tente de novo.',
  FISCAL_UNAVAILABLE: 'O serviço do governo não respondeu. Nada foi confirmado; tente de novo em um minuto.',

  CUSTOMER_NOT_FOUND: 'Este cliente não está mais no cadastro.',
  CUSTOMER_CPF_IN_USE: 'Este CPF já é de outro cliente.',
  CUSTOMER_INCOMPLETE: 'Complete telefone, e-mail e CPF do cliente antes de vender.',
  CUSTOMER_PHONE_IN_USE: 'Este telefone já é de outro cliente.',
  CUSTOMER_HAS_OPEN_WARRANTY: 'Encerre a garantia aberta deste cliente antes de remover.',
  DISCOUNT_TOO_HIGH: 'O desconto precisa ser menor que a venda.',

  INSUFFICIENT_STOCK: 'Não há quantidade livre suficiente.',
  STOCK_INCONSISTENT: 'O saldo desta unidade não bate. Confira a unidade antes de continuar.',
  INVENTORY_COUNT_STALE: 'O estoque mudou durante a contagem. Confira o saldo atual e conte de novo.',
  UNIT_NOT_FOUND: 'Nenhuma unidade com este código.',
  UNIT_NOT_AVAILABLE: 'Esta unidade não está livre.',
  VARIANT_NOT_FOUND: 'Este produto não foi encontrado.',
  INVALID_VARIANT: 'Use só produtos ativos.',
  DUPLICATE_VARIANT: 'O mesmo produto aparece duas vezes. Junte as quantidades.',
  SERIALIZED_UNIT_MISSING: 'Não há unidade livre deste produto.',
  UNIT_IDS_REQUIRED: 'Escolha uma unidade para cada item.',
  IDENTIFIERS_REQUIRED: 'Informe um código para cada unidade nova.',
  UNEXPECTED_IDENTIFIERS: 'Escolha na lista as unidades que saem.',
  INVALID_SERIALS: 'Informe exatamente um código por unidade.',
  UNEXPECTED_SERIALS: 'Este produto é contado por quantidade, sem código por unidade.',
  DUPLICATE_IDENTIFIER: 'Há códigos repetidos.',
  IDENTIFIER_IN_USE: 'Um destes códigos já está no estoque.',
  INVALID_IMEI: 'O IMEI tem 15 dígitos, e um deles não confere. Leia de novo.',
  INVALID_SERIAL: 'O número de série tem de 8 a 80 letras ou números.',
  INVALID_DISPOSITION: 'Para produto por quantidade, registre perda ou avaria. Para repor, use o ajuste.',
  COUNT_BELOW_RESERVED: 'A contagem não pode ficar abaixo do que já está reservado.',
  INVENTORY_COUNT_TOO_LARGE: 'Este produto tem unidades demais para uma contagem só.',

  WARRANTY_ITEM_UNAVAILABLE: 'Só vale para item de venda entregue e ainda não devolvido.',
  INVALID_WARRANTY_TRANSITION: 'O atendimento já mudou de etapa. A tela mostra a situação atual.',
  WARRANTY_RESOLUTION_REQUIRED: 'Escreva como o atendimento terminou.',

  SUPPLIER_NOT_FOUND: 'Este fornecedor não está ativo.',
  PURCHASE_NOT_FOUND: 'Esta compra não foi encontrada.',
  INVALID_PURCHASE_VARIANT: 'Um dos produtos não faz parte desta compra.',
  INVALID_PURCHASE_STATUS: 'Esta compra não aceita mais recebimento.',
  NOTHING_TO_RECEIVE: 'Esta compra não tem nada pendente.',
  RECEIPT_EXCEEDS_PURCHASE: 'A quantidade passa do que falta receber.',
  RETURN_EXCEEDS_RECEIPT: 'A quantidade passa do que foi recebido nesta compra.',
  UNIT_NOT_RETURNABLE: 'Uma das unidades não pode ser devolvida. Confira a situação dela.',
  PURCHASE_CANNOT_CANCEL: 'Esta compra já teve recebimento. Use a devolução ao fornecedor.',
  CATEGORY_NOT_FOUND: 'Esta categoria não existe mais.',
  PRODUCT_NOT_FOUND: 'Este produto não existe mais.',

  USER_STATUS_CHANGE_DENIED: 'Esta conta não pode ser alterada por aqui.',
}

export function toUserError(error: unknown): UserError {
  if (!(error instanceof ApiError)) {
    console.error(error)
    return { code: 'APP', message: 'Algo falhou nesta tela. Nada foi confirmado; tente de novo.' }
  }
  const first = Array.isArray(error.details) ? (error.details[0] as { path?: string } | undefined) : undefined
  // `body.items.0.quantity` aponta para o campo `quantity` do formulário.
  const field = first?.path?.split('.').filter((part) => part !== 'body' && !/^\d+$/.test(part)).at(-1)
  return { code: error.code, field, message: texts[error.code] ?? (error.message || 'O servidor recusou a ação.') }
}
