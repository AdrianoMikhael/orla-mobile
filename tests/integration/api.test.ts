import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import argon2 from "argon2";
import { type UserRole, type UserStatus } from "@prisma/client";
import { generate } from "otplib";
import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { deliveryGateway, emailGateway, paymentGateway } from "../../src/integrations/gateways.js";
import { runIntegrationWorker } from "../../src/integrations/integration.worker.js";
import { GatewayError } from "../../src/integrations/transport.js";
import { decryptField, encryptField, sha256 } from "../../src/lib/crypto.js";
import { logger } from "../../src/lib/logger.js";
import { openPersonalData, sealPersonalData } from "../../src/lib/privacy.crypto.js";
import { prisma } from "../../src/lib/prisma.js";
import { enrollAdminAuthenticator } from "../../src/modules/auth/auth.mfa.js";
import { attachChatSocket } from "../../src/modules/chat/chat.socket.js";
import { runOrderMaintenance, startOrderMaintenance } from "../../src/modules/orders/orders.maintenance.js";
import { protectLegacyData } from "../../src/modules/privacy/privacy.backfill.js";
import { runPrivacyRetention } from "../../src/modules/privacy/privacy.retention.js";
import { runWebhookWorker } from "../../src/modules/webhooks/webhook.worker.js";
import { createMetricsServer } from "../../src/monitoring/server.js";

// Keep exercising historical customer orders and account flows in this isolated suite.
vi.mock("../../src/config/env.js", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("../../src/config/env.js")>();
  return { env: { ...env, staffOnly: false } };
});

const password = "Senha-De-Teste-123!";
const fixturePasswordHash = argon2.hash(password, { type: argon2.argon2id });
const apiPrefix = "/api/v1";
let server: Server;
let chatServer: ReturnType<typeof attachChatSocket>;
let baseUrl: string;

beforeEach(async () => {
  server = createServer(createApp());
  chatServer = attachChatSocket(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Endereço do servidor de teste indisponível.");
  baseUrl = `http://127.0.0.1:${address.port}${apiPrefix}`;
});

afterEach(async () => {
  await chatServer?.close();
});
afterAll(() => prisma.$disconnect());

async function api<T = unknown>(path: string, options: {
  method?: "GET" | "POST" | "PATCH" | "PUT";
  token?: string;
  headers?: Record<string, string>;
  body?: object | string;
} = {}) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: typeof options.body === "string" ? options.body : JSON.stringify(options.body),
    signal: AbortSignal.timeout(10_000),
  });
  const raw = await response.text();
  const body = raw ? JSON.parse(raw) as { data?: T; error?: { code: string; requestId: string }; meta?: { nextCursor?: string | null } } : undefined;
  return { status: response.status, headers: response.headers, body };
}

function data<T>(result: Awaited<ReturnType<typeof api<T>>>, status: number): T {
  expect(result.status).toBe(status);
  if (result.body?.data === undefined) throw new Error("A resposta não tem o campo data.");
  return result.body.data;
}

function refreshCookie(response: { headers: Headers }) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith("orla_refresh="));
  if (!cookie) throw new Error("A resposta não retornou o cookie orla_refresh.");
  return cookie.split(";", 1)[0]!;
}

async function userFixture(role: UserRole = "CUSTOMER", status: UserStatus = "ACTIVE") {
  return prisma.user.create({
    data: {
      email: `teste-${randomUUID()}@example.test`,
      name: "Pessoa de Teste",
      passwordHash: await fixturePasswordHash,
      role,
      status,
      emailVerifiedAt: new Date(),
    },
  });
}

type LoginData = { accessToken: string; user: { id: string; role: UserRole } };
function login(email: string, suppliedPassword = password, otp?: string) {
  return api<LoginData>("/auth/login", { method: "POST", body: { email, password: suppliedPassword, otp } });
}

async function authenticatedUser(role: UserRole = "CUSTOMER") {
  const user = await userFixture(role);
  const enrollment = role === "ADMIN" ? await enrollAdminAuthenticator(user.email) : undefined;
  const otp = enrollment && await generate({ secret: enrollment.secret });
  const result = await login(user.email, password, otp);
  const { accessToken: token } = data(result, 200);
  return { ...user, token, cookie: refreshCookie(result) };
}

function refreshSession(cookie: string) {
  return api<{ accessToken: string }>("/auth/refresh", { method: "POST", headers: { Cookie: cookie } });
}

function logoutSession(cookie: string) {
  return api("/auth/logout", { method: "POST", headers: { Cookie: cookie } });
}

function connectChat(token: string) {
  return io(new URL(baseUrl).origin, { path: "/chat", auth: { token }, autoConnect: false, reconnection: false });
}

function openChat(socket: Socket) {
  return new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    socket.connect();
  });
}

async function variantFixture(
  onHandQuantity: number, tracking: "QUANTITY" | "SERIALIZED" = "QUANTITY", identifierKind: "IMEI" | "SERIAL" = "SERIAL",
) {
  const key = randomUUID();
  return prisma.productVariant.create({
    data: {
      sku: `TEST-${key}`,
      name: "Variação de teste",
      priceCents: 10_000,
      costCents: 7_000,
      onHandQuantity,
      tracking, identifierKind,
      product: { create: {
        slug: `teste-${key}`,
        name: "Produto de teste",
        brand: "Orla Teste",
        category: { create: { slug: `categoria-${key}`, name: "Categoria de teste" } },
      } },
    },
  });
}

type OrderData = {
  id: string;
  userId: string;
  status: string;
  totalCents: number;
  items: { variantId: string; quantity: number; unitPriceCents: number }[];
  payment: { externalId: string; status: string; provider: string; amountCents: number };
  delivery: { status: string; provider: string; quoteCents: number };
};

function createOrder(token: string, variantId: string, key: string = randomUUID(), quantity = 1) {
  return api<OrderData>("/orders", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": key },
    body: {
      items: [{ variantId, quantity }],
      address: {
        recipient: "Pessoa de Teste", postalCode: "01001000", street: "Rua de Teste",
        number: "10", district: "Centro", city: "São Paulo", state: "SP",
      },
    },
  });
}

async function webhook(kind: "payments" | "deliveries", event: object, signed = true, options: {
  drain?: boolean; timestamp?: number; tamperedBody?: string; omitTimestamp?: boolean;
} = {}) {
  const body = JSON.stringify(event);
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const secret = kind === "payments" ? env.PAYMENT_WEBHOOK_SECRET : env.DELIVERY_WEBHOOK_SECRET;
  const signature = signed ? createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex") : "invalid";
  const result = await api(`/webhooks/${kind}/mock`, {
    method: "POST", body: options.tamperedBody ?? body,
    headers: { "x-webhook-signature": signature, ...(options.omitTimestamp ? {} : { "x-webhook-timestamp": timestamp }) },
  });
  if (result.status === 204 && options.drain !== false) await runWebhookWorker();
  return result;
}

function paymentEvent(externalId: string, status: string, orderId?: string) {
  return webhook("payments", { id: randomUUID(), type: "payment.updated", data: { externalId, status, orderId } });
}

function cancelOrder(orderId: string, token: string, admin = false) {
  return api<OrderData>(`${admin ? "/admin" : ""}/orders/${orderId}/cancel`, { method: "POST", token });
}

function fulfill(orderId: string, token: string, status: string) {
  return api(`/admin/orders/${orderId}/status`, { method: "PATCH", token, body: { status } });
}

type PurchaseData = {
  id: string; status: string;
  items: Array<{ id: string; variantId: string; orderedQuantity: number; receivedQuantity: number; returnedQuantity: number }>;
};

type PurchaseLine = { variantId: string; quantity: number; identifiers?: string[]; unitIds?: string[] };
const testImeis = ["000000000000018", "000000000000026", "000000000000034", "000000000000042", "000000000000059"] as const;

function formattedImei(imei: string) {
  return `${imei.slice(0, 8)}-${imei.slice(8, 14)} ${imei.slice(14)}`;
}

async function purchaseFixture(token: string, lines: Array<Pick<PurchaseLine, "variantId" | "quantity">>) {
  const supplier = await prisma.supplier.create({ data: { name: "Fornecedor fictício" }, select: { id: true } });
  return data(await api<PurchaseData>("/admin/purchases", {
    method: "POST", token, body: { supplierId: supplier.id, items: lines.map((line) => ({ ...line, unitCostCents: 6500 })) },
  }), 201);
}

function receivePurchase(id: string, token: string, items: PurchaseLine[], key = randomUUID().toString()) {
  return api<PurchaseData>(`/admin/purchases/${id}/receive`, {
    method: "POST", token, headers: { "Idempotency-Key": key }, body: { items },
  });
}

function returnToSupplier(id: string, token: string, items: PurchaseLine[], key = randomUUID().toString()) {
  return api<PurchaseData>(`/admin/purchases/${id}/returns`, {
    method: "POST", token, headers: { "Idempotency-Key": key }, body: { items, reason: "Conferência com fornecedor" },
  });
}

function inventoryChange(path: "adjustments" | "dispositions" | "counts", token: string, body: object) {
  return api(`/admin/inventory/${path}`, { method: "POST", token, body: { reason: "Conferência de estoque", ...body } });
}

