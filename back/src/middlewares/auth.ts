import type { RequestHandler } from "express";
import type { UserRole } from "@prisma/client";
import { verifyAccessToken } from "../modules/auth/auth.tokens.js";
import { AppError } from "./errors.js";

export function readBearerToken(header: string | undefined): string {
  if (!header?.startsWith("Bearer ")) {
    throw new AppError(401, "UNAUTHORIZED", "Autenticacao necessaria.");
  }
  return header.slice(7);
}

export const requireAuth: RequestHandler = async (request, response, next) => {
  response.set("Cache-Control", "no-store");
  try {
    request.auth = await verifyAccessToken(readBearerToken(request.headers.authorization));
    next();
  } catch (error) {
    next(error);
  }
};

export function allowRoles(...roles: UserRole[]): RequestHandler {
  return (request, _response, next) => {
    if (!request.auth || !roles.includes(request.auth.role)) {
      next(new AppError(403, "FORBIDDEN", "Voce nao tem permissao para esta acao."));
      return;
    }
    next();
  };
}
