import type { CookieOptions, RequestHandler } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../middlewares/errors.js";

export const refreshCookieName = "orla_refresh";
export const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: env.AUTH_COOKIE_SAME_SITE,
  path: "/api/v1/auth",
};

export const checkSessionOrigin: RequestHandler = (request, _response, next) => {
  // Browser POSTs from another origin must supply the Origin checked by browserCors.
  const site = request.get("Sec-Fetch-Site");
  if (!request.get("Origin") && (site === "cross-site" || site === "same-site")) {
    return next(new AppError(403, "SESSION_ORIGIN_REQUIRED", "Origem do navegador obrigatoria para esta sessao."));
  }
  if (env.AUTH_COOKIE_SAME_SITE === "none" && request.get("X-Orla-Session") !== "1") {
    return next(new AppError(403, "SESSION_HEADER_REQUIRED", "Envie X-Orla-Session: 1 para iniciar ou alterar a sessao."));
  }
  next();
};