describe("Autenticação", () => {
  it("cadastra, envia a confirmação ao adaptador simulado e ativa a conta uma vez", async () => {
    const send = vi.spyOn(emailGateway, "send").mockResolvedValue(undefined);
    const email = `cadastro-${randomUUID()}@example.test`;
    const payload = { name: "Pessoa de Teste", email: email.toUpperCase(), password };
    const registration = data(await api<{ id: string }>("/auth/register", { method: "POST", body: payload }), 201);
    expect(registration).toMatchObject({ email, status: "PENDING_VERIFICATION", role: "CUSTOMER" });
    expect(registration).not.toHaveProperty("passwordHash");
    expect(send).not.toHaveBeenCalled();
    const queued = await prisma.integrationJob.findFirstOrThrow({ where: { referenceId: registration.id } });
    expect(queued).toMatchObject({ kind: "AUTH_EMAIL", status: "PENDING", provider: "mock", attempts: 0 });
    await Promise.all([runIntegrationWorker(), runIntegrationWorker()]);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: email }));
    expect((await login(email)).body?.error?.code).toBe("USER_NOT_ACTIVE");

    const confirmation = send.mock.calls[0]?.[0].text.match(/: ([A-Za-z0-9_-]+)$/)?.[1];
    if (!confirmation) throw new Error("O e-mail simulado não contém o token de confirmação.");
    expect(queued.payloadCiphertext).not.toContain(confirmation);
    expect(await prisma.integrationJob.findUnique({ where: { id: queued.id } })).toMatchObject({
      status: "COMPLETED", payloadCiphertext: null, attempts: 1,
    });
    const record = await prisma.emailVerificationToken.findFirstOrThrow({ where: { userId: registration.id } });
    expect(record.tokenHash).toBe(createHash("sha256").update(confirmation).digest("hex"));
    const verify = () => api("/auth/verify-email", { method: "POST", body: { token: confirmation } });
    expect((await verify()).status).toBe(204);
    expect(await verify()).toMatchObject({ status: 400, body: { error: { code: "INVALID_VERIFICATION_TOKEN" } } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: registration.id } })).status).toBe("ACTIVE");
    expect(data(await login(email), 200).user.id).toBe(registration.id);
    expect((await api("/auth/register", { method: "POST", body: payload })).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("valida credenciais, rotaciona o refresh token e revoga a sessão no logout", async () => {
    const user = await userFixture();
    expect(await login(user.email, "Senha incorreta")).toMatchObject({
      status: 401, body: { error: { code: "INVALID_CREDENTIALS" } },
    });
    const result = await login(user.email);
    const { accessToken } = data(result, 200);
    expect(result.headers.getSetCookie().join(" ")).toMatch(/HttpOnly/i);
    expect((await api("/orders/mine", { token: accessToken })).status).toBe(200);
    const oldCookie = refreshCookie(result);
    const rotated = await refreshSession(oldCookie);
    expect(data(rotated, 200).accessToken).toEqual(expect.any(String));
    const newCookie = refreshCookie(rotated);
    expect(newCookie).not.toBe(oldCookie);
    const logout = await logoutSession(newCookie);
    expect(logout.status).toBe(204);
    expect(logout.headers.getSetCookie().join(" ")).toContain("orla_refresh=;");
    expect(await refreshSession(newCookie)).toMatchObject({ status: 401, body: { error: { code: "INVALID_REFRESH_TOKEN" } } });
    const session = await prisma.refreshSession.findFirstOrThrow({ where: { userId: user.id } });
    expect(session.revokedAt).toBeInstanceOf(Date);
    expect((await api("/orders/mine", { token: accessToken })).status).toBe(401);
    const logs = await prisma.auditLog.findMany({ where: { actorUserId: user.id }, select: { action: true } });
    expect(logs).toEqual(expect.arrayContaining([{ action: "auth.login.success" }, { action: "auth.logout" }]));
  });

  it("rejeita login e renovação de uma conta bloqueada", async () => {
    const user = await authenticatedUser();
    await prisma.user.update({ where: { id: user.id }, data: { status: "BLOCKED" } });
    expect((await api("/orders/mine", { token: user.token })).status).toBe(401);
    expect(await login(user.email)).toMatchObject({ status: 403, body: { error: { code: "USER_NOT_ACTIVE" } } });
    expect(await api("/auth/refresh", { method: "POST", headers: { Cookie: user.cookie } })).toMatchObject({
      status: 401, body: { error: { code: "INVALID_REFRESH_TOKEN" } },
    });
  });

  it("detecta renovação concorrente e revoga somente a sessão que reutilizou o token", async () => {
    const user = await authenticatedUser();
    const anotherLogin = data(await login(user.email), 200);
    const attempts = await Promise.all([refreshSession(user.cookie), refreshSession(user.cookie)]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 401]);
    const renewed = attempts.find(({ status }) => status === 200)!;
    expect((await refreshSession(refreshCookie(renewed))).status).toBe(401);
    expect((await api("/orders/mine", { token: data(renewed, 200).accessToken })).status).toBe(401);
    expect((await api("/orders/mine", { token: anotherLogin.accessToken })).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: "auth.refresh.reuse", actorUserId: user.id } })).toBe(1);
  });

  it("limita tentativas de login por conta e registra falhas sem guardar credenciais", async () => {
    const user = await userFixture();
    const previous = await prisma.auditLog.count({ where: { action: "auth.login.failure" } });
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await login(user.email.toUpperCase(), "Senha errada")).status).toBe(401);
    }
    const denied = await login(user.email);
    expect(denied).toMatchObject({ status: 429, body: { error: { code: "LOGIN_RATE_LIMITED" } } });
    expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await prisma.auditLog.count({ where: { action: "auth.login.failure" } })).toBe(previous + 5);
    expect(await prisma.auditLog.findFirst({
      where: { action: "auth.login.failure" }, orderBy: { id: "desc" }, select: { metadata: true },
    })).toEqual({ metadata: { reason: "credentials" } });
  });

  it("exige um autenticador do administrador e aceita cada código TOTP somente uma vez", async () => {
    const admin = await userFixture("ADMIN");
    expect(await login(admin.email)).toMatchObject({ status: 403, body: { error: { code: "MFA_SETUP_REQUIRED" } } });
    const enrollment = await enrollAdminAuthenticator(admin.email);
    expect(new URL(enrollment.uri).searchParams.get("secret")).toBe(enrollment.secret);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: admin.id }, select: { mfaSecretEncrypted: true } });
    expect(saved.mfaSecretEncrypted).toBeTruthy();
    expect(saved.mfaSecretEncrypted).not.toContain(enrollment.secret);
    await expect(enrollAdminAuthenticator(admin.email)).rejects.toMatchObject({ code: "MFA_ENROLLMENT_UNAVAILABLE" });
    const missing = await login(admin.email);
    expect(missing).toMatchObject({ status: 401, body: { error: { code: "MFA_REQUIRED" } } });
    expect(missing.headers.getSetCookie()).toEqual([]);

    const otp = await generate({ secret: enrollment.secret });
    const responses = await Promise.all([login(admin.email, password, otp), login(admin.email, password, otp)]);
    const allowed = responses.find(({ status }) => status === 200)!;
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);
    expect(responses.find(({ status }) => status === 401)?.body?.error?.code).toBe("INVALID_MFA_CODE");
    const token = data(allowed, 200).accessToken;
    expect((await api("/admin/dashboard", { token })).status).toBe(200);
    expect((await refreshSession(refreshCookie(allowed))).status).toBe(200);
  });

  it("nega acesso e renovação de sessão antiga promovida para administrador", async () => {
    const user = await authenticatedUser();
    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
    expect((await api("/admin/dashboard", { token: user.token })).status).toBe(401);
    expect((await refreshSession(user.cookie)).status).toBe(401);
  });

  it("recupera a senha com resposta genérica e token de uso único, revogando as sessões", async () => {
    const send = vi.spyOn(emailGateway, "send").mockResolvedValue(undefined);
    const user = await authenticatedUser();
    const other = await login(user.email);
    const request = (email: string) => api("/auth/forgot-password", { method: "POST", body: { email } });
    const absent = await request(`ausente-${randomUUID()}@example.test`);
    const known = await request(user.email.toUpperCase());
    expect(known.status).toBe(202);
    expect(known.body).toEqual(absent.body);
    expect(absent.status).toBe(202);
    expect((await request(user.email)).status).toBe(202);
    expect(send).not.toHaveBeenCalled();
    await runIntegrationWorker();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: user.email }));
    const token = send.mock.calls[0]?.[0].text.match(/: ([A-Za-z0-9_-]+)$/)?.[1];
    if (!token) throw new Error("Código de recuperação ausente no e-mail simulado.");
    const record = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(record.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(record.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const newPassword = "Nova-Senha-Segura-456!";
    const reset = () => api("/auth/reset-password", { method: "POST", body: { token, newPassword } });
    const attempts = await Promise.all([reset(), reset()]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([204, 400]);
    expect(attempts.find(({ status }) => status === 400)?.body?.error?.code).toBe("INVALID_RESET_TOKEN");
    expect((await api("/orders/mine", { token: user.token })).status).toBe(401);
    expect((await refreshSession(refreshCookie(other))).status).toBe(401);
    expect((await login(user.email)).status).toBe(401);
    expect((await login(user.email, newPassword)).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: "auth.password.reset", actorUserId: user.id } })).toBe(1);
  });

  it("exige a senha atual para alterar a senha e encerra todas as sessões da conta", async () => {
    const user = await authenticatedUser();
    const other = await login(user.email);
    const change = (currentPassword: string) => api("/auth/change-password", {
      method: "POST", token: user.token, body: { currentPassword, newPassword: "Outra-Senha-Nova-456!" },
    });
    expect((await change("Senha errada")).status).toBe(401);
    expect((await api("/orders/mine", { token: user.token })).status).toBe(200);
    expect((await change(password)).status).toBe(204);
    expect((await api("/orders/mine", { token: user.token })).status).toBe(401);
    expect((await refreshSession(refreshCookie(other))).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: "auth.password.change", actorUserId: user.id } })).toBe(1);
  });

  it("rejeita código de recuperação expirado sem mudar a senha ou encerrar a sessão", async () => {
    const user = await authenticatedUser();
    const token = randomBytes(48).toString("base64url");
    await prisma.passwordResetToken.create({
      data: { tokenHash: createHash("sha256").update(token).digest("hex"), userId: user.id, expiresAt: new Date(Date.now() - 1000) },
    });
    const reset = await api("/auth/reset-password", {
      method: "POST", body: { token, newPassword: "Senha-Nao-Aplicada-123!" },
    });
    expect(reset).toMatchObject({ status: 400, body: { error: { code: "INVALID_RESET_TOKEN" } } });
    expect((await api("/orders/mine", { token: user.token })).status).toBe(200);
    expect((await login(user.email)).status).toBe(200);
  });
});

describe("Permissões administrativas", () => {
  it("exige autenticação no painel", async () => {
    expect((await api("/admin/dashboard")).status).toBe(401);
  });

  it.each([
    ["CUSTOMER", 403, 403, 403],
    ["STAFF", 200, 403, 403],
    ["MANAGER", 200, 200, 200],
    ["ADMIN", 200, 200, 200],
  ] as const)("%s tem os acessos previstos a estoque, painel e compras", async (role, inventory, dashboard, purchases) => {
    const { token } = await authenticatedUser(role);
    expect((await api("/admin/inventory", { token })).status).toBe(inventory);
    expect((await api("/admin/dashboard", { token })).status).toBe(dashboard);
    expect((await api("/admin/purchases", { token })).status).toBe(purchases);
  });

  it("registra quem bloqueou a conta e mantém sessões antigas revogadas após desbloqueio", async () => {
    const admin = await authenticatedUser("ADMIN");
    const manager = await authenticatedUser("MANAGER");
    const user = await authenticatedUser();
    const status = (token: string, value: "ACTIVE" | "BLOCKED") => api(`/admin/users/${user.id}/status`, {
      method: "PATCH", token, body: { status: value },
    });
    expect((await status(manager.token, "BLOCKED")).status).toBe(403);
    expect((await status(admin.token, "BLOCKED")).status).toBe(200);
    expect((await api("/orders/mine", { token: user.token })).status).toBe(401);
    expect((await status(admin.token, "ACTIVE")).status).toBe(200);
    expect((await refreshSession(user.cookie)).status).toBe(401);
    expect((await api("/orders/mine", { token: user.token })).status).toBe(401);
    expect((await login(user.email)).status).toBe(200);
    const audit = await prisma.auditLog.findMany({
      where: { action: "user.status.update", entityId: user.id }, orderBy: { id: "asc" },
      select: { actorUserId: true, metadata: true },
    });
    expect(audit).toEqual([
      { actorUserId: admin.id, metadata: { from: "ACTIVE", to: "BLOCKED" } },
      { actorUserId: admin.id, metadata: { from: "BLOCKED", to: "ACTIVE" } },
    ]);
  });
});

