/** Ações que o servidor grava hoje, em português. */
const actions: Record<string, string> = {
  'auth.login.success': 'Entrou no sistema', 'auth.login.failure': 'Tentativa de entrada recusada', 'auth.logout': 'Saiu do sistema', 'auth.refresh.reuse': 'Sessão encerrada por segurança',
  'auth.password.reset': 'Redefiniu a senha', 'auth.password.change': 'Trocou a senha', 'auth.mfa.enroll': 'Ligou o autenticador', 'auth.mfa.recover': 'Recuperou o autenticador', 'auth.mfa.recovery.rotate': 'Trocou os códigos de recuperação',
  'staff.invite': 'Convidou para a equipe', 'staff.invitation.accept': 'Aceitou o convite', 'user.status.update': 'Mudou o acesso de uma conta',
  'catalog.category.create': 'Criou uma categoria', 'catalog.category.update': 'Editou uma categoria', 'catalog.product.create': 'Criou um produto', 'catalog.product.update': 'Editou um produto',
  'catalog.variant.create': 'Criou uma variação', 'catalog.variant.update': 'Editou uma variação', 'catalog.supplier.create': 'Criou um fornecedor', 'catalog.supplier.update': 'Editou um fornecedor',
  'inventory.adjust': 'Ajustou o estoque', 'inventory.count': 'Contou o estoque', 'inventory.loss': 'Registrou uma perda', 'inventory.damage': 'Registrou uma avaria', 'inventory.recovery': 'Recuperou unidades',
  'purchase.create': 'Registrou uma compra', 'purchase.receive': 'Recebeu uma compra', 'purchase.return': 'Devolveu ao fornecedor', 'purchase.cancel': 'Cancelou uma compra', 'purchase.supplier_contact.read': 'Viu o contato de um fornecedor',
  'store.sale.record': 'Registrou uma venda', 'store.sale.refund': 'Devolveu uma venda', 'store.cash.open': 'Abriu o caixa', 'store.cash.close': 'Fechou o caixa', 'store.cash.review': 'Revisou um caixa',
  'store.cash.discrepancy': 'Registrou uma ocorrência de caixa', 'store.cash.resolve.recorded': 'Resolveu uma ocorrência de caixa', 'store.cash.resolve.reversed': 'Resolveu uma ocorrência de caixa',
  'store.customer.create': 'Cadastrou um cliente', 'store.customer.update': 'Editou um cliente', 'store.customer.erase': 'Removeu os dados de um cliente', 'store.customer.contact.read': 'Viu o contato de um cliente',
  'store.warranty.open': 'Abriu uma garantia', 'store.warranty.status': 'Mudou a etapa de uma garantia',
  'store.profile.update': 'Mudou os dados da loja', 'store.invoice.issue': 'Emitiu uma nota', 'store.invoice.cancel': 'Cancelou uma nota', 'store.invoice.authorize': 'Enviou uma nota ao governo',
  'order.status.update': 'Mudou a etapa de um pedido', 'order.return.receive': 'Recebeu um pedido de volta', 'order.shipping_address.read': 'Viu o endereço de entrega', 'delivery.request': 'Pediu a entrega',
}
export const actionLabel = (action: string): string => actions[action] ?? 'Outra ação no sistema'
/** Entradas, saídas e senhas: o que costuma encher a lista. */
export const isAccess = (action: string): boolean => action.startsWith('auth.')
