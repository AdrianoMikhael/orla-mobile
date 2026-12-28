import { GatewayError } from "./transport.js";

/** O que o servico fiscal recebe. Dinheiro em centavos inteiros. */
export type FiscalDocument = {
  /** Id da nota. Serve de chave: repetir o envio com o mesmo id nao pode autorizar duas vezes. */
  id: string; series: number; number: number; issuedAt: Date;
  issuer: {
    legalName: string; tradeName: string | null; taxId: string; stateRegistration: string | null; phone: string | null;
    address: { street: string; number: string; complement?: string; district: string; city: string; state: string; postalCode: string };
  };
  recipient: { taxId: string; kind: "CPF" | "CNPJ" } | null;
  items: Array<{ sku: string; name: string; quantity: number; unitPriceCents: number; totalCents: number }>;
  payment: { method: "CASH" | "PIX" | "CARD_DEBIT" | "CARD_CREDIT" | null; amountCents: number };
  subtotalCents: number; discountCents: number; totalCents: number;
};

export type FiscalResult =
  | { status: "AUTHORIZED"; accessKey: string; protocol: string; consultUrl?: string }
  | { status: "REJECTED"; code: string; message: string };

/** NFC-e ou NF-e, direto na SEFAZ ou por um intermediario. Falha de rede deve virar GatewayError, nunca REJECTED. */
export interface FiscalGateway {
  readonly name: string;
  readonly configured: boolean;
  authorize(input: FiscalDocument & { signal: AbortSignal }): Promise<FiscalResult>;
  cancel(input: { id: string; accessKey: string; protocol: string; reason: string; signal: AbortSignal }): Promise<void>;
}

async function unavailable(): Promise<never> { throw new GatewayError("NOT_CONFIGURED"); }

/** Sem servico escolhido: a nota da loja funciona e as rotas fiscais avisam que falta configurar. */
export const fiscalGateway: FiscalGateway = { name: "none", configured: false, authorize: unavailable, cancel: unavailable };