describe("Pedidos e estoque", () => {
  it("cria, reserva e lista somente os pedidos do cliente, sem duplicar na repetição", async () => {
    const buyer = await authenticatedUser();
    const outsider = await authenticatedUser();
    const variant = await variantFixture(2);
    const key = randomUUID();
    const order = data(await createOrder(buyer.token, variant.id, key), 201);
    expect(order).toMatchObject({
      userId: buyer.id, status: "PENDING_PAYMENT", totalCents: 11_990,
      items: [{ variantId: variant.id, quantity: 1, unitPriceCents: 10_000 }],
      payment: { provider: "mock", status: "PENDING", amountCents: 11_990 },
      delivery: { provider: "mock", status: "QUOTED", quoteCents: 1_990 },
    });
    expect(data(await createOrder(buyer.token, variant.id, key), 201).id).toBe(order.id);
    expect(await createOrder(buyer.token, variant.id, key, 2)).toMatchObject({
      status: 409, body: { error: { code: "IDEMPOTENCY_CONFLICT" } },
    });
    expect(data(await api<OrderData>(`/orders/${order.id}`, { token: buyer.token }), 200).id).toBe(order.id);
    expect((await api(`/orders/${order.id}`, { token: outsider.token })).status).toBe(404);
    expect(data(await api<OrderData[]>("/orders/mine", { token: outsider.token }), 200)).toEqual([]);
    expect(data(await api<OrderData[]>("/orders/mine", { token: buyer.token }), 200)).toHaveLength(1);
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 2, reservedQuantity: 1,
    });
  });

  it("audita o ajuste e rejeita retirada que afetaria uma reserva", async () => {
    const staff = await authenticatedUser("STAFF");
    const buyer = await authenticatedUser();
    const variant = await variantFixture(0);
    const adjust = (quantity: number, token = staff.token) => api("/admin/inventory/adjustments", {
      method: "POST", token, body: { variantId: variant.id, quantity, reason: "Ajuste de teste" },
    });
    expect((await adjust(2, buyer.token)).status).toBe(403);
    expect((await adjust(2)).status).toBe(201);
    data(await createOrder(buyer.token, variant.id), 201);
    expect(await adjust(-2)).toMatchObject({ status: 409, body: { error: { code: "INSUFFICIENT_STOCK" } } });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 2, reservedQuantity: 1,
    });
    const audit = await prisma.auditLog.findMany({ where: { entityId: variant.id, action: "inventory.adjust" } });
    expect(audit).toMatchObject([{ actorUserId: staff.id, metadata: { quantity: 2 } }]);
  });

  it("reserva apenas uma vez quando dois clientes disputam a última unidade", async () => {
    const buyerOne = await authenticatedUser();
    const buyerTwo = await authenticatedUser();
    const variant = await variantFixture(1);
    const results = await Promise.all([createOrder(buyerOne.token, variant.id), createOrder(buyerTwo.token, variant.id)]);
    const statuses = results.map((result) => result.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(results.find((result) => result.status === 409)?.body?.error?.code).toBe("INSUFFICIENT_STOCK");
    expect(await prisma.orderItem.count({ where: { variantId: variant.id } })).toBe(1);
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 1,
    });
    expect(await createOrder(buyerTwo.token, variant.id)).toMatchObject({
      status: 409, body: { error: { code: "INSUFFICIENT_STOCK" } },
    });
  });

  it("cancela em concorrência e libera somente a reserva do pedido do próprio cliente", async () => {
    const buyer = await authenticatedUser();
    const other = await authenticatedUser();
    const variant = await variantFixture(3);
    const order = data(await createOrder(buyer.token, variant.id, randomUUID(), 2), 201);
    data(await createOrder(other.token, variant.id), 201);
    expect((await cancelOrder(order.id, other.token)).status).toBe(404);
    expect((await cancelOrder(order.id, other.token, true)).status).toBe(403);

    const cancellations = await Promise.all([cancelOrder(order.id, buyer.token), cancelOrder(order.id, buyer.token)]);
    for (const cancelled of cancellations) {
      expect(data(cancelled, 200)).toMatchObject({
        status: "CANCELLED", payment: { status: "CANCELLED", checkoutUrl: null }, delivery: { status: "CANCELLED" },
      });
    }
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 3, reservedQuantity: 1,
    });
    expect(await prisma.stockMovement.findMany({
      where: { referenceType: "Order", referenceId: order.id }, orderBy: { createdAt: "asc" }, select: { type: true, quantity: true },
    })).toEqual([{ type: "SALE_RESERVATION", quantity: 2 }, { type: "SALE_RELEASE", quantity: 2 }]);
    const current = data(await api<OrderData>(`/orders/${order.id}`, { token: buyer.token }), 200);
    expect(current).toMatchObject({ statusHistory: [
      { fromStatus: null, toStatus: "PENDING_PAYMENT", reason: "ORDER_CREATED" },
      { fromStatus: "PENDING_PAYMENT", toStatus: "CANCELLED", reason: "CUSTOMER_CANCELLED" },
    ] });
  });

  it("trata duas submissões com a mesma chave mesmo quando existe somente uma unidade", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const checkout = vi.spyOn(paymentGateway, "createCheckout");
    const key = randomUUID();
    const results = await Promise.all([createOrder(buyer.token, variant.id, key), createOrder(buyer.token, variant.id, key)]);
    expect(data(results[0]!, 201).id).toBe(data(results[1]!, 201).id);
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(await prisma.orderItem.count({ where: { variantId: variant.id } })).toBe(1);
  });

  it("expira pedidos não pagos no processamento automático e libera uma unidade serializada", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1, "SERIALIZED");
    const serial = randomUUID();
    const unit = await prisma.inventoryUnit.create({ data: {
      variantId: variant.id, encryptedIdentifier: encryptField(serial), identifierHash: sha256(serial), identifierLastFour: serial.slice(-4),
    } });
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect(await prisma.inventoryUnit.findUnique({ where: { id: unit.id } })).toMatchObject({ status: "RESERVED" });
    await prisma.order.update({ where: { id: order.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    const stop = startOrderMaintenance();
    await stop();
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "CANCELLED" });
    expect(await prisma.orderStatusHistory.findFirst({
      where: { orderId: order.id, toStatus: "CANCELLED" },
    })).toMatchObject({ reason: "PAYMENT_EXPIRED" });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 0,
    });
    expect(await prisma.inventoryUnit.findUnique({ where: { id: unit.id } })).toMatchObject({ status: "AVAILABLE" });
    expect(data(await createOrder(buyer.token, variant.id), 201).items).toMatchObject([{ unitId: unit.id }]);
  });

  it("desfaz a reserva quando não consegue abrir o checkout", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    vi.spyOn(paymentGateway, "createCheckout").mockRejectedValueOnce(new Error("Provedor indisponível no teste"));
    const key = randomUUID();
    expect(await createOrder(buyer.token, variant.id, key)).toMatchObject({
      status: 503, body: { error: { code: "CHECKOUT_UNAVAILABLE" } },
    });
    expect(data(await createOrder(buyer.token, variant.id, key), 201)).toMatchObject({
      status: "CANCELLED", payment: { status: "FAILED", checkoutUrl: null },
    });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 0,
    });
    data(await createOrder(buyer.token, variant.id), 201);
  });

  it("fecha a janela entre checkout e cancelamento enquanto o provedor ainda está respondendo", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    let finishCheckout!: (value: { externalId: string; checkoutUrl: string }) => void;
    const delayed = new Promise<Awaited<ReturnType<typeof paymentGateway.createCheckout>>>((resolve) => { finishCheckout = resolve; });
    const original = vi.spyOn(paymentGateway, "createCheckout").mockReturnValueOnce(delayed);
    const result = createOrder(buyer.token, variant.id);
    await vi.waitFor(() => expect(original).toHaveBeenCalledTimes(1));
    const id = original.mock.calls[0]![0].orderId;
    const externalId = `pay_mock_${id}`;
    try {
      expect(data(await cancelOrder(id, buyer.token), 200).status).toBe("CANCELLED");
    } finally {
      finishCheckout({ externalId, checkoutUrl: "http://localhost/checkout-de-teste" });
    }
    expect(data(await result, 201)).toMatchObject({
      status: "CANCELLED", payment: { externalId, checkoutUrl: null, actions: [{ kind: "CANCEL_CHECKOUT", status: "PENDING" }] },
    });
  });

  it("libera a reserva quando o provedor recusa o pagamento", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect((await paymentEvent(order.payment.externalId, "authorized")).status).toBe(204);
    expect((await paymentEvent(order.payment.externalId, "failed")).status).toBe(204);
    expect(await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } })).toMatchObject({
      status: "CANCELLED", payment: { status: "FAILED", checkoutUrl: null },
    });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 0,
    });
  });

  it("concilia a confirmação pós-timeout pelo identificador do pedido e evita vender a mesma reserva", async () => {
    const buyer = await authenticatedUser();
    const other = await authenticatedUser();
    const variant = await variantFixture(1);
    vi.spyOn(paymentGateway, "createCheckout").mockRejectedValueOnce(new Error("Timeout simulado"));
    const key = randomUUID();
    expect((await createOrder(buyer.token, variant.id, key)).status).toBe(503);
    const failed = data(await createOrder(buyer.token, variant.id, key), 201);
    const newOrder = data(await createOrder(other.token, variant.id), 201);
    expect((await paymentEvent(`pay_mock_${failed.id}`, "paid", failed.id)).status).toBe(204);
    await runOrderMaintenance();
    expect(await prisma.order.findUnique({ where: { id: failed.id } })).toMatchObject({ status: "REFUNDED" });
    expect(await prisma.order.findUnique({ where: { id: newOrder.id } })).toMatchObject({ status: "PENDING_PAYMENT" });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 1,
    });
  });

  it("passa a confirmação tardia para reembolso mantendo o estoque disponível", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    await prisma.order.update({ where: { id: order.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "CANCELLED" });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 0,
    });
    await runOrderMaintenance();
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "REFUNDED" });
    expect(await prisma.paymentAction.count({
      where: { kind: "REFUND", status: "COMPLETED", payment: { orderId: order.id } },
    })).toBe(1);
  });

  it("repete um reembolso indisponível sem duplicar a operação nem reservar estoque novamente", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    expect((await fulfill(order.id, manager.token, "PACKING")).status).toBe(200);
    expect(data(await cancelOrder(order.id, manager.token, true), 200)).toMatchObject({
      status: "CANCELLED", payment: { status: "PAID", actions: [{ kind: "REFUND", status: "PENDING" }] },
    });
    const refund = vi.spyOn(paymentGateway, "refund").mockRejectedValueOnce(new Error("Falha transitória"));
    await runOrderMaintenance();
    const action = await prisma.paymentAction.findFirstOrThrow({ where: { payment: { orderId: order.id }, kind: "REFUND" } });
    expect(action).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(action.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    await prisma.paymentAction.update({ where: { id: action.id }, data: { nextAttemptAt: new Date() } });
    await Promise.all([runOrderMaintenance(), runOrderMaintenance()]);
    expect(refund.mock.calls.map(([call]) => call.idempotencyKey)).toEqual([action.id, action.id]);
    expect(await prisma.paymentAction.findUnique({ where: { id: action.id } })).toMatchObject({ status: "COMPLETED", attempts: 2 });
    expect(data(await cancelOrder(order.id, buyer.token), 200).status).toBe("REFUNDED");
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 0,
    });
  });

  it("reintegra o estoque de uma devolução total só após o recebimento confirmado", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(0, "SERIALIZED", "IMEI");
    const purchase = await purchaseFixture(manager.token, [{ variantId: variant.id, quantity: 1 }]);
    const imei = "000000000000067";
    expect((await receivePurchase(purchase.id, manager.token, [{ variantId: variant.id, quantity: 1, identifiers: [imei] }])).status).toBe(200);
    const unit = await prisma.inventoryUnit.findFirstOrThrow({ where: { variantId: variant.id } });
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    for (const status of ["PACKING", "READY_FOR_DELIVERY", "SHIPPED", "DELIVERED"]) {
      expect((await fulfill(order.id, manager.token, status)).status).toBe(200);
    }
    expect((await cancelOrder(order.id, buyer.token)).status).toBe(409);
    expect(await prisma.inventoryUnit.findUnique({ where: { id: unit.id } })).toMatchObject({ status: "SOLD" });
    expect((await api(`/orders/${order.id}/return`, {
      method: "POST", token: buyer.token, body: { reason: "Devolução integral para teste" },
    })).status).toBe(200);
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 0, reservedQuantity: 0,
    });
    const receive = (token: string) => api(`/admin/orders/${order.id}/return/receive`, { method: "POST", token });
    expect((await receive(buyer.token)).status).toBe(403);
    for (const result of await Promise.all([receive(manager.token), receive(manager.token)])) expect(result.status).toBe(200);
    await runOrderMaintenance();
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "REFUNDED" });
    expect(await prisma.stockMovement.count({ where: { referenceId: order.id, type: "RETURN" } })).toBe(1);
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 1, reservedQuantity: 0,
    });
    expect(await prisma.inventoryUnit.findUnique({ where: { id: unit.id } })).toMatchObject({ status: "AVAILABLE" });
  });
});

