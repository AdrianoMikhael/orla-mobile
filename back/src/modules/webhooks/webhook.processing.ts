export class WebhookWorkError extends Error {
  constructor(readonly code: string, readonly retryable = false) { super(code); }
}

export type WebhookOutcome = { applied: boolean; code: string; orderId?: string };

export function applied(code: string, orderId: string): WebhookOutcome { return { applied: true, code, orderId }; }
export function ignored(code: string): WebhookOutcome { return { applied: false, code }; }
