// Dados fictícios criados pela API do próprio back, para as regras do sistema valerem.
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { setTimeout as esperar } from "node:timers/promises";
import { arquivo } from "./comum.mjs";
import { executarBanco } from "./ferramentas.mjs";

// Senha forte aleatória (maiúscula, minúscula, número e símbolo garantidos).
const senha = () => `Ol9!${randomBytes(15).toString("base64url")}`;

function imei() {
  const base = `35${String(randomInt(1_000_000_000_000)).padStart(12, "0")}`;
  const soma = [...base].reduce((total, d, i) => {
    const v = Number(d) * (i % 2 === 0 ? 1 : 2);
    return total + (v > 9 ? v - 9 : v);
  }, 0);
  return base + (10 - (soma % 10)) % 10;
}
const serie = () => `WT${randomBytes(5).toString("hex").toUpperCase()}`;
const ref = (prefixo) => `${prefixo}-${randomBytes(6).toString("hex").toUpperCase()}`;

// Catálogo: chave, categoria, produto, marca, variação, SKU, preço, custo, mínimo, identificador.
const CATEGORIAS = [["Celulares", "celulares"], ["Acessórios", "acessorios"], ["Relógios", "relogios"], ["Perfumes", "perfumes"], ["Áudio", "audio"]];
const ITENS = [
  ["ip15", "celulares", "iPhone 15", "Apple", "128 GB - Preto", "APL-IP15-128-PT", 459900, 390000, 3, "IMEI"],
  ["s24", "celulares", "Galaxy S24", "Samsung", "256 GB - Cinza", "SAM-S24-256-CZ", 389900, 320000, 3, "IMEI"],
  ["ip16", "celulares", "iPhone 16", "Apple", "128 GB - Ultramarino", "APL-IP16-128-UM", 579900, 495000, 2, "IMEI"],
  ["a55", "celulares", "Galaxy A55", "Samsung", "128 GB - Azul escuro", "SAM-A55-128-AZ", 219900, 171000, 3, "IMEI"],
  ["capa", "acessorios", "Capa de silicone iPhone 15", "Orla", "Azul névoa", "ORL-CAPA-IP15-AZ", 8990, 3200, 5],
  ["carreg", "acessorios", "Carregador USB-C 20 W", "Orla", "Branco", "ORL-USB-C-20W-BR", 17990, 9000, 5],
  ["pelic", "acessorios", "Película de vidro", "Orla", "iPhone 15", "ORL-PEL-IP15", 4990, 1200, 10],
  ["cabo", "acessorios", "Cabo USB-C 1 m", "Orla", "Preto", "ORL-CABO-USBC-1M", 3990, 1100, 10],
  ["watchse", "relogios", "Apple Watch SE", "Apple", "40 mm - Meia-noite", "APL-WSE-40-MN", 249900, 199000, 2, "SERIAL"],
  ["gwatch", "relogios", "Galaxy Watch", "Samsung", "44 mm - Grafite", "SAM-GW-44-GF", 179900, 135000, 2, "SERIAL"],
  ["brisa", "perfumes", "Brisa Atlântica", "Maresia", "100 ml", "MAR-BRISA-100", 18990, 9500, 4],
  ["ambar", "perfumes", "Noite de Âmbar", "Maresia", "75 ml", "MAR-AMBAR-75", 22990, 11800, 3],
  ["airpods", "audio", "AirPods 4", "Apple", "Branco", "APL-AIRPODS4-BR", 129900, 99000, 3],
  ["caixa", "audio", "Caixa de som portátil", "Sonora", "Grafite", "SON-CX-PORT-GF", 34990, 21000, 3],
];