describe("Estoque, IMEI e compras de fornecedores", () => {
  it("impede saldos negativos ou reservas acima do estoque no PostgreSQL", async () => {
    const variant = await variantFixture(2);
    await expect(prisma.$executeRaw`
      UPDATE "ProductVariant" SET "onHandQuantity" = -1 WHERE id = ${variant.id}::uuid
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    await expect(prisma.$executeRaw`
      UPDATE "ProductVariant" SET "reservedQuantity" = -1 WHERE id = ${variant.id}::uuid
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    await expect(prisma.$executeRaw`
      UPDATE "ProductVariant" SET "reservedQuantity" = 3 WHERE id = ${variant.id}::uuid
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      onHandQuantity: 2, reservedQuantity: 0,
    });
  });

  it("recebe a compra em lotes e não duplica o saldo com requisições simultâneas", async () => {
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(0);
    const purchase = await purchaseFixture(manager.token, [{ variantId: variant.id, quantity: 4 }]);
    const batch = [{ variantId: variant.id, quantity: 2 }];
    const key = randomUUID();
    const call = () => receivePurchase(purchase.id, manager.token, batch, key);
    for (const result of await Promise.all([call(), call()])) expect(data(result, 200)).toMatchObject({
      status: "PARTIALLY_RECEIVED", items: [{ receivedQuantity: 2 }],
    });
    expect(await receivePurchase(purchase.id, manager.token, [{ ...batch[0]!, quantity: 1 }], key)).toMatchObject({
      status: 409, body: { error: { code: "IDEMPOTENCY_CONFLICT" } },
    });
    const competing = await Promise.all([
      receivePurchase(purchase.id, manager.token, batch), receivePurchase(purchase.id, manager.token, batch),
    ]);
    expect(competing.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(data(competing.find(({ status }) => status === 200)!, 200)).toMatchObject({
      status: "RECEIVED", items: [{ receivedQuantity: 4, returnedQuantity: 0 }],
    });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({ onHandQuantity: 4, costCents: 6500 });
    expect(await prisma.auditLog.count({ where: { entityId: purchase.id, action: "purchase.receive", actorUserId: manager.id } })).toBe(2);
    const item = purchase.items[0]!;
    await expect(prisma.$executeRaw`
      UPDATE "PurchaseOrderItem" SET "returnedQuantity" = 5 WHERE id = ${item.id}::uuid
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
  });

  it("valida dígito do IMEI, mascara a API e permite só uma venda da última unidade", async () => {
    const manager = await authenticatedUser("MANAGER");
    const buyerOne = await authenticatedUser();
    const buyerTwo = await authenticatedUser();
    const variant = await variantFixture(0, "SERIALIZED", "IMEI");
    const purchase = await purchaseFixture(manager.token, [{ variantId: variant.id, quantity: 1 }]);
    const imei = testImeis[0];
    const malformed = await api("/admin/inventory/adjustments", {
      method: "POST", token: manager.token, body: `{"identifiers":["${imei}"]`,
    });
    expect(malformed).toMatchObject({ status: 400, body: { error: { code: "INVALID_JSON" } } });
    expect(JSON.stringify(malformed.body)).not.toContain(imei);
    expect(await receivePurchase(purchase.id, manager.token, [{ variantId: variant.id, quantity: 1, identifiers: [`${imei.slice(0, -1)}9`] }]))
      .toMatchObject({ status: 400, body: { error: { code: "INVALID_IMEI" } } });
    expect(await prisma.inventoryUnit.count({ where: { variantId: variant.id } })).toBe(0);
    const key = randomUUID();
    expect((await receivePurchase(purchase.id, manager.token, [{ variantId: variant.id, quantity: 1, identifiers: [formattedImei(imei)] }], key)).status).toBe(200);
    expect((await receivePurchase(purchase.id, manager.token, [{ variantId: variant.id, quantity: 1, identifiers: [imei] }], key)).status).toBe(200);

    const unit = await prisma.inventoryUnit.findFirstOrThrow({ where: { variantId: variant.id } });
    expect(decryptField(unit.encryptedIdentifier)).toBe(imei);
    expect(unit.identifierHash).not.toBe(sha256(imei));
    expect(unit.sourcePurchaseItemId).toBe(purchase.items[0]!.id);
    const listing = await api<unknown[]>(`/admin/inventory/variants/${variant.id}/units`, { token: manager.token });
    expect(data(listing, 200)).toMatchObject([{ id: unit.id, identifier: `****${imei.slice(-4)}`, status: "AVAILABLE" }]);
    expect(JSON.stringify(listing.body)).not.toContain(imei);
    expect(JSON.stringify(listing.body)).not.toContain("identifierHash");
    expect(JSON.stringify(listing.body)).not.toContain("encryptedIdentifier");
    expect((await api(`/admin/inventory/variants/${variant.id}/units`, { token: buyerOne.token })).status).toBe(403);

    const orders = await Promise.all([createOrder(buyerOne.token, variant.id), createOrder(buyerTwo.token, variant.id)]);
    expect(orders.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(orders.find(({ status }) => status === 409)?.body?.error?.code).toBe("INSUFFICIENT_STOCK");
    expect(await prisma.orderItem.count({ where: { unitId: unit.id } })).toBe(1);
    expect(await prisma.inventoryUnit.findUnique({ where: { id: unit.id } })).toMatchObject({ status: "RESERVED" });
  });

  it("impede o mesmo IMEI em dois recebimentos simultâneos, mesmo em variações diferentes", async () => {
    const manager = await authenticatedUser("MANAGER");
    const one = await variantFixture(0, "SERIALIZED", "IMEI");
    const two = await variantFixture(0, "SERIALIZED", "IMEI");
    const plainOne = await variantFixture(0);
    const plainTwo = await variantFixture(0);
    const purchaseOne = await purchaseFixture(manager.token, [{ variantId: one.id, quantity: 1 }, { variantId: plainOne.id, quantity: 2 }]);
    const purchaseTwo = await purchaseFixture(manager.token, [{ variantId: two.id, quantity: 1 }, { variantId: plainTwo.id, quantity: 2 }]);
    const shared = testImeis[1];
    const results = await Promise.all([
      receivePurchase(purchaseOne.id, manager.token, [{ variantId: one.id, quantity: 1, identifiers: [shared] }, { variantId: plainOne.id, quantity: 2 }]),
      receivePurchase(purchaseTwo.id, manager.token, [{ variantId: two.id, quantity: 1, identifiers: [formattedImei(shared)] }, { variantId: plainTwo.id, quantity: 2 }]),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(results.find(({ status }) => status === 409)?.body?.error?.code).toBe("IDENTIFIER_IN_USE");
    const ids = [purchaseOne.id, purchaseTwo.id];
    expect(await prisma.purchaseStockOperation.count({ where: { purchaseId: { in: ids } } })).toBe(1);
    expect(await prisma.purchaseOrder.count({ where: { id: { in: ids }, status: "ORDERED" } })).toBe(1);
    expect(await prisma.inventoryUnit.count({ where: { variantId: { in: [one.id, two.id] } } })).toBe(1);
    const balances = await prisma.productVariant.findMany({
      where: { id: { in: [plainOne.id, plainTwo.id] } }, select: { onHandQuantity: true },
    });
    expect(balances.map(({ onHandQuantity }) => onHandQuantity).sort()).toEqual([0, 2]);
  });

  it("aceita recebimento integral legado e reconhece um IMEI com hash anterior", async () => {
    const manager = await authenticatedUser("MANAGER");
    const existing = await variantFixture(1, "SERIALIZED", "IMEI");
    const incoming = await variantFixture(0, "SERIALIZED", "IMEI");
    const imei = testImeis[2];
    await prisma.inventoryUnit.create({ data: {
      variantId: existing.id, encryptedIdentifier: encryptField(imei), identifierHash: sha256(imei), identifierLastFour: imei.slice(-4),
    } });
    const purchase = await purchaseFixture(manager.token, [{ variantId: incoming.id, quantity: 1 }]);
    const legacy = (identifier: string) => api<PurchaseData>(`/admin/purchases/${purchase.id}/receive`, {
      method: "POST", token: manager.token, body: { serializedItems: [{ variantId: incoming.id, identifiers: [identifier] }] },
    });
    expect(await legacy(formattedImei(imei))).toMatchObject({ status: 409, body: { error: { code: "IDENTIFIER_IN_USE" } } });
    const alternate = testImeis[3];
    expect(data(await legacy(alternate), 200).status).toBe("RECEIVED");
    expect(data(await legacy(formattedImei(alternate)), 200).items[0]?.receivedQuantity).toBe(1);
    expect(await prisma.inventoryUnit.count({ where: { variantId: incoming.id } })).toBe(1);
  });

  it("protege a unidade reservada durante avaria, recuperação e inventário de IMEI", async () => {
    const manager = await authenticatedUser("MANAGER");
    const staff = await authenticatedUser("STAFF");
    const buyer = await authenticatedUser();
    const variant = await variantFixture(0, "SERIALIZED", "IMEI");
    const first = "000000000000075";
    const second = "000000000000083";
    expect((await inventoryChange("adjustments", staff.token, { variantId: variant.id, quantity: 2, identifiers: [first, second] })).status).toBe(201);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const reserved = await prisma.inventoryUnit.findFirstOrThrow({ where: { variantId: variant.id, status: "RESERVED" } });
    const free = await prisma.inventoryUnit.findFirstOrThrow({ where: { variantId: variant.id, status: "AVAILABLE" } });
    const disposition = (token: string, kind: "DAMAGE" | "RECOVERY" | "LOSS", id: string) => inventoryChange("dispositions", token, {
      variantId: variant.id, kind, quantity: 1, unitIds: [id],
    });
    expect((await disposition(staff.token, "LOSS", free.id)).status).toBe(403);
    expect((await disposition(manager.token, "DAMAGE", reserved.id)).status).toBe(409);
    expect((await disposition(manager.token, "DAMAGE", free.id)).status).toBe(201);
    expect(await prisma.inventoryUnit.findUnique({ where: { id: free.id } })).toMatchObject({ status: "QUARANTINE" });
    expect((await disposition(manager.token, "RECOVERY", free.id)).status).toBe(201);
    const snapshot = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
    const count = (id: string) => inventoryChange("counts", manager.token, {
      variantId: variant.id, countedQuantity: 1, expectedStockVersion: snapshot.stockVersion, unitIds: [id],
    });
    expect((await count(free.id)).status).toBe(409);
    expect((await count(reserved.id)).status).toBe(201);
    expect(await prisma.inventoryUnit.findUnique({ where: { id: free.id } })).toMatchObject({ status: "LOST" });
    expect(await count(reserved.id)).toMatchObject({ status: 409, body: { error: { code: "INVENTORY_COUNT_STALE" } } });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({ onHandQuantity: 1, reservedQuantity: 1 });
    expect((await cancelOrder(order.id, buyer.token)).status).toBe(200);
    const audit = await prisma.auditLog.findMany({ where: { entityId: variant.id }, select: { action: true, metadata: true } });
    expect(audit.map(({ action }) => action).sort()).toEqual([
      "inventory.adjust", "inventory.count", "inventory.damage", "inventory.recovery",
    ]);
    expect(JSON.stringify(audit)).not.toContain(first);
    expect(JSON.stringify(audit)).not.toContain(second);
  });

  it("rejeita contagem baseada em um saldo antigo mesmo quando a quantidade volta ao valor anterior", async () => {
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(3);
    expect((await inventoryChange("adjustments", manager.token, { variantId: variant.id, quantity: 1 })).status).toBe(201);
    expect((await inventoryChange("adjustments", manager.token, { variantId: variant.id, quantity: -1 })).status).toBe(201);
    const current = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(current.onHandQuantity).toBe(variant.onHandQuantity);
    expect(current.stockVersion).toBe(variant.stockVersion + 2);
    const count = (expectedStockVersion: number) => inventoryChange("counts", manager.token, {
      variantId: variant.id, countedQuantity: 2, expectedStockVersion,
    });
    expect(await count(variant.stockVersion)).toMatchObject({ status: 409, body: { error: { code: "INVENTORY_COUNT_STALE" } } });
    expect((await count(current.stockVersion)).status).toBe(201);
  });

  it("apenas uma entre a perda de estoque e a compra concorrente pode retirar a última unidade", async () => {
    const manager = await authenticatedUser("MANAGER");
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const results = await Promise.all([
      inventoryChange("dispositions", manager.token, { variantId: variant.id, kind: "LOSS", quantity: 1 }),
      createOrder(buyer.token, variant.id),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const expected = results[0].status === 201 ? { onHandQuantity: 0, reservedQuantity: 0 } : { onHandQuantity: 1, reservedQuantity: 1 };
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject(expected);
  });

  it("devolve só unidades da compra e não baixa duas vezes uma peça já em quarentena", async () => {
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(0, "SERIALIZED", "IMEI");
    const purchase = await purchaseFixture(manager.token, [{ variantId: variant.id, quantity: 1 }]);
    const otherPurchase = await purchaseFixture(manager.token, [{ variantId: variant.id, quantity: 1 }]);
    expect((await receivePurchase(purchase.id, manager.token, [{ variantId: variant.id, quantity: 1, identifiers: [testImeis[4]] }])).status).toBe(200);
    expect((await receivePurchase(otherPurchase.id, manager.token, [{ variantId: variant.id, quantity: 1, identifiers: ["000000000000091"] }])).status).toBe(200);
    const unit = await prisma.inventoryUnit.findFirstOrThrow({ where: { sourcePurchaseItemId: purchase.items[0]!.id } });
    const otherUnit = await prisma.inventoryUnit.findFirstOrThrow({ where: { sourcePurchaseItemId: otherPurchase.items[0]!.id } });
    const line = [{ variantId: variant.id, quantity: 1, unitIds: [unit.id] }];
    expect(await returnToSupplier(purchase.id, manager.token, [{ ...line[0]!, unitIds: [otherUnit.id] }])).toMatchObject({
      status: 409, body: { error: { code: "UNIT_NOT_RETURNABLE" } },
    });
    expect((await inventoryChange("dispositions", manager.token, { variantId: variant.id, kind: "DAMAGE", quantity: 1, unitIds: [unit.id] })).status).toBe(201);
    const key = randomUUID();
    const results = await Promise.all([returnToSupplier(purchase.id, manager.token, line, key), returnToSupplier(purchase.id, manager.token, line, key)]);
    for (const result of results) expect(data(result, 200).items).toMatchObject([{ returnedQuantity: 1 }]);
    expect(await returnToSupplier(purchase.id, manager.token, line)).toMatchObject({
      status: 409, body: { error: { code: "RETURN_EXCEEDS_RECEIPT" } },
    });
    expect(await prisma.inventoryUnit.findUnique({ where: { id: unit.id } })).toMatchObject({ status: "RETURNED_TO_SUPPLIER" });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({ onHandQuantity: 1 });
    expect(await prisma.stockMovement.findMany({
      where: { referenceId: purchase.id, type: "SUPPLIER_RETURN" }, select: { quantity: true, unitId: true },
    })).toEqual([{ quantity: 0, unitId: unit.id }]);
    expect(await prisma.auditLog.count({ where: { action: "purchase.return", entityId: purchase.id } })).toBe(1);
  });
});

describe("Privacidade e retenção", () => {
  it("protege telefone e endereço e separa acesso do titular, da expedição e do painel", async () => {
    const phone = "+55 11 90000-4242";
    const registration = data(await api<{ id: string }>("/auth/register", { method: "POST", body: {
      name: "Cadastro Fictício", email: `${randomUUID()}@example.test`, password, phone,
    } }), 201);
    const registered = await prisma.user.findUniqueOrThrow({ where: { id: registration.id } });
    expect(registered.phone).toBeNull();
    expect(openPersonalData(`user-phone:${registration.id}`, registered.phoneCiphertext!)).toBe(phone);
    expect(() => openPersonalData(`user-phone:${randomUUID()}`, registered.phoneCiphertext!)).toThrow("Falha ao ler dado protegido");

    const buyer = await authenticatedUser();
    const staff = await authenticatedUser("STAFF");
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const key = "chave-com-texto-ficticio";
    const created = await createOrder(buyer.token, variant.id, key);
    const order = data(created, 201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved).toMatchObject({ addressSnapshot: null, addressCiphertext: expect.stringMatching(/^v2\./), idempotencyKey: expect.stringMatching(/^hmac:/) });
    expect(JSON.stringify(created.body)).not.toContain(key);
    expect(JSON.stringify(created.body)).not.toContain(saved.addressCiphertext);
    const owned = await api(`/orders/${order.id}`, { token: buyer.token });
    expect(owned.body?.data).toMatchObject({ addressSnapshot: { street: "Rua de Teste" } });
    const operational = await api(`/orders/${order.id}`, { token: staff.token });
    expect(operational.status).toBe(200);
    expect(JSON.stringify(operational.body)).not.toMatch(/Rua de Teste|checkoutUrl|trackingUrl|addressCiphertext/);
    const stock = JSON.stringify((await api("/admin/inventory", { token: staff.token })).body);
    expect(stock).not.toContain("costCents");

    const addressPath = `/admin/orders/${order.id}/shipping-address`;
    expect((await api(addressPath, { token: manager.token })).status).toBe(404);
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    expect((await api(addressPath, { token: staff.token })).status).toBe(403);
    const address = await api(addressPath, { token: manager.token });
    expect(address.body?.data).toMatchObject({ street: "Rua de Teste" });
    expect(address.headers.get("cache-control")).toBe("no-store");
    expect(await prisma.auditLog.count({ where: { entityId: order.id, actorUserId: manager.id, action: "order.shipping_address.read" } })).toBe(1);
    const dashboard = await api("/admin/dashboard", { token: manager.token });
    expect(JSON.stringify(dashboard.body)).not.toMatch(/Rua de Teste|checkoutUrl|trackingUrl|Pessoa de Teste/);
    expect((await api("/admin/audit-logs", { token: manager.token })).status).toBe(403);
  });

  it("registra consentimento opcional e exporta apenas os dados do titular com senha, projeção e paginação", async () => {
    const owner = await authenticatedUser();
    const other = await authenticatedUser();
    const consent = (body: object) => api("/privacy/consents/marketing-email", { method: "PUT", token: owner.token, body });
    expect((await api("/privacy/consents", { token: owner.token })).body?.data).toMatchObject({ granted: false });
    expect((await consent({ granted: true, noticeVersion: "antigo" })).status).toBe(409);
    expect((await consent({ granted: true, noticeVersion: env.PRIVACY_NOTICE_VERSION })).body?.data).toMatchObject({ granted: true });
    expect((await consent({ granted: false })).body?.data).toMatchObject({ granted: false });
    expect((await consent({ granted: false })).status).toBe(200);
    expect(await prisma.privacyConsent.count({ where: { userId: owner.id } })).toBe(2);
    const exportData = (body: object) => api<unknown[]>("/privacy/export", { method: "POST", token: owner.token, body });
    expect((await exportData({ password: "senha incorreta" })).status).toBe(401);
    expect((await exportData({ password, userId: other.id })).status).toBe(400);
    const profile = await exportData({ password });
    expect(profile.headers.get("cache-control")).toBe("no-store");
    expect(data(profile, 200)).toEqual([expect.objectContaining({ id: owner.id, email: owner.email })]);
    expect(JSON.stringify(profile.body)).not.toMatch(/passwordHash|mfaSecretEncrypted|tokenHash/);
    const address = { label: "Casa Teste", city: "Cidade Teste" };
    const ids = Array.from({ length: 26 }, () => randomUUID()).sort();
    await prisma.address.createMany({ data: [
      ...ids.map((id) => ({ id, userId: owner.id, detailsCiphertext: sealPersonalData(`address:${id}`, JSON.stringify(address)) })),
      { userId: other.id, recipient: "Titular diferente" },
    ] });
    const first = await exportData({ password, section: "addresses" });
    expect(data(first, 200)).toHaveLength(25);
    expect(first.body?.meta?.nextCursor).toBe(ids[24]);
    expect(JSON.stringify(first.body)).not.toMatch(/Titular diferente|detailsCiphertext/);
    const second = await exportData({ password, section: "addresses", after: first.body!.meta!.nextCursor });
    expect(data(second, 200)).toEqual([expect.objectContaining({ id: ids[25], details: address })]);
  });

  it("adia exclusão com pendência ou bloqueio e elimina dados revogando sessões e mantendo o pedido", async () => {
    const buyer = await authenticatedUser();
    const admin = await authenticatedUser("ADMIN");
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    await prisma.address.create({ data: { userId: buyer.id, recipient: "Pessoa Fictícia" } });
    const chat = data(await api<{ id: string }>("/chat/conversations", {
      method: "POST", body: { title: "Conversa a excluir", orderId: order.id }, token: buyer.token,
    }), 201);
    expect((await api(`/chat/conversations/${chat.id}/messages`, {
      method: "POST", token: buyer.token, body: { body: "Texto particular de teste" },
    })).status).toBe(201);
    const submit = () => api<{ id: string }>("/privacy/erasure-requests", { method: "POST", token: buyer.token, body: { password } });
    const entry = data(await submit(), 202);
    expect(data(await submit(), 202).id).toBe(entry.id);
    const review = (body: object, token = admin.token) => api(`/admin/privacy/erasure-requests/${entry.id}/decision`, { method: "POST", token, body });
    expect((await review({ decision: "COMPLETE" }, manager.token)).status).toBe(403);
    expect((await review({ decision: "COMPLETE" })).body?.data).toMatchObject({ status: "DEFERRED", reason: "ACTIVE_OPERATIONS" });
    expect((await review({ decision: "HOLD" })).body?.data).toMatchObject({ status: "DEFERRED", reason: "LEGAL_HOLD" });
    expect((await cancelOrder(order.id, buyer.token)).status).toBe(200);
    await runOrderMaintenance();
    expect((await review({ decision: "COMPLETE" })).body?.data).toMatchObject({ status: "DEFERRED", reason: "LEGAL_HOLD" });
    const finished = await review({ decision: "COMPLETE", releaseLegalHold: true });
    expect(finished.status).toBe(200);
    expect(finished.body?.data).toMatchObject({ status: "COMPLETED", reason: null });
    expect((await review({ decision: "COMPLETE" })).body?.data).toEqual(finished.body?.data);
    expect(await prisma.address.count({ where: { userId: buyer.id } })).toBe(0);
    expect(await prisma.message.findFirst({ where: { conversationId: chat.id } })).toMatchObject({
      body: null, bodyCiphertext: null, deletedAt: expect.any(Date),
    });
    expect(await prisma.user.findUnique({ where: { id: buyer.id } })).toMatchObject({
      email: expect.stringMatching(/@erased\.orla\.invalid$/), deletedAt: expect.any(Date), status: "BLOCKED",
    });
    expect(await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } })).toMatchObject({
      status: "CANCELLED", totalCents: order.totalCents, addressCiphertext: null, addressSnapshot: null,
      payment: { externalId: order.payment.externalId, amountCents: order.totalCents, checkoutUrl: null },
    });
    expect((await api("/orders/mine", { token: buyer.token })).status).toBe(401);
    expect((await refreshSession(buyer.cookie)).status).toBe(401);
    expect((await login(buyer.email)).status).toBe(401);
  });

  it("migra registros legados sem perder acesso autorizado ao dado", async () => {
    const user = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const staff = await authenticatedUser("STAFF");
    const phone = "11988881234";
    const email = "fornecedor-legado@example.test";
    const address = { label: "Casa Legada", city: "São Paulo" };
    await prisma.user.update({ where: { id: user.id }, data: { phone } });
    const saved = await prisma.address.create({ data: { userId: user.id, ...address } });
    const supplier = await prisma.supplier.create({ data: { name: "Fornecedor Fictício", email, phone } });
    const variant = await variantFixture(2);
    const key = randomUUID();
    const order = data(await createOrder(user.token, variant.id, key), 201);
    const snapshot = {
      recipient: "Pessoa de Teste", postalCode: "01001000", street: "Rua de Teste", number: "10",
      district: "Centro", city: "São Paulo", state: "SP", country: "BR",
    };
    const requestHash = sha256(JSON.stringify({ items: [[variant.id, 1]], address: snapshot }));
    await prisma.order.update({ where: { id: order.id }, data: {
      idempotencyKey: key, requestHash, addressCiphertext: null, addressSnapshot: snapshot,
    } });
    const first = await protectLegacyData();
    expect(first.users).toBeGreaterThanOrEqual(1);
    expect(first.addresses).toBeGreaterThanOrEqual(1);
    expect(first.suppliers).toBeGreaterThanOrEqual(1);
    expect(first.orders).toBeGreaterThanOrEqual(1);
    expect(await protectLegacyData()).toMatchObject({ users: 0, addresses: 0, orders: 0, messages: 0 });
    expect(data(await createOrder(user.token, variant.id, key), 201).id).toBe(order.id);
    expect((await createOrder(user.token, variant.id, key, 2)).status).toBe(409);
    const contact = `/admin/purchases/suppliers/${supplier.id}/contact`;
    expect((await api(contact, { token: staff.token })).status).toBe(403);
    expect((await api(contact, { token: manager.token })).body?.data).toEqual({ email, phone });
    expect((await prisma.supplier.findUnique({ where: { id: supplier.id } }))).toMatchObject({
      email: null, phone: null, contactCiphertext: expect.stringMatching(/^v2\./),
    });
    const record = await prisma.address.findUniqueOrThrow({ where: { id: saved.id } });
    expect(record).toMatchObject({ label: null, city: null, detailsCiphertext: expect.stringMatching(/^v2\./) });
    expect(data(await api<unknown[]>("/privacy/export", {
      method: "POST", token: user.token, body: { password, section: "addresses" },
    }), 200)).toEqual([expect.objectContaining({ details: expect.objectContaining(address) })]);
  });

  it("simula retenção antes de aplicar e preserva sessões válidas e identidade dos webhooks", async () => {
    const user = await authenticatedUser();
    const now = new Date();
    const old = new Date(now.getTime() - 40 * 86_400_000);
    const ip = "192.0.2.9";
    const audit = await prisma.auditLog.create({ data: { action: "test.retention", entity: "User", actorUserId: user.id, ipAddress: ip, createdAt: old } });
    const token = await prisma.emailVerificationToken.create({
      data: { userId: user.id, tokenHash: sha256(randomUUID()), expiresAt: old, createdAt: old },
    });
    const event = await prisma.webhookEvent.create({ data: {
      provider: "mock", externalId: randomUUID(), type: "payment.updated", payload: { state: "PAID" },
      payloadHash: sha256("retention-test"), status: "PROCESSED", processedAt: old,
    } });
    const preview = await runPrivacyRetention({ days: 30, now });
    expect(preview).toMatchObject({ mode: "preview", auditIps: expect.any(Number), webhookPayloads: expect.any(Number) });
    expect(preview.auditIps).toBeGreaterThanOrEqual(1);
    expect(preview.webhookPayloads).toBeGreaterThanOrEqual(1);
    expect((await prisma.auditLog.findUnique({ where: { id: audit.id } }))?.ipAddress).toBe(ip);
    const applied = await runPrivacyRetention({ apply: true, days: 30, now });
    expect(applied.auditIps).toBe(preview.auditIps);
    expect(await prisma.auditLog.findUnique({ where: { id: audit.id } })).toMatchObject({ ipAddress: null });
    expect(await prisma.emailVerificationToken.findUnique({ where: { id: token.id } })).toBeNull();
    expect(await prisma.webhookEvent.findUnique({ where: { id: event.id } })).toMatchObject({
      payload: {}, payloadHash: event.payloadHash, externalId: event.externalId, status: "PROCESSED",
    });
    expect((await api("/orders/mine", { token: user.token })).status).toBe(200);
  });

  it("registra só metadados técnicos em HTTP e usa um identificador gerado pelo servidor", async () => {
    const log = vi.spyOn(logger, "info").mockImplementation(() => {});
    try {
      const response = await api("/ausente?email=teste-pessoal@example.test", {
        method: "POST", token: "token-ficticio-do-cliente", headers: { "X-Request-Id": "id-controlado" },
        body: { password: "segredo-ficticio-do-cliente" },
      });
      const requestId = response.headers.get("x-request-id");
      expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
      expect(log).toHaveBeenCalledWith({ requestId, method: "POST", statusCode: 404, durationMs: expect.any(Number) }, "Requisicao HTTP");
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/teste-pessoal|token-ficticio|segredo-ficticio|id-controlado/);
    } finally {
      log.mockRestore();
    }
  });
});

describe("Chat HTTP", () => {
  it("restringe leitura e escrita a participantes e permite atendimento por funcionário", async () => {
    const owner = await authenticatedUser();
    const outsider = await authenticatedUser();
    const staff = await authenticatedUser("STAFF");
    const manager = await authenticatedUser("MANAGER");
    const conversation = data(await api<{ id: string }>("/chat/conversations", {
      method: "POST", token: owner.token, body: { title: "Atendimento de teste" },
    }), 201);
    const path = `/chat/conversations/${conversation.id}/messages`;
    const message = { body: "Mensagem de teste" };
    expect((await api(path, { token: outsider.token })).status).toBe(403);
    expect((await api(path, { method: "POST", token: outsider.token, body: message })).status).toBe(403);
    expect(data(await api<unknown[]>("/chat/conversations", { token: outsider.token }), 200)).toEqual([]);
    expect((await api(path, { method: "POST", token: owner.token, body: message })).status).toBe(201);
    expect(await prisma.message.findFirst({ where: { conversationId: conversation.id } })).toMatchObject({
      body: null, bodyCiphertext: expect.stringMatching(/^v2\./),
    });
    expect((await api(path, { method: "POST", token: staff.token, body: message })).status).toBe(403);
    expect((await api(path, { token: manager.token })).status).toBe(403);
    const queue = await api<unknown[]>("/chat/support-queue", { token: manager.token });
    expect(JSON.stringify(data(queue, 200))).toContain(conversation.id);
    expect(JSON.stringify(queue.body)).not.toContain("Atendimento de teste");
    const assign = (token: string) => api(`/chat/conversations/${conversation.id}/participants`, {
      method: "POST", token, body: { userId: staff.id },
    });
    expect((await assign(staff.token)).status).toBe(403);
    expect((await assign(manager.token)).status).toBe(200);
    expect((await api(path, { method: "POST", token: staff.token, body: { body: "Resposta de teste" } })).status).toBe(201);
    const messages = data(await api<unknown[]>(path, { token: owner.token }), 200);
    expect(messages).toHaveLength(2);
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ senderId: owner.id, ...message }),
      expect.objectContaining({ senderId: staff.id, body: "Resposta de teste" }),
    ]));
  });
});

