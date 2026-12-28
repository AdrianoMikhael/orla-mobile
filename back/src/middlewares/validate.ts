import type { RequestHandler } from "express";
import type { ZodType } from "zod";

export function validate(schema: ZodType): RequestHandler {
  return async (request, _response, next) => {
    try {
      const parsed = await schema.parseAsync({
        body: request.body,
        params: request.params,
        query: request.query,
      });
      const data = parsed as { body?: unknown; params?: unknown; query?: unknown };
      if (data.body !== undefined) request.body = data.body;
      if (data.params !== undefined) request.params = data.params as typeof request.params;
      if (data.query !== undefined) {
        // Express 5 exposes `request.query` through a getter on the prototype.
        // Define a validated value on this request without assigning to the
        // read-only accessor or mutating a temporary parsed object.
        Object.defineProperty(request, "query", {
          configurable: true,
          enumerable: true,
          value: data.query,
        });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
