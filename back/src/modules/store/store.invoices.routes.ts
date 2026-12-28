import { Router } from "express";
import { fiscalGateway } from "../../integrations/fiscal.js";
import { allowRoles } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import { authorizeInvoice, cancelInvoice, findInvoice, findInvoices } from "./store.invoices.js";
import { cancelInvoiceSchema, invoiceSearchSchema, type InvoiceSearch } from "./store.invoices.schemas.js";
import { saleIdSchema } from "./store.schemas.js";

// As rotas ficam atras de requireAuth e allowRoles do storeRouter. A emissao e POST /store/sales/:id/invoice.
export const invoicesRouter = Router();
export const fiscalRouter = Router();
const idOf = (params: unknown) => saleIdSchema.shape.params.parse(params).id;

invoicesRouter.get("/", validate(invoiceSearchSchema), async (request, response) => {
  response.json(await findInvoices(request.query as unknown as InvoiceSearch, request.auth!));
});

invoicesRouter.get("/:id", validate(saleIdSchema), async (request, response) => {
  response.json({ data: await findInvoice(idOf(request.params), request.auth!) });
});

invoicesRouter.post("/:id/cancel", allowRoles("ADMIN"), validate(cancelInvoiceSchema), async (request, response) => {
  response.json({ data: await cancelInvoice(idOf(request.params), request.body.reason, request.auth!, request.ip) });
});

// Governo: envia a nota, ou pergunta de novo sobre um envio sem resposta.
invoicesRouter.post("/:id/fiscal/authorize", allowRoles("MANAGER", "ADMIN"), validate(saleIdSchema), async (request, response) => {
  response.json({ data: await authorizeInvoice(idOf(request.params), request.auth!, request.ip) });
});

fiscalRouter.get("/", (_request, response) => {
  response.json({ data: { provider: fiscalGateway.name, configured: fiscalGateway.configured } });
});