describe("Sessões do chat Socket.IO", () => {
  it("impede uma sessão encerrada de publicar, receber ou reconectar", async () => {
    const owner = await authenticatedUser();
    const participant = await authenticatedUser();
    const { id } = data(await api<{ id: string }>("/chat/conversations", {
      method: "POST", token: owner.token, body: { title: "Conversa em tempo real" },
    }), 201);
    await prisma.conversationParticipant.create({ data: { conversationId: id, userId: participant.id } });
    const sender = connectChat(owner.token);
    const revokedSender = connectChat(participant.token);
    const revokedRecipient = connectChat(participant.token);
    const reconnect = connectChat(participant.token);
    try {
      await Promise.all([openChat(sender), openChat(revokedSender), openChat(revokedRecipient)]);
      await vi.waitFor(() => expect(chatServer.sockets.adapter.rooms.get(`user:${participant.id}`)?.size).toBe(2));
      const receive = vi.fn();
      revokedRecipient.on("message:new", receive);
      expect((await logoutSession(participant.cookie)).status).toBe(204);

      const senderClosed = new Promise<void>((resolve) => revokedSender.once("disconnect", () => resolve()));
      revokedSender.emit("message:send", { conversationId: id, body: "Mensagem de sessão encerrada" });
      await senderClosed;

      const recipientClosed = new Promise<void>((resolve) => revokedRecipient.once("disconnect", () => resolve()));
      const result = await sender.timeout(3000).emitWithAck("message:send", { conversationId: id, body: "Mensagem autorizada" });
      expect(result).toMatchObject({ ok: true });
      await recipientClosed;
      expect(receive).not.toHaveBeenCalled();
      await expect(openChat(reconnect)).rejects.toThrow("unauthorized");
      expect(await prisma.message.count({ where: { conversationId: id } })).toBe(1);
    } finally {
      for (const socket of [sender, revokedSender, revokedRecipient, reconnect]) socket.disconnect();
    }
  });
});

