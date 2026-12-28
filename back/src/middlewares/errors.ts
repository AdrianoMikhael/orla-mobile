import type { ErrorRequestHandler, RequestHandler, Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { logger } from "../lib/logger.js";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (_request, _response, next) => {
  next(new AppError(404, "ROUTE_NOT_FOUND", "Rota nao encontrada."));
};

function sendError(response: Response, status: number, code: string, message: string, details?: unknown) {
  response.set("Cache-Control", "no-store");
  response.status(status).json({ error: { code, message, requestId: response.locals.requestId, details } });
}

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error);
  if (error instanceof AppError) {
    return sendError(response, error.statusCode, error.code, error.message, error.details);
  }

  if (error instanceof ZodError) {
    return sendError(response, 400, "VALIDATION_ERROR", "Dados invalidos.", error.issues.map((issue) => ({
      path: issue.path.join("."), message: issue.code === "unrecognized_keys" ? "Campos nao permitidos." : issue.message,
    })));
  }

  // Body-parser errors can carry the original body, including IMEIs or passwords.
  if (error?.type === "entity.too.large") return sendError(response, 413, "BODY_TOO_LARGE", "Corpo da requisicao excede o limite.");
  if (error?.type === "entity.parse.failed") {
    return sendError(response, 400, "INVALID_JSON", "Corpo da requisicao nao contem JSON valido.");
  }
  if (error?.type === "request.size.invalid" || error?.type === "request.aborted") {
    return sendError(response, 400, "INVALID_REQUEST_BODY", "Corpo da requisicao incompleto.");
  }
  if (error?.type === "encoding.unsupported" || error?.type === "charset.unsupported") {
    return sendError(response, 415, "UNSUPPORTED_ENCODING", "Codificacao do corpo nao suportada.");
  }
  // Corpo que se diz compactado e nao esta, ou veio cortado: o zlib falha antes do JSON.
  if (typeof error?.code === "string" && /^(?:Z_|ERR__ERROR_FORMAT|ERR_PADDING|ERR_BROTLI|ZSTD_)/.test(error.code)) {
    return sendError(response, 400, "INVALID_REQUEST_BODY", "Corpo compactado invalido.");
  }
  if (error instanceof URIError && "status" in error && error.status === 400) {
    return sendError(response, 400, "INVALID_PATH", "Caminho da requisicao invalido.");
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return sendError(response, 409, "CONFLICT", "Um registro com estes dados ja existe.");
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
    return sendError(response, 404, "RECORD_NOT_FOUND", "Registro nao encontrado.");
  }

  const code = error instanceof Prisma.PrismaClientKnownRequestError && /^P\d{4}$/.test(error.code)
    ? error.code : "UNHANDLED";
  logger.error({ code, requestId: response.locals.requestId }, "Erro nao tratado");
  sendError(response, 500, "INTERNAL_ERROR", "Erro interno. Tente novamente.");
};
