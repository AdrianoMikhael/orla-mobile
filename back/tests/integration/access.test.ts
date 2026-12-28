// A entrada como ela roda de fato: so o proprietario, com e-mail e senha, e a recuperacao pelo e-mail.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { UserRole } from "@prisma/client";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { emailGateway } from "../../src/integrations/gateways.js";
import { runIntegrationWorker } from "../../src/integrations/integration.worker.js";
import { prisma } from "../../src/lib/prisma.js";
import { startSession } from "../../src/modules/auth/auth.sessions.js";
import { hashPassword } from "../../src/modules/auth/auth.shared.js";

const password = "Senha-Do-Dono-123!";
const newPassword = "Outra-Senha-Forte-456!";
let server: Server;
let origin: string;
beforeEach(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => { vi.restoreAllMocks(); return new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }); });
afterAll(() => prisma.$disconnect());

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type Reply = { status: number; body: any; cookie: string };
async function api(path: string, { method, token, body, cookie }: { method?: string; token?: string; body?: object; cookie?: string } = {}): Promise<Reply> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (cookie) headers.set("Cookie", cookie);
  if (body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${origin}/api/v1${path}`, { method: method ?? (body ? "POST" : "GET"), headers, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {}, cookie: response.headers.getSetCookie()[0]?.split(";")[0] ?? "" };
}
const passwordHash = hashPassword(password);
const person = async (role: UserRole) => prisma.user.create({ data: {
  name: "Pessoa", email: `acesso-${randomUUID()}@example.test`, passwordHash: await passwordHash, role, status: "ACTIVE", emailVerifiedAt: new Date(),
} });
const login = (email: string, value = password) => api("/auth/login", { body: { email, password: value } });

it("o proprietario entra so com e-mail e senha e continua conectado ao renovar", async () => {
  const owner = await person("ADMIN");
  const entered = await login(owner.email);
  expect(entered.status).toBe(200);
  expect((await api("/admin/dashboard", { token: entered.body.data.accessToken })).status).toBe(200);
  const renewed = await api("/auth/refresh", { method: "POST", cookie: entered.cookie });
  expect(renewed.status).toBe(200);
  expect((await api("/store/finance/summary?from=2026-01-01T00:00:00Z&to=2026-02-01T00:00:00Z", { token: renewed.body.data.accessToken })).status).toBe(200);
});

it.each(["STAFF", "MANAGER", "CUSTOMER"] as const)("%s nao entra, nem com sessao aberta antes, nem recupera a senha", async (role) => {
  expect(env.STAFF_ACCESS_ENABLED).toBe(false);
  const user = await person(role);
  // A resposta e a mesma da senha errada: nao conta que a conta existe.
  expect(await login(user.email)).toMatchObject({ status: 401, body: { error: { code: "INVALID_CREDENTIALS" } } });
  const old = await prisma.$transaction((tx) => startSession(tx, { userId: user.id, role }));
  expect((await api("/store/items", { token: old.accessToken })).status).toBe(401);
  expect((await api("/auth/refresh", { method: "POST", cookie: `orla_refresh=${old.refreshToken}` })).status).toBe(401);
  expect((await api("/auth/forgot-password", { body: { email: user.email } })).status).toBe(202);
  expect(await prisma.integrationJob.count({ where: { referenceId: user.id } })).toBe(0);
});

it("nao existe convite, e a lista ainda diz quem trabalhou na loja", async () => {
  const [owner, former] = [await person("ADMIN"), await person("STAFF")];
  const { token } = { token: (await login(owner.email)).body.data.accessToken as string };
  const invited = await api("/store/team/invitations", { token, body: { name: "Nova Pessoa", email: "nova@example.test", role: "STAFF" } });
  const accepted = await api("/auth/staff/accept-invitation", { body: { token: "a".repeat(64), newPassword } });
  expect([invited, accepted].map((r) => [r.status, r.body.error.code])).toEqual([[404, "ROUTE_NOT_FOUND"], [404, "ROUTE_NOT_FOUND"]]);
  const names: string[] = [];
  for (let after = ""; ;) {
    const page = await api(`/store/team?limit=50${after && `&after=${after}`}`, { token });
    names.push(...page.body.data.map((p: { id: string }) => p.id));
    if (!(after = page.body.meta.nextCursor ?? "")) break;
  }
  expect(names).toContain(former.id);
});

it("a recuperacao vai so para o e-mail do proprietario, com um link de uso unico, e a troca e avisada", async () => {
  const send = vi.spyOn(emailGateway, "send").mockResolvedValue(undefined);
  const owner = await person("ADMIN");
  const open = await login(owner.email);
  const unknown = await api("/auth/forgot-password", { body: { email: `ninguem-${randomUUID()}@example.test` } });
  const asked = await api("/auth/forgot-password", { body: { email: owner.email } });
  expect([asked.status, asked.body]).toEqual([unknown.status, unknown.body]);
  await runIntegrationWorker();
  const mails = () => send.mock.calls.map(([mail]) => mail).filter((mail) => mail.to === owner.email);
  expect(mails()).toHaveLength(1);
  const link = `${env.frontendUrls[0]}/redefinir#codigo=`;
  const token = mails()[0]!.text.split(link)[1]!;
  expect(token).toMatch(/^[A-Za-z0-9_-]{64}$/);
  expect(mails()[0]!.html).toContain(`href="${link}${token}"`);

  const reset = () => api("/auth/reset-password", { body: { token, newPassword } });
  expect((await reset()).status).toBe(204);
  expect(await reset()).toMatchObject({ status: 400, body: { error: { code: "INVALID_RESET_TOKEN" } } });
  expect((await api("/auth/me", { token: open.body.data.accessToken })).status).toBe(401);
  expect((await api("/auth/refresh", { method: "POST", cookie: open.cookie })).status).toBe(401);
  expect([(await login(owner.email)).status, (await login(owner.email, newPassword)).status]).toEqual([401, 200]);

  await runIntegrationWorker();
  expect(mails()).toHaveLength(2);
  expect(mails()[1]!.subject).toBe("Sua senha da Orla foi trocada");
  expect(JSON.stringify(mails()[1])).not.toContain(newPassword);
});