describe("Webhooks simulados", () => {
  it("valida assinatura de pagamento, confirma o pedido e ignora o evento duplicado", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const event = { id: randomUUID(), type: "payment.updated", data: { externalId: order.payment.externalId, status: "paid" } };
    expect(await webhook("payments", event, false)).toMatchObject({
      status: 401, body: { error: { code: "INVALID_WEBHOOK_SIGNATURE" } },
    });
    expect(await prisma.webhookEvent.count({ where: { externalId: event.id } })).toBe(0);
    expect(await prisma.payment.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "PENDING" });
    expect((await webhook("payments", event)).status).toBe(204);
    const paid = await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(paid.status).toBe("PAID");
    expect(paid.paidAt).toBeInstanceOf(Date);
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "PAID" });
    expect((await webhook("payments", event)).status).toBe(204);
    expect(await prisma.payment.findUnique({ where: { orderId: order.id } })).toMatchObject({ paidAt: paid.paidAt });
    expect(await prisma.webhookEvent.findMany({ where: { externalId: event.id } })).toMatchObject([{ attempts: 1 }]);
  });

  it("valida assinatura de entrega e atualiza a entrega simulada", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const paid = { id: randomUUID(), type: "payment.updated", data: { externalId: order.payment.externalId, status: "paid" } };
    expect((await webhook("payments", paid)).status).toBe(204);
    for (const status of ["PACKING", "READY_FOR_DELIVERY"]) {
      expect((await api(`/admin/orders/${order.id}/status`, {
        method: "PATCH", token: manager.token, body: { status },
      })).status).toBe(200);
    }
    const dispatch = () => api<{ externalId: string }>(`/admin/orders/${order.id}/request-delivery`, {
      method: "POST", token: manager.token,
    });
    const queued = await Promise.all([dispatch(), dispatch()]);
    for (const response of queued) expect(data(response, 202)).toMatchObject({ status: "PENDING", dispatchStatus: "PENDING" });
    expect((await fulfill(order.id, manager.token, "SHIPPED")).status).toBe(409);
    const adapter = vi.spyOn(deliveryGateway, "request");
    await Promise.all([runIntegrationWorker(), runIntegrationWorker()]);
    const delivery = data(await dispatch(), 200);
    expect(delivery).toMatchObject({ status: "REQUESTED", dispatchStatus: "COMPLETED" });
    expect(adapter).toHaveBeenCalledTimes(1);
    const event = { id: randomUUID(), type: "delivery.updated", data: { externalId: delivery.externalId, status: "delivered" } };
    expect((await webhook("deliveries", event, false)).status).toBe(401);
    expect(await prisma.delivery.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "REQUESTED" });
    expect((await webhook("deliveries", event)).status).toBe(204);
    expect(await prisma.delivery.findUnique({ where: { orderId: order.id } })).toMatchObject({
      status: "DELIVERED", deliveredAt: expect.any(Date),
    });
  });

  it("rejeita payload alterado, timestamp ausente e assinatura antiga ou futura em ambos os canais", async () => {
    const now = Math.floor(Date.now() / 1000);
    const event = { id: randomUUID(), type: "test.updated", data: { externalId: "fixture-ref", status: "pending" } };
    for (const kind of ["payments", "deliveries"] as const) {
      for (const options of [
        { timestamp: now - 1000 }, { timestamp: now + 1000 },
        { omitTimestamp: true }, { tamperedBody: `${JSON.stringify(event)} ` },
      ]) {
        expect(await webhook(kind, event, true, options)).toMatchObject({
          status: 401, body: { error: { code: "INVALID_WEBHOOK_SIGNATURE" } },
        });
      }
    }
    expect(await prisma.webhookEvent.count({ where: { externalId: event.id } })).toBe(0);
  });

  it("salva o pagamento antes de aplicar, deduplica envios concorrentes e não troca o conteúdo original", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const event = { id: randomUUID(), type: "payment.updated", data: { externalId: order.payment.externalId, status: "paid" } };
    const attempts = await Promise.all([webhook("payments", event, true, { drain: false }), webhook("payments", event, true, { drain: false })]);
    expect(attempts.map(({ status }) => status)).toEqual([204, 204]);
    expect((await webhook("payments", { ...event, data: { ...event.data, status: "failed" } }, true, { drain: false })).status).toBe(204);
    const queued = await prisma.webhookEvent.findFirstOrThrow({ where: { externalId: event.id, channel: "PAYMENT" } });
    expect(queued).toMatchObject({ status: "PENDING", duplicateCount: 2, conflictCount: 1, attempts: 0 });
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "PENDING_PAYMENT" });
    await Promise.all([runWebhookWorker(), runWebhookWorker()]);
    const processed = await prisma.webhookEvent.findUniqueOrThrow({ where: { id: queued.id }, include: { attemptHistory: true } });
    expect(processed).toMatchObject({ status: "PROCESSED", result: "PAYMENT_CONFIRMED", attempts: 1 });
    expect(processed.attemptHistory).toMatchObject([{ number: 1, outcome: "APPLIED" }]);
    expect(await prisma.orderStatusHistory.count({ where: { orderId: order.id, toStatus: "PAID" } })).toBe(1);
  });

  it("preserva pagamento confirmado perante eventos antigos ou regressivos", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const now = Math.floor(Date.now() / 1000);
    const send = (status: string, occurredAt: number) => {
      const event = { id: randomUUID(), type: "payment.updated", occurredAt, data: { externalId: order.payment.externalId, status } };
      return { event, result: webhook("payments", event, true, { timestamp: now }) };
    };
    expect((await send("paid", now).result).status).toBe(204);
    const older = send("authorized", now - 20);
    expect((await older.result).status).toBe(204);
    expect(await prisma.webhookEvent.findFirst({ where: { externalId: older.event.id } })).toMatchObject({ status: "IGNORED", result: "STALE_EVENT" });
    for (const status of ["pending", "failed", "cancelled"]) {
      const regression = send(status, now + 1);
      expect((await regression.result).status).toBe(204);
      expect(await prisma.webhookEvent.findFirst({ where: { externalId: regression.event.id } })).toMatchObject({
        status: "IGNORED", result: "PAYMENT_REGRESSION",
      });
    }
    expect(await prisma.payment.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "PAID", paidAt: new Date(now * 1000) });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({ reservedQuantity: 1 });
  });

  it("reagenda estorno recebido primeiro e libera a reserva quando o pagamento for identificado", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const now = Math.floor(Date.now() / 1000);
    const refunded = {
      id: randomUUID(), type: "payment.updated", occurredAt: now + 1, data: { externalId: order.payment.externalId, status: "refunded" },
    };
    expect((await webhook("payments", refunded, true, { timestamp: now })).status).toBe(204);
    const queued = await prisma.webhookEvent.findFirstOrThrow({ where: { externalId: refunded.id } });
    expect(queued).toMatchObject({ status: "PENDING", attempts: 1, error: "PAYMENT_AWAITING_CONFIRMATION" });
    expect((await webhook("payments", {
      id: randomUUID(), type: "payment.updated", occurredAt: now, data: { externalId: order.payment.externalId, status: "paid" },
    })).status).toBe(204);
    await prisma.webhookEvent.update({ where: { id: queued.id }, data: { nextAttemptAt: new Date() } });
    await runWebhookWorker();
    expect(await prisma.webhookEvent.findUnique({ where: { id: queued.id }, include: { attemptHistory: { orderBy: { number: "asc" } } } }))
      .toMatchObject({ status: "PROCESSED", attempts: 2, attemptHistory: [{ outcome: "RETRY" }, { outcome: "APPLIED" }] });
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "REFUNDED" });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({ onHandQuantity: 1, reservedQuantity: 0 });
  });

  it("deduplica entrega e ignora etapas fora de ordem depois de entregar", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    for (const status of ["PACKING", "READY_FOR_DELIVERY"]) expect((await fulfill(order.id, manager.token, status)).status).toBe(200);
    expect((await api(`/admin/orders/${order.id}/request-delivery`, { method: "POST", token: manager.token })).status).toBe(202);
    await runIntegrationWorker();
    expect((await fulfill(order.id, manager.token, "SHIPPED")).status).toBe(200);
    const externalId = `delivery_mock_${order.id}`;
    const now = Math.floor(Date.now() / 1000);
    const delivered = { id: randomUUID(), type: "delivery.updated", occurredAt: now, data: { externalId, status: "delivered" } };
    const accepted = await Promise.all([
      webhook("deliveries", delivered, true, { drain: false }), webhook("deliveries", delivered, true, { drain: false }),
      webhook("payments", { id: delivered.id, type: "payment.updated", data: { externalId: order.payment.externalId, status: "paid" } }, true, { drain: false }),
    ]);
    expect(accepted.map(({ status }) => status)).toEqual([204, 204, 204]);
    await Promise.all([runWebhookWorker(), runWebhookWorker()]);
    const rows = await prisma.webhookEvent.findMany({ where: { externalId: delivered.id }, orderBy: { channel: "asc" } });
    expect(rows).toMatchObject([
      { channel: "PAYMENT", status: "IGNORED", attempts: 1 },
      { channel: "DELIVERY", status: "PROCESSED", attempts: 1, duplicateCount: 1 },
    ]);
    const before = await prisma.delivery.findUniqueOrThrow({ where: { orderId: order.id } });
    for (const [status, occurredAt, result] of [["accepted", now - 1, "STALE_EVENT"], ["in_transit", now + 1, "DELIVERY_TERMINAL"]] as const) {
      const event = { ...delivered, id: randomUUID(), occurredAt, data: { externalId, status } };
      expect((await webhook("deliveries", event)).status).toBe(204);
      expect(await prisma.webhookEvent.findFirst({ where: { externalId: event.id } })).toMatchObject({ status: "IGNORED", result });
    }
    expect(await prisma.delivery.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "DELIVERED", deliveredAt: before.deliveredAt });
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "DELIVERED" });
    expect(await prisma.orderStatusHistory.count({ where: { orderId: order.id, toStatus: "DELIVERED" } })).toBe(1);
  });

  it("reprocessa falha transitória com auditoria e permissão de administrador", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const admin = await authenticatedUser("ADMIN");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const externalId = `fixture-delayed-${randomUUID()}`;
    const event = { id: randomUUID(), type: "payment.updated", data: { externalId, status: "paid" } };
    expect((await webhook("payments", event, true, { drain: false })).status).toBe(204);
    const queued = await prisma.webhookEvent.findFirstOrThrow({ where: { externalId: event.id } });
    for (let attempt = 0; attempt < 5; attempt++) {
      await prisma.webhookEvent.update({ where: { id: queued.id }, data: { nextAttemptAt: new Date() } });
      await runWebhookWorker();
    }
    const route = `/admin/webhooks/${queued.id}`;
    const review = await api(route, { token: manager.token });
    expect(data(review, 200)).toMatchObject({ status: "FAILED", attempts: 5, error: "PAYMENT_REFERENCE_NOT_FOUND" });
    expect(JSON.stringify(review.body)).not.toContain("payload");
    const retry = (token: string) => api(`${route}/retry`, { method: "POST", token });
    expect((await retry(manager.token)).status).toBe(403);
    await prisma.payment.update({ where: { orderId: order.id }, data: { externalId } });
    expect(data(await retry(admin.token), 202)).toMatchObject({ status: "PENDING", manualRetries: 1, attempts: 5 });
    await runWebhookWorker();
    expect(data(await api(route, { token: manager.token }), 200)).toMatchObject({ status: "PROCESSED", attempts: 6 });
    expect((await retry(admin.token)).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: "webhook.retry", actorUserId: admin.id, entityId: queued.id } })).toBe(1);
    expect(await prisma.orderStatusHistory.count({ where: { orderId: order.id, toStatus: "PAID" } })).toBe(1);
  });

  it("mantém uma divergência de valor em revisão sem confirmar o pedido nem permitir repetição manual", async () => {
    const buyer = await authenticatedUser();
    const admin = await authenticatedUser("ADMIN");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const event = {
      id: randomUUID(), type: "payment.updated",
      data: { externalId: order.payment.externalId, orderId: order.id, status: "paid", amountCents: 1, currency: "BRL" },
    };
    expect((await webhook("payments", event)).status).toBe(204);
    const row = await prisma.webhookEvent.findFirstOrThrow({ where: { externalId: event.id } });
    expect(row).toMatchObject({ status: "FAILED", error: "PAYMENT_AMOUNT_MISMATCH", attempts: 1 });
    expect((await api(`/admin/webhooks/${row.id}/retry`, { method: "POST", token: admin.token })).status).toBe(409);
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "PENDING_PAYMENT" });
  });

  it("recupera uma tentativa interrompida sem aplicar duas vezes", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const event = { id: randomUUID(), type: "payment.updated", data: { externalId: order.payment.externalId, status: "paid" } };
    expect((await webhook("payments", event, true, { drain: false })).status).toBe(204);
    const queued = await prisma.webhookEvent.findFirstOrThrow({ where: { externalId: event.id } });
    await prisma.webhookEvent.update({ where: { id: queued.id }, data: {
      status: "PROCESSING", attempts: 1, leaseId: randomUUID(), leaseUntil: new Date(Date.now() - 1000),
      attemptHistory: { create: { number: 1 } },
    } });
    await Promise.all([runWebhookWorker(), runWebhookWorker()]);
    expect(await prisma.webhookAttempt.findMany({
      where: { eventId: queued.id }, orderBy: { number: "asc" }, select: { code: true, outcome: true },
    })).toEqual([{ code: "LEASE_EXPIRED", outcome: "RETRY" }, { code: "PAYMENT_CONFIRMED", outcome: "APPLIED" }]);
    expect(await prisma.orderStatusHistory.count({ where: { orderId: order.id, toStatus: "PAID" } })).toBe(1);
  });

  it("recebe Stripe simulado somente com assinatura do provedor, modo e total correspondentes", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    const externalId = `cs_test_${randomUUID().replaceAll("-", "")}`;
    await prisma.payment.update({ where: { orderId: order.id }, data: { provider: "stripe", externalId } });
    const original = env.PAYMENT_PROVIDER;
    env.PAYMENT_PROVIDER = "stripe";
    try {
      const now = Math.floor(Date.now() / 1000);
      const event = {
        id: `evt_${randomUUID()}`, type: "checkout.session.completed", created: now, livemode: false,
        data: { object: {
          id: externalId, client_reference_id: order.id, metadata: { orla_order_id: order.id },
          amount_total: order.totalCents, currency: "brl", payment_status: "paid",
        } },
      };
      const send = (value: object, goodSignature = true) => {
        const body = JSON.stringify(value);
        const mac = goodSignature ? createHmac("sha256", env.PAYMENT_WEBHOOK_SECRET).update(`${now}.`).update(body).digest("hex") : "invalid";
        return api("/webhooks/payments/stripe", { method: "POST", body, headers: { "stripe-signature": `t=${now},v1=${mac}` } });
      };
      expect((await send(event, false)).status).toBe(401);
      expect(await send({ ...event, livemode: true })).toMatchObject({
        status: 400, body: { error: { code: "WEBHOOK_MODE_MISMATCH" } },
      });
      expect(await prisma.webhookEvent.count({ where: { externalId: event.id } })).toBe(0);
      expect((await send(event)).status).toBe(204);
      await runWebhookWorker();
      expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "PAID" });
    } finally {
      env.PAYMENT_PROVIDER = original;
    }
  });
});

