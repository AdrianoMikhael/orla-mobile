// Cadastro do proprietario (no maximo duas contas) e segunda etapa por e-mail.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { createApp } from "../../src/app.js";
import { emailGateway } from "../../src/integrations/gateways.js";
import { runIntegrationWorker } from "../../src/integrations/integration.worker.js";
import { prisma } from "../../src/lib/prisma.js";
import { requestPasswordReset, resetPassword } from "../../src/modules/auth/auth.password.js";

const setupCode = vi.hoisted(() => {
  process.env.LOGIN_CODE_ENABLED = "true";
  return process.env.SIGNUP_CODE = "codigo-de-teste-da-loja-7391";
});
const password = "Senha-Do-Dono-123!";
let server: Server;
let origin: string;
let send: MockInstance<typeof emailGateway.send>;
beforeEach(async () => {
  // Banco so deste arquivo: cada teste comeca sem conta.
  await prisma.integrationJob.deleteMany();
  await prisma.user.updateMany({ data: { deletedAt: new Date() } });
  await prisma.loginThrottle.deleteMany();
  send = vi.spyOn(emailGateway, "send").mockResolvedValue(undefined);
  server = createServer(createApp());
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => { vi.restoreAllMocks(); return new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }); });
afterAll(() => prisma.$disconnect());

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
async function api(path: string, body?: object, token?: string): Promise<{ status: number; body: any; cookie: string }> {
  const headers = new Headers(body && { "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${origin}/api/v1${path}`, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {}, cookie: response.headers.getSetCookie()[0] ?? "" };
}
const newEmail = () => `dono-${randomUUID()}@example.test`;
const signup = (email: string, extra: object = {}) => api("/auth/signup", { name: "Pessoa Dona", email, password, setupCode, ...extra });
const login = (email: string, value = password) => api("/auth/login", { email, password: value });
const confirm = (challengeId: string, code: string) => api("/auth/confirm-code", { challengeId, code });
const mails = (to: string) => send.mock.calls.map(([mail]) => mail).filter((mail) => mail.to === to);
async function lastCode(to: string) {
  await runIntegrationWorker();
  return /\b\d{6}\b/.exec(mails(to).at(-1)!.text)![0];
}
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
async function create(email = newEmail()) {
  const asked = await signup(email);
  expect(asked.status).toBe(202);
  const done = await confirm(asked.body.data.challengeId, await lastCode(email));
  expect(done.status).toBe(200);
  return { email, ...done };
}

it("comeca sem conta, cria duas e fecha o cadastro", async () => {
  expect((await api("/auth/signup")).body.data).toEqual({ open: true, first: true });
  const first = await create();
  expect(first.body.data.user).toMatchObject({ email: first.email, role: "ADMIN", status: "ACTIVE" });
  expect(first.cookie).toContain("HttpOnly");
  expect((await api("/admin/dashboard", undefined, first.body.data.accessToken)).status).toBe(200);
  expect((await api("/auth/signup")).body.data).toEqual({ open: true, first: false });
  const second = await create();
  expect((await api("/auth/signup")).body.data).toEqual({ open: false, first: false });
  expect(await signup(newEmail())).toMatchObject({ status: 403, body: { error: { code: "SIGNUP_CLOSED" } } });
  // Bloquear uma conta nao abre vaga.
  await prisma.user.update({ where: { email: second.email }, data: { status: "BLOCKED" } });
  expect(await signup(newEmail())).toMatchObject({ status: 403, body: { error: { code: "SIGNUP_CLOSED" } } });
});

it("tres cadastros confirmados ao mesmo tempo deixam duas contas", async () => {
  const pending = [];
  for (const email of [newEmail(), newEmail(), newEmail()]) {
    const { body } = await signup(email);
    pending.push({ id: body.data.challengeId as string, code: await lastCode(email) });
  }
  const results = await Promise.all(pending.map(({ id, code }) => confirm(id, code)));
  expect(results.map((r) => r.status).sort()).toEqual([200, 200, 403]);
  expect(await prisma.user.count({ where: { deletedAt: null, status: "ACTIVE", role: "ADMIN" } })).toBe(2);
});

it("sem o codigo da loja nao cadastra, e o papel nao vem do pedido", async () => {
  const email = newEmail();
  expect(await signup(email, { setupCode: "outro-codigo" })).toMatchObject({ status: 403, body: { error: { code: "INVALID_SETUP_CODE" } } });
  expect((await signup(email, { password: "fraca" })).status).toBe(400);
  expect(await prisma.user.count({ where: { email } })).toBe(0);
  await signup(email, { role: "CUSTOMER", status: "ACTIVE" });
  expect(await prisma.user.findUnique({ where: { email } })).toMatchObject({ role: "ADMIN", status: "PENDING_VERIFICATION" });
});

it("cadastro sem confirmar nao entra nem ocupa vaga, e pode ser refeito", async () => {
  const email = newEmail();
  const old = await signup(email);
  const oldCode = await lastCode(email);
  expect((await login(email)).status).toBe(403);
  expect((await api("/auth/signup")).body.data.first).toBe(true);
  const again = await signup(email);
  const code = await lastCode(email);
  expect((await confirm(old.body.data.challengeId, oldCode)).status).toBe(401);
  expect((await confirm(again.body.data.challengeId, code)).status).toBe(200);
  expect(await signup(email)).toMatchObject({ status: 409, body: { error: { code: "EMAIL_IN_USE" } } });
});

it("a senha certa nao abre a sessao: pede o codigo, que serve uma vez", async () => {
  const { email } = await create();
  const asked = await login(email);
  expect([asked.status, asked.cookie, asked.body.data.accessToken]).toEqual([202, "", undefined]);
  const code = await lastCode(email);
  expect(JSON.stringify(asked.body)).not.toContain(code);
  // Repetir logo em seguida mantem o mesmo codigo e nao manda outro e-mail.
  expect((await login(email)).body.data.challengeId).toBe(asked.body.data.challengeId);
  await runIntegrationWorker();
  expect(mails(email)).toHaveLength(2);
  const { challengeId } = asked.body.data;
  const both = await Promise.all([confirm(challengeId, code), confirm(challengeId, code)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
  expect((await login(email, "Senha-Errada-123!")).status).toBe(401);
});

it("cinco erros, prazo vencido e troca de senha anulam o codigo", async () => {
  const { email } = await create();
  const next = async () => {
    await prisma.loginChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });
    const { body } = await login(email);
    return { id: body.data.challengeId as string, code: await lastCode(email) };
  };
  const guessed = await next();
  for (let i = 0; i < 5; i++) expect((await confirm(guessed.id, wrong(guessed.code))).status).toBe(401);
  expect((await confirm(guessed.id, guessed.code)).status).toBe(401);

  const late = await next();
  await prisma.loginChallenge.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  expect((await confirm(late.id, late.code)).status).toBe(401);

  const before = await next();
  await api("/auth/forgot-password", { email });
  const code = await lastCode(email);
  expect((await api("/auth/reset-password", { email, code, newPassword: "Outra-Senha-Forte-456!" })).status).toBe(204);
  expect((await confirm(before.id, before.code)).status).toBe(401);
});

it("a recuperacao limita tentativas e codigos por dia, sem dizer quais contas existem", async () => {
  const { email } = await create();
  // Pelo servico: o limite por rede das rotas pararia antes destes.
  const reset = (code: string, to = email) => resetPassword({ email: to, code, newPassword: "Outra-Senha-Forte-456!" });
  const refused = { statusCode: 400, code: "INVALID_RESET_CODE" };
  await api("/auth/forgot-password", { email });
  const code = await lastCode(email);
  // O codigo da recuperacao nao abre sessao.
  const { id } = await prisma.loginChallenge.findFirstOrThrow({ where: { purpose: "RESET", usedAt: null }, orderBy: { createdAt: "desc" } });
  expect((await confirm(id, code)).status).toBe(401);
  await expect(reset(code, newEmail())).rejects.toMatchObject(refused);
  for (let i = 0; i < 5; i++) await expect(reset(wrong(code))).rejects.toMatchObject(refused);
  await expect(reset(code)).rejects.toMatchObject(refused);

  const sent = mails(email).length;
  for (let i = 0; i < 6; i++) {
    await prisma.loginChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });
    await requestPasswordReset(email);
    await runIntegrationWorker();
  }
  expect(mails(email).length - sent).toBe(4);
});