export async function semear(base) {
  async function api(caminho, { token, metodo = "GET", corpo, chave } = {}) {
    for (let tentativa = 0; ; tentativa++) {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (chave) headers["Idempotency-Key"] = chave;
      if (corpo) headers["Content-Type"] = "application/json";
      const r = await fetch(`${base}/api/v1${caminho}`, {
        method: metodo, headers, body: corpo && JSON.stringify(corpo), signal: AbortSignal.timeout(30_000),
      });
      // Limite global de 200 requisições por minuto: espera e repete.
      if (r.status === 429 && tentativa < 2) { await esperar(61_000); continue; }
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${metodo} ${caminho} -> ${r.status} ${JSON.stringify(json.error ?? {})}`);
      return json.data;
    }
  }
  const post = (token, caminho, corpo, chave) => api(caminho, { token, metodo: "POST", corpo, chave });

  // --- Contas ---
  const contas = [
    { papel: "Proprietário", role: "ADMIN", name: "Marina Alencar", email: "proprietario@orla.local" },
    { papel: "Sócio", role: "ADMIN", name: "Rafael Nogueira", email: "socio@orla.local" },
  ].map((c) => ({ ...c, password: senha() }));
  await executarBanco("contas", { contas });
  writeFileSync(arquivo("acessos.txt"), [
    "Acessos do ambiente LOCAL da Orla (dados fictícios). Não compartilhe este arquivo.",
    "",
    ...contas.flatMap((c) => [
      `[${c.papel}]`, `Nome: ${c.name}`, `E-mail: ${c.email}`, `Senha: ${c.password}`,
      "",
    ]),
  ].join("\r\n"), { mode: 0o600 });

  const entrar = async ({ email, password }) => (await post(undefined, "/auth/login", { email, password })).accessToken;
  const dono = await entrar(contas[0]);
  const socio = await entrar(contas[1]);

  // --- Datas (dia da loja em America/Sao_Paulo, sem horário de verão) ---
  const agora = Date.now();
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
  const inicioHoje = Date.parse(`${hoje}T00:00:00-03:00`);
  const dia = (n, hora = 10, minuto = 0) => new Date(inicioHoje + n * 86_400_000 + (hora * 60 + minuto) * 60_000).toISOString();
  const desde = Math.min(Math.max(inicioHoje + 1_000, agora - 5 * 3_600_000), agora);
  const deHoje = (fracao) => new Date(desde + (agora - desde) * fracao).toISOString();
  const datas = { cadastro: dia(-30), compras: [], turnos: [], vendas: [], devolucoes: [], garantias: [], ocorrencias: [] };

  // --- Catálogo ---
  const categorias = {};
  for (const [name, slug] of CATEGORIAS) categorias[slug] = (await post(dono, "/store/catalog/categories", { name, slug })).id;
  const p = {};
  for (const [chave, categoria, nome, brand, variacao, sku, priceCents, costCents, minStock, identifierKind] of ITENS) {
    const slug = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const produto = await post(dono, "/store/catalog/products", { name: nome, slug, categoryId: categorias[categoria], brand });
    const v = await post(socio, `/store/catalog/products/${produto.id}/variants`, {
      name: variacao, sku, priceCents, costCents, minStock,
      tracking: identifierKind ? "SERIALIZED" : "QUANTITY", ...(identifierKind ? { identifierKind } : {}),
    });
    p[chave] = { id: v.id, preco: priceCents, custo: costCents, tipo: identifierKind };
  }

  const fornecedores = [];
  for (const [name, email, phone] of [
    ["Atlas Distribuidora (fictícia)", "compras@atlas.example", "(11) 90000-0001"],
    ["Conecta Acessórios (fictícia)", "vendas@conecta.example", "(11) 90000-0002"],
    ["Essência do Mar Perfumaria (fictícia)", "pedidos@essencia.example", "(11) 90000-0003"],
  ]) fornecedores.push((await post(dono, "/store/catalog/suppliers", { name, contact: { email, phone } })).id);

  // --- Clientes (fictícios) ---
  const clientes = {};
  // CPFs inventados, só com os dígitos de controle certos.
  for (const [chave, name, phone, cpf] of [
    ["helena", "Helena Duarte", "(82) 90000-0101", "123.456.101-82"],
    ["caio", "Caio Martins", "(82) 90000-0102", "234.567.102-59"],
    ["lucia", "Lúcia Ferraz", "(82) 90000-0103", "345.678.103-25"],
    ["davi", "Davi Rocha", "(82) 90000-0104", "456.789.104-00"],
  ]) clientes[chave] = (await post(socio, "/store/customers", { name, contact: { phone, email: `${chave}@cliente.example`, cpf } })).id;

  // --- Compras ---
  async function comprar(fornecedor, linhas, { criada, recebida, prevista, receber, nota }) {
    const compra = await post(socio, "/admin/purchases", {
      supplierId: fornecedores[fornecedor], expectedAt: prevista, notes: nota,
      items: linhas.map(([k, quantity]) => ({ variantId: p[k].id, quantity, unitCostCents: p[k].custo })),
    }, randomUUID());
    if (receber) {
      await post(socio, `/admin/purchases/${compra.id}/receive`, {
        items: receber.map(([k, quantity]) => ({
          variantId: p[k].id, quantity,
          ...(p[k].tipo ? { identifiers: Array.from({ length: quantity }, p[k].tipo === "IMEI" ? imei : serie) } : {}),
        })),
      }, randomUUID());
    }
    datas.compras.push({ id: compra.id, createdAt: criada, receivedAt: recebida });
  }
  const c1 = [["ip15", 6], ["s24", 5], ["ip16", 4], ["a55", 3], ["watchse", 4], ["gwatch", 4]];
  const c2 = [["capa", 20], ["carreg", 18], ["airpods", 8], ["pelic", 12], ["cabo", 30], ["caixa", 2]];
  const c3 = [["brisa", 10], ["ambar", 3]];
  await comprar(0, c1, { criada: dia(-22), recebida: dia(-18), prevista: dia(-18), receber: c1, nota: "Lote de aparelhos." });
  await comprar(1, c2, { criada: dia(-20), recebida: dia(-16), prevista: dia(-16), receber: c2, nota: "Reposição de acessórios." });
  await comprar(2, c3, { criada: dia(-19), recebida: dia(-14), prevista: dia(-14), receber: c3 });
  await comprar(1, [["capa", 10], ["carreg", 10]], { criada: dia(-8), recebida: dia(-4, 15), prevista: dia(-3), receber: [["capa", 5]], nota: "Restante prometido pelo fornecedor." });
  await comprar(0, [["a55", 5]], { criada: dia(-9), prevista: dia(-3, 12), nota: "Entrega atrasada." });
  await comprar(1, [["pelic", 40], ["caixa", 6]], { criada: dia(-1, 16), prevista: dia(2, 12) });

  // --- Caixa e vendas ---
  const vendas = {};
  async function abrir(token, openedAt, openingCashCents) {
    const turno = await post(token, "/store/cash/shifts", { openingCashCents });
    const registro = { id: turno.id, openedAt };
    datas.turnos.push(registro);
    return registro;
  }
  async function vender(token, nome, method, linhas, at, { cliente = "davi", desconto = 0 } = {}) {
    const items = [];
    let total = 0;
    for (const [k, quantity] of linhas) {
      const item = { variantId: p[k].id, quantity };
      if (p[k].tipo) {
        const unidades = await api(`/admin/inventory/variants/${p[k].id}/units?limit=100`, { token });
        item.unitIds = unidades.filter((u) => u.status === "AVAILABLE").slice(0, quantity).map((u) => u.id);
      }
      items.push(item);
      total += p[k].preco * quantity;
    }
    const venda = await post(token, "/store/sales", {
      method, items, expectedTotalCents: total - desconto, paymentReceived: true,
      ...(desconto && { discountCents: desconto }), customerId: clientes[cliente],
      ...(method === "CASH" ? {} : { paymentReference: ref(method === "PIX" ? "PIX" : "TERM01") }),
    }, randomUUID());
    vendas[nome] = { ...venda, at };
    datas.vendas.push({ id: venda.id, at });
  }
  async function fechar(token, turno, closedAt, diferenca = 0) {
    const { expected } = await api(`/store/cash/shifts/${turno.id}`, { token });
    await post(token, `/store/cash/shifts/${turno.id}/close`, { counted: { ...expected, CASH: expected.CASH + diferenca } });
    turno.closedAt = closedAt;
  }
  async function revisar(turno, reviewedAt) {
    await post(dono, `/store/cash/shifts/${turno.id}/review`);
    turno.reviewedAt = reviewedAt;
  }

  let t = await abrir(socio, dia(-9, 9), 20000);
  await vender(socio, "s1", "CARD_CREDIT", [["ip15", 1], ["capa", 1], ["pelic", 1]], dia(-9, 11, 20), { cliente: "helena" });
  await vender(socio, "s2", "PIX", [["cabo", 2], ["carreg", 1]], dia(-9, 15, 40));
  await fechar(socio, t, dia(-9, 18, 10));
  await revisar(t, dia(-8, 9, 30));
  t = await abrir(socio, dia(-6, 9), 20000);
  await vender(socio, "s3", "CARD_DEBIT", [["s24", 1]], dia(-6, 10, 45), { cliente: "caio", desconto: 19900 });
  await vender(socio, "s4", "CASH", [["caixa", 2]], dia(-6, 16, 5));
  await fechar(socio, t, dia(-6, 18, 15));
  await revisar(t, dia(-5, 9, 10));
  t = await abrir(socio, dia(-3, 9), 15000);
  await vender(socio, "s5", "PIX", [["airpods", 2]], dia(-3, 12, 10));
  await vender(socio, "s6", "CASH", [["capa", 3], ["pelic", 2]], dia(-3, 17), { cliente: "lucia", desconto: 3695 });
  await fechar(socio, t, dia(-3, 18, 5));
  await revisar(t, dia(-2, 9, 20));
  t = await abrir(socio, dia(-1, 9), 15000);
  await vender(socio, "s7", "CARD_CREDIT", [["ip16", 1], ["carreg", 1]], dia(-1, 11, 35), { cliente: "helena" });
  await vender(socio, "s8", "PIX", [["a55", 1]], dia(-1, 16, 25));
  await fechar(socio, t, dia(-1, 18));
  await revisar(t, deHoje(0));

  // Sócio: turno de hoje já fechado, faltando R$ 2,00, aguardando revisão.
  t = await abrir(socio, deHoje(0), 20000);
  await vender(socio, "s9", "CARD_DEBIT", [["ambar", 2]], deHoje(0.1), { cliente: "lucia" });
  await vender(socio, "s10", "CASH", [["pelic", 2], ["cabo", 1]], deHoje(0.2));
  await fechar(socio, t, deHoje(0.3), -200);

  // Proprietário: turno aberto.
  await abrir(dono, deHoje(0.35), 30000);
  await vender(dono, "s11", "CARD_CREDIT", [["watchse", 1]], deHoje(0.5));
  await vender(dono, "s12", "PIX", [["brisa", 1], ["capa", 1]], deHoje(0.65));

  const item = (nome, k) => vendas[nome].items.find((i) => i.variantId === p[k].id);
  await post(dono, `/store/sales/${vendas.s6.id}/returns`, {
    reason: "Cliente levou uma capa a mais.", refundCompleted: true,
    items: [{ orderItemId: item("s6", "capa").id, quantity: 1, disposition: "RESTOCK" }],
  }, randomUUID());
  datas.devolucoes.push({ orderId: vendas.s6.id, at: deHoje(0.75) });
  const ocorrencia = await post(dono, "/store/cash/discrepancies", { method: "PIX", amountCents: 4990, reference: ref("PIX") });
  datas.ocorrencias.push({ id: ocorrencia.id, at: deHoje(0.85) });

  // --- Garantias ---
  async function garantia(venda, k, motivo, etapas, createdAt, updatedAt) {
    const caso = await post(socio, "/store/warranties", { orderId: vendas[venda].id, orderItemId: item(venda, k).id, reason: motivo });
    for (const status of etapas) {
      await api(`/store/warranties/${caso.id}/status`, {
        token: socio, metodo: "PATCH",
        corpo: { status, ...(status === "COMPLETED" ? { resolution: "Cabo flex substituído e aparelho testado." } : {}) },
      });
    }
    datas.garantias.push({
      id: caso.id, createdAt, updatedAt: etapas.length ? updatedAt : createdAt,
      closedAt: etapas.includes("COMPLETED") ? updatedAt : undefined,
    });
  }
  await garantia("s1", "ip15", "Aparelho não carrega com o cabo original.", ["AWAITING_RECEIPT", "IN_REVIEW", "COMPLETED"], dia(-7, 14), dia(-4, 11));
  await garantia("s3", "s24", "Tela apresenta linhas verticais.", ["AWAITING_RECEIPT", "IN_REVIEW"], dia(-4, 10, 30), dia(-2, 15));
  await garantia("s5", "airpods", "Fone esquerdo sem som.", ["AWAITING_RECEIPT"], dia(-2, 11), dia(-1, 9, 45));
  await garantia("s7", "ip16", "Bateria descarrega muito rápido.", [], deHoje(0.4), deHoje(0.4));

  await executarBanco("datar", datas);
  console.log(`Dados de exemplo criados. Acessos em ${arquivo("acessos.txt")}`);
}