describe("Fila de integrações", () => {
  it("reagenda e-mail indisponível mantendo a mensagem estável e descarta o conteúdo após enviar", async () => {
    const account = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const send = vi.spyOn(emailGateway, "send").mockRejectedValueOnce(new GatewayError("TEMPORARY", 30_000));
    expect((await api("/auth/forgot-password", { method: "POST", body: { email: account.email } })).status).toBe(202);
    await runIntegrationWorker();
    const job = await prisma.integrationJob.findFirstOrThrow({ where: { referenceId: account.id, kind: "AUTH_EMAIL" } });
    expect(job).toMatchObject({ status: "PENDING", attempts: 1, lastErrorCode: "TEMPORARY" });
    expect(job.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    await runIntegrationWorker();
    expect(send).toHaveBeenCalledTimes(1);
    const list = await api<unknown[]>("/admin/integration-jobs?kind=AUTH_EMAIL&status=PENDING", { token: manager.token });
    expect(data(list, 200)).toEqual(expect.arrayContaining([expect.objectContaining({ id: job.id, status: "PENDING" })]));
    expect(JSON.stringify(list.body)).not.toContain("payloadCiphertext");
    expect(JSON.stringify(list.body)).not.toContain(account.email);
    expect((await api("/admin/integration-jobs", { token: account.token })).status).toBe(403);

    await prisma.integrationJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date() } });
    await runIntegrationWorker();
    expect(send.mock.calls.map(([args]) => args.messageId)).toEqual([job.id, job.id]);
    expect(await prisma.integrationJob.findUnique({ where: { id: job.id } })).toMatchObject({
      status: "COMPLETED", attempts: 2, payloadCiphertext: null,
    });
  });

  it("descarta mensagens vencidas antes de acessar o adaptador, mesmo com nova tentativa agendada", async () => {
    const account = await authenticatedUser();
    const send = vi.spyOn(emailGateway, "send");
    await api("/auth/forgot-password", { method: "POST", body: { email: account.email } });
    const job = await prisma.integrationJob.findFirstOrThrow({ where: { referenceId: account.id } });
    await prisma.integrationJob.update({ where: { id: job.id }, data: {
      expiresAt: new Date(Date.now() - 1_000), nextAttemptAt: new Date(Date.now() + 60_000),
    } });
    await runIntegrationWorker();
    expect(send).not.toHaveBeenCalled();
    expect(await prisma.integrationJob.findUnique({ where: { id: job.id } })).toMatchObject({
      status: "DISCARDED", lastErrorCode: "EXPIRED", payloadCiphertext: null,
    });
  });

  it("recupera uma solicitação de entrega após falha temporária sem criar uma nova tarefa", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    for (const status of ["PACKING", "READY_FOR_DELIVERY"]) expect((await fulfill(order.id, manager.token, status)).status).toBe(200);
    const request = vi.spyOn(deliveryGateway, "request").mockRejectedValueOnce(new GatewayError("TIMEOUT"));
    expect((await api(`/admin/orders/${order.id}/request-delivery`, { method: "POST", token: manager.token })).status).toBe(202);
    await runIntegrationWorker();
    const job = await prisma.integrationJob.findFirstOrThrow({ where: { referenceId: order.id, kind: "DELIVERY_DISPATCH" } });
    expect(job).toMatchObject({ status: "PENDING", attempts: 1, lastErrorCode: "TIMEOUT" });
    await prisma.integrationJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date() } });
    await runIntegrationWorker();
    expect(request.mock.calls.map(([call]) => [call.orderId, call.attempt])).toEqual([[order.id, 1], [order.id, 2]]);
    expect(await prisma.delivery.findUnique({ where: { orderId: order.id } })).toMatchObject({
      status: "REQUESTED", externalId: `delivery_mock_${order.id}`,
    });
    expect(await prisma.integrationJob.count({ where: { referenceId: order.id, kind: "DELIVERY_DISPATCH" } })).toBe(1);
  });

  it("reutiliza o mesmo pedido ao repetir o checkout e libera a criação se o frete ficar indisponível", async () => {
    const buyer = await authenticatedUser();
    const variant = await variantFixture(2);
    const checkout = vi.spyOn(paymentGateway, "createCheckout").mockRejectedValueOnce(new GatewayError("TEMPORARY"));
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect(checkout.mock.calls.map(([call]) => call.orderId)).toEqual([order.id, order.id]);

    const quote = vi.spyOn(deliveryGateway, "quote").mockRejectedValue(new GatewayError("TEMPORARY"));
    expect(await createOrder(buyer.token, variant.id)).toMatchObject({
      status: 503, body: { error: { code: "DELIVERY_QUOTE_UNAVAILABLE" } },
    });
    expect(quote).toHaveBeenCalledTimes(2);
    expect(quote.mock.calls[1]?.[0].orderId).toBe(quote.mock.calls[0]?.[0].orderId);
    expect(await prisma.order.count({ where: { userId: buyer.id } })).toBe(1);
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } })).toMatchObject({ reservedQuantity: 1 });
  });
});

