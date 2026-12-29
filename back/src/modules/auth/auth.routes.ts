import { setTimeout as delay } from "node:timers/promises";
import { Router, type Response } from "express";
import { env } from "../../config/env.js";
import { readBearerToken, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { changePassword, requestPasswordReset, resetPassword } from "./auth.password.js";
import { confirmCode, type Challenge } from "./auth.codes.js";
import { signup, signupStatus } from "./auth.signup.js";
import { login, register, verifyEmail } from "./auth.service.js";
import { checkSessionOrigin, refreshCookieName, refreshCookieOptions } from "./auth.cookies.js";
import { logout, refresh, type startSession } from "./auth.sessions.js";
import { changePasswordSchema, acceptInvitationSchema, confirmCodeSchema, forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema, sessionToken, signupSchema, verifyEmailSchema } from "./auth.schemas.js";
import { loginRetryAfter } from "./auth.throttle.js";
import { readAccessProfile } from "./auth.tokens.js";
import { acceptStaffInvitation } from "./auth.staff.js";

export const authRouter = Router();

authRouter.use((_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});

if (!env.staffOnly) {
  authRouter.post("/register", validate(registerSchema), async (request, response) => {
    const user = await register(request.body);
    response.status(201).json({ data: user, message: "Cadastro criado. Confirme seu e-mail." });
  });

  authRouter.post("/verify-email", validate(verifyEmailSchema), async (request, response) => {
    await verifyEmail(request.body.token);
    response.status(204).send();
  });
}

if (env.STAFF_ACCESS_ENABLED) {
  authRouter.post("/staff/accept-invitation", validate(acceptInvitationSchema), async (request, response) => {
    await acceptStaffInvitation({ ...request.body, ipAddress: request.ip });
    response.status(204).send();
  });
}

type Entered = Awaited<ReturnType<typeof startSession>> & { user: object };
function openSession(response: Response, result: Entered) {
  response.cookie(refreshCookieName, result.refreshToken, { ...refreshCookieOptions, expires: result.expiresAt });
  response.json({ data: { accessToken: result.accessToken, user: result.user } });
}
const askCode = (response: Response, { challengeId, expiresAt }: Challenge) =>
  response.status(202).json({ data: { codeRequired: true, challengeId, expiresAt } });

authRouter.get("/signup", async (_request, response) => {
  response.json({ data: await signupStatus() });
});

authRouter.post("/signup", checkSessionOrigin, validate(signupSchema), async (request, response) => {
  askCode(response, await signup({ ...request.body, ipAddress: request.ip }));
});

authRouter.post("/confirm-code", checkSessionOrigin, validate(confirmCodeSchema), async (request, response) => {
  openSession(response, await confirmCode({ ...request.body, ipAddress: request.ip, userAgent: request.get("user-agent") }));
});

authRouter.post("/login", checkSessionOrigin, validate(loginSchema), async (request, response) => {
  const retryAfter = await loginRetryAfter(request.body.email);
  if (retryAfter !== null) {
    response.set("Retry-After", String(retryAfter));
    throw new AppError(429, "LOGIN_RATE_LIMITED", "Muitas tentativas. Aguarde para tentar novamente.");
  }
  const result = await login({
    ...request.body,
    ipAddress: request.ip,
    userAgent: request.get("user-agent"),
  });
  if (result.challenge) return void askCode(response, result.challenge);
  openSession(response, result);
});

authRouter.get("/me", async (request, response) => {
  response.json({ data: await readAccessProfile(readBearerToken(request.headers.authorization)) });
});

authRouter.post("/refresh", checkSessionOrigin, async (request, response) => {
  const rawToken = request.cookies[refreshCookieName];
  if (!rawToken) throw new AppError(401, "MISSING_REFRESH_TOKEN", "Sessao ausente.");
  try {
    const token = sessionToken.safeParse(rawToken);
    if (!token.success) throw new AppError(401, "INVALID_REFRESH_TOKEN", "Sessao invalida ou expirada.");
    const result = await refresh(token.data, request.ip);
    response.cookie(refreshCookieName, result.refreshToken, { ...refreshCookieOptions, expires: result.expiresAt });
    return response.json({ data: { accessToken: result.accessToken } });
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 401) response.clearCookie(refreshCookieName, refreshCookieOptions);
    throw error;
  }
});

authRouter.post("/logout", checkSessionOrigin, async (request, response) => {
  await logout(sessionToken.safeParse(request.cookies[refreshCookieName]).data, request.ip);
  response.clearCookie(refreshCookieName, refreshCookieOptions);
  response.status(204).send();
});

authRouter.post("/forgot-password", validate(forgotPasswordSchema), async (request, response) => {
  await Promise.all([requestPasswordReset(request.body.email), delay(150)]);
  response.status(202).json({ message: "Se a conta puder receber e-mails, enviaremos instrucoes de redefinicao." });
});

authRouter.post("/reset-password", validate(resetPasswordSchema), async (request, response) => {
  await resetPassword({ ...request.body, ipAddress: request.ip });
  response.clearCookie(refreshCookieName, refreshCookieOptions);
  response.status(204).send();
});

authRouter.post("/change-password", requireAuth, validate(changePasswordSchema), async (request, response) => {
  await changePassword({ ...request.body, userId: request.auth!.userId, sessionId: request.auth!.sessionId, ipAddress: request.ip });
  response.clearCookie(refreshCookieName, refreshCookieOptions);
  response.status(204).send();
});