describe("Contrato para o navegador", () => {
  const origin = "http://localhost:5173";

  it("expõe somente as origens e cabeçalhos previstos, incluindo os cabeçalhos de diagnóstico", async () => {
    const preflight = await fetch(`${baseUrl}/orders`, {
      method: "OPTIONS", headers: {
        Origin: origin, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, authorization, idempotency-key, x-orla-session",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");
    expect(preflight.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("idempotency-key");
    expect(preflight.headers.get("access-control-expose-headers")?.toLowerCase()).toContain("retry-after");
    expect(preflight.headers.get("vary")).toMatch(/\bOrigin\b/i);
    const denied = await api("/catalog/categories", { headers: { Origin: "http://localhost:5173.invalido.example" } });
    expect(denied.status).toBe(403);
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
    expect(denied.body?.error).toMatchObject({ code: "ORIGIN_NOT_ALLOWED", requestId: denied.headers.get("x-request-id") });
    const opaque = await api("/catalog/categories", { headers: { Origin: "null" } });
    expect(opaque.status).toBe(403);
    const client = await api("/catalog/categories");
    expect(client.status).toBe(200);
    expect(client.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("loga pelo navegador, identifica o usuário, bloqueia origem forjada e rotaciona o cookie", async () => {
    const user = await userFixture();
    const signed = await api<LoginData>("/auth/login", {
      method: "POST", headers: { Origin: origin, "X-Orla-Session": "1" }, body: { email: user.email, password },
    });
    const { accessToken } = data(signed, 200);
    const cookie = refreshCookie(signed);
    const cookieHeader = signed.headers.getSetCookie()[0]!;
    expect(cookieHeader).toMatch(/; Path=\/api\/v1\/auth[; ]/);
    expect(cookieHeader).toMatch(/; HttpOnly\b/);
    expect(cookieHeader).toMatch(/; SameSite=Lax\b/);
    expect(cookieHeader).not.toMatch(/; Domain=|; Secure\b/);
    expect(signed.headers.get("cache-control")).toBe("no-store");
    const me = await api("/auth/me", { token: accessToken, headers: { Origin: origin } });
    expect(me.body?.data).toEqual({ id: user.id, name: user.name, email: user.email, status: "ACTIVE", role: "CUSTOMER" });
    expect((await api("/auth/me", { headers: { Origin: origin, Cookie: cookie } })).status).toBe(401);

    const denied = await api("/auth/refresh", {
      method: "POST", headers: { Cookie: cookie, Origin: "https://indevido.example.test", "X-Orla-Session": "1" },
    });
    expect(denied.body?.error?.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(denied.headers.getSetCookie()).toEqual([]);
    const missingOrigin = await api("/auth/logout", { method: "POST", headers: { Cookie: cookie, "Sec-Fetch-Site": "cross-site" } });
    expect(missingOrigin.body?.error?.code).toBe("SESSION_ORIGIN_REQUIRED");

    const refreshed = await api<{ accessToken: string }>("/auth/refresh", {
      method: "POST", headers: { Origin: origin, Cookie: cookie, "X-Orla-Session": "1" },
    });
    const newToken = data(refreshed, 200).accessToken;
    const rotated = refreshCookie(refreshed);
    expect(rotated).not.toBe(cookie);
    const logout = await api("/auth/logout", { method: "POST", headers: { Cookie: rotated, Origin: origin } });
    expect(logout.status).toBe(204);
    expect(logout.headers.getSetCookie().join()).toMatch(/orla_refresh=; Path=\/api\/v1\/auth;.*HttpOnly; SameSite=Lax/);
    expect((await api("/auth/me", { token: newToken, headers: { Origin: origin } })).status).toBe(401);
  });

  it("usa o mesmo envelope para validação, JSON malformado, corpo incompatível e ausência de cookie", async () => {
    const invalid = await api("/auth/login", { method: "POST", body: {} });
    expect(invalid.status).toBe(400);
    expect(invalid.body?.error).toMatchObject({
      code: "VALIDATION_ERROR", requestId: invalid.headers.get("x-request-id"),
      details: expect.arrayContaining([expect.objectContaining({ path: "body.email" })]),
    });
    const malformed = await api("/auth/login", { method: "POST", body: "{\"password\": \"senha-ficticia-incompleta" });
    expect(malformed.status).toBe(400);
    expect(malformed.body?.error).toMatchObject({ code: "INVALID_JSON", requestId: malformed.headers.get("x-request-id") });
    expect(JSON.stringify(malformed.body)).not.toContain("senha-ficticia-incompleta");
    const mime = await fetch(`${baseUrl}/auth/login`, {
      method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: "{}",
    });
    expect(mime.status).toBe(415);
    expect(await mime.json()).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE", requestId: mime.headers.get("x-request-id") } });
    const absent = await api("/auth/refresh", { method: "POST" });
    expect(absent.status).toBe(401);
    expect(absent.body?.error).toMatchObject({ code: "MISSING_REFRESH_TOKEN", requestId: absent.headers.get("x-request-id") });
    expect(absent.headers.get("cache-control")).toBe("no-store");
  });

  it("padroniza o limite global e permite ler Retry-After por CORS", async () => {
    let result: Awaited<ReturnType<typeof api>> | undefined;
    for (let i = 0; i <= 200; i++) result = await api("/ausente", { headers: { Origin: origin } });
    expect(result?.status).toBe(429);
    expect(result?.body?.error).toMatchObject({ code: "RATE_LIMITED", requestId: result?.headers.get("x-request-id") });
    expect(Number(result?.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(result?.headers.get("access-control-expose-headers")).toContain("Retry-After");
  });

  it("aplica a mesma lista de origens ao WebSocket do chat", async () => {
    const user = await authenticatedUser();
    const socket = (value: string) => io(new URL(baseUrl).origin, {
      path: "/chat", auth: { token: user.token }, transports: ["websocket"],
      extraHeaders: { Origin: value }, autoConnect: false, reconnection: false,
    });
    const denied = socket("https://indevido.example.test");
    const allowed = socket(origin);
    try {
      await expect(openChat(denied)).rejects.toThrow();
      await openChat(allowed);
      expect(allowed.connected).toBe(true);
    } finally {
      denied.disconnect();
      allowed.disconnect();
    }
  });
});

describe("Monitoramento com integrações simuladas", () => {
  it("coleta falhas, filas e webhooks, mantendo a porta de métricas autenticada e sem dados pessoais", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(3);
    const log = vi.spyOn(logger, "info").mockImplementation(() => {});
    vi.spyOn(paymentGateway, "createCheckout").mockRejectedValueOnce(new GatewayError("REJECTED"));
    expect((await createOrder(buyer.token, variant.id)).status).toBe(503);
    const order = data(await createOrder(buyer.token, variant.id), 201);

    const event = {
      id: "referencia-privada-ficticia",
      type: "payment.updated",
      data: { externalId: order.payment.externalId, status: "paid" },
    };
    expect((await webhook("payments", event, false)).status).toBe(401);
    expect((await webhook("payments", event)).status).toBe(204);
    expect((await webhook("payments", event)).status).toBe(204);
    const savedEvent = await prisma.webhookEvent.findFirstOrThrow({ where: { externalId: event.id } });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      eventId: savedEvent.id, orderId: order.id, outcome: "APPLIED", channel: "PAYMENT",
    }), "Processamento de webhook");
    expect(JSON.stringify(log.mock.calls)).not.toContain(event.id);
    expect(JSON.stringify(log.mock.calls)).not.toContain(buyer.email);

    for (const status of ["PACKING", "READY_FOR_DELIVERY"]) expect((await fulfill(order.id, manager.token, status)).status).toBe(200);
    vi.spyOn(deliveryGateway, "request").mockRejectedValueOnce(new GatewayError("TIMEOUT"));
    expect((await api(`/admin/orders/${order.id}/request-delivery`, { method: "POST", token: manager.token })).status).toBe(202);
    await runIntegrationWorker();
    await prisma.integrationJob.updateMany({
      where: { kind: "DELIVERY_DISPATCH", referenceId: order.id },
      data: { nextAttemptAt: new Date(Date.now() - 180_000) },
    });
    await prisma.productVariant.update({ where: { id: variant.id }, data: { minStock: 20 } });

    const base = new URL(baseUrl).origin;
    expect((await fetch(`${base}/metrics`)).status).toBe(404);
    expect(await (await fetch(`${base}/health/ready`)).json()).toEqual({ status: "ready" });
    const token = randomBytes(32).toString("hex");
    const metrics = createMetricsServer(token);
    await new Promise<void>((resolve, reject) => {
      metrics.once("error", reject);
      metrics.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = metrics.address();
      if (!address || typeof address === "string") throw new Error("Porta de métricas indisponível.");
      const endpoint = `http://127.0.0.1:${address.port}/metrics`;
      expect((await fetch(endpoint, { headers: { Authorization: `Bearer ${randomBytes(32).toString("hex")}` } })).status).toBe(401);
      const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const samples = await response.text();
      expect(samples).toContain("orla_postgres_collection_up 1");
      expect(samples).toMatch(/orla_postgres_stats\{measure="connections"\} [1-9]/);
      const deliveryAge = /orla_queue_oldest_ready_seconds\{queue="DELIVERY_DISPATCH"\} ([\d.]+)/.exec(samples)?.[1];
      expect(Number(deliveryAge)).toBeGreaterThanOrEqual(179);
      expect(samples).toMatch(/orla_low_stock_variants [1-9]/);
      expect(samples).toMatch(/orla_queue_attempts_total\{queue="DELIVERY_DISPATCH",outcome="RETRY"\} [1-9]/);
      expect(samples).toMatch(/orla_webhook_received_total\{channel="PAYMENT",outcome="invalid_signature"\} [1-9]/);
      expect(samples).toMatch(/orla_webhook_received_total\{channel="PAYMENT",outcome="duplicate"\} [1-9]/);
      expect(samples).toMatch(/orla_provider_requests_total\{operation="checkout",outcome="error"\} [1-9]/);
      expect(samples).toContain('orla_http_request_duration_seconds_count{group="orders"}');
      for (const privateValue of [buyer.email, buyer.token, order.id, event.id, token, "/api/v1/"]) {
        expect(samples).not.toContain(privateValue);
      }
    } finally {
      await new Promise<void>((resolve, reject) => metrics.close((error) => error ? reject(error) : resolve()));
    }
  });
});

describe("Verificações finais de segurança e falhas", () => {
  it("valida a matriz administrativa e de privacidade por papel e sem sessão", async () => {
    const roles = ["CUSTOMER", "STAFF", "MANAGER", "ADMIN"] as const;
    const customer = ["CUSTOMER"] as const;
    const staff = ["STAFF", "MANAGER", "ADMIN"] as const;
    const manager = ["MANAGER", "ADMIN"] as const;
    const admin = ["ADMIN"] as const;
    const sessions = await Promise.all(roles.map((role) => authenticatedUser(role)));
    const missing = randomUUID();
    const routes = [
      ["GET", "/admin/dashboard", manager, 200],
      ["GET", "/admin/audit-logs", admin, 200],
      ["PATCH", `/admin/users/${missing}/status`, admin, 400],
      ["GET", `/admin/orders/${missing}/shipping-address`, manager, 404],
      ["PATCH", `/admin/orders/${missing}/status`, manager, 400],
      ["POST", `/admin/orders/${missing}/cancel`, manager, 404],
      ["POST", `/admin/orders/${missing}/return/receive`, manager, 404],
      ["POST", `/admin/orders/${missing}/request-delivery`, manager, 404],
      ["GET", "/admin/inventory", staff, 200],
      ["GET", `/admin/inventory/variants/${missing}/units`, staff, 404],
      ["POST", "/admin/inventory/adjustments", staff, 400],
      ["POST", "/admin/inventory/counts", manager, 400],
      ["POST", "/admin/inventory/dispositions", manager, 400],
      ["GET", "/admin/purchases", manager, 200],
      ["POST", "/admin/purchases", manager, 400],
      ["GET", "/admin/purchases/suppliers", manager, 200],
      ["GET", `/admin/purchases/suppliers/${missing}/contact`, manager, 404],
      ["POST", `/admin/purchases/${missing}/receive`, manager, 404],
      ["POST", `/admin/purchases/${missing}/returns`, manager, 400],
      ["GET", "/admin/integration-jobs", manager, 200],
      ["GET", "/admin/webhooks", manager, 200],
      ["GET", `/admin/webhooks/${missing}`, manager, 404],
      ["POST", `/admin/webhooks/${missing}/retry`, admin, 404],
      ["GET", "/admin/privacy/erasure-requests", admin, 200],
      ["POST", `/admin/privacy/erasure-requests/${missing}/decision`, admin, 400],
      ["GET", "/chat/support-queue", manager, 200],
      ["POST", `/chat/conversations/${missing}/participants`, manager, 400],
      ["GET", "/privacy/consents", customer, 200],
      ["PUT", "/privacy/consents/marketing-email", customer, 400],
      ["POST", "/privacy/export", customer, 400],
      ["GET", "/privacy/erasure-requests", customer, 200],
      ["POST", "/privacy/erasure-requests", customer, 400],
    ] as const satisfies ReadonlyArray<readonly ["GET" | "POST" | "PUT" | "PATCH", string, readonly UserRole[], number]>;
    for (const [method, path, allowed, successStatus] of routes) {
      expect((await api(path, { method })).status, `Sem sessão: ${method} ${path}`).toBe(401);
      for (const { role, token } of sessions) {
        const permitted = (allowed as readonly UserRole[]).includes(role);
        expect((await api(path, { method, token })).status, `${role}: ${method} ${path}`).toBe(permitted ? successStatus : 403);
      }
    }
    const administrator = sessions.find(({ role }) => role === "ADMIN")!;
    expect((await api(`/admin/development-mailbox/${missing}/read`, { method: "POST", token: administrator.token })).status).toBe(404);
  });

  it("mantém custos e limiares de reposição fora do catálogo público", async () => {
    const variant = await variantFixture(3);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: variant.productId } });
    await prisma.productVariant.update({ where: { id: variant.id }, data: { minStock: 2 } });
    const result = data(await api<{ variants: Record<string, unknown>[] }>(`/catalog/products/${product.slug}`), 200);
    expect(result.variants[0]).toMatchObject({ id: variant.id, priceCents: variant.priceCents, availableQuantity: 3 });
    for (const field of ["costCents", "stockVersion", "minStock", "onHandQuantity", "reservedQuantity"]) {
      expect(result.variants[0]).not.toHaveProperty(field);
    }
  });

  it("compartilha a sondagem pública de prontidão e mantém falhas do banco nos detalhes internos", async () => {
    const probe = vi.spyOn(prisma, "$queryRaw").mockRejectedValue(new Error("diagnostico-interno-ficticio"));
    const base = new URL(baseUrl).origin;
    const responses = await Promise.all(Array.from({ length: 12 }, () => fetch(`${base}/health/ready`)));
    expect(probe).toHaveBeenCalledTimes(1);
    for (const response of responses) {
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.json();
      expect(body.error).toMatchObject({ code: "SERVICE_UNAVAILABLE", requestId: response.headers.get("x-request-id") });
      expect(JSON.stringify(body)).not.toContain("diagnostico-interno-ficticio");
    }
  });

  it("registra rejeição definitiva de e-mail e entrega sem disparar de novo nem alterar a reserva paga", async () => {
    const buyer = await authenticatedUser();
    const manager = await authenticatedUser("MANAGER");
    const variant = await variantFixture(1);
    const order = data(await createOrder(buyer.token, variant.id), 201);
    expect((await paymentEvent(order.payment.externalId, "paid")).status).toBe(204);
    for (const state of ["PACKING", "READY_FOR_DELIVERY"]) expect((await fulfill(order.id, manager.token, state)).status).toBe(200);
    const email = vi.spyOn(emailGateway, "send").mockRejectedValue(new GatewayError("REJECTED"));
    const dispatch = vi.spyOn(deliveryGateway, "request").mockRejectedValue(new GatewayError("REJECTED"));
    expect((await api("/auth/forgot-password", { method: "POST", body: { email: buyer.email } })).status).toBe(202);
    const path = `/admin/orders/${order.id}/request-delivery`;
    expect((await api(path, { method: "POST", token: manager.token })).status).toBe(202);
    await runIntegrationWorker();
    const emailJob = await prisma.integrationJob.findFirstOrThrow({ where: { referenceId: buyer.id, kind: "AUTH_EMAIL" } });
    const deliveryJob = await prisma.integrationJob.findFirstOrThrow({ where: { referenceId: order.id, kind: "DELIVERY_DISPATCH" } });
    for (const job of [emailJob, deliveryJob]) {
      expect(job).toMatchObject({ status: "FAILED", attempts: 1, lastErrorCode: "REJECTED", payloadCiphertext: null });
    }
    expect(await prisma.delivery.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "FAILED", externalId: null });
    expect(data(await api(path, { method: "POST", token: manager.token }), 200)).toMatchObject({ dispatchStatus: "FAILED" });
    await runIntegrationWorker();
    expect(email.mock.calls.filter(([entry]) => entry.messageId === emailJob.id)).toHaveLength(1);
    expect(dispatch.mock.calls.filter(([entry]) => entry.orderId === order.id)).toHaveLength(1);
    expect(await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } }))
      .toMatchObject({ status: "READY_FOR_DELIVERY", payment: { status: "PAID" } });
    expect(await prisma.productVariant.findUnique({ where: { id: variant.id } }))
      .toMatchObject({ onHandQuantity: 1, reservedQuantity: 1 });
  });
});
