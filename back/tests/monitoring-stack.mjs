import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createMockReceiver } from "../docker/monitoring/mock-alerts.mjs";

const directory = fileURLToPath(new URL("../docker/monitoring/", import.meta.url));
const local = "127.0.0.1";
const running = [];
const mockAlertSource = process.argv.includes("--mock-alert-source");
const windows = process.platform === "win32";
const binary = (name) => {
  const filename = windows ? (["alloy", "loki"].includes(name) ? `${name}-windows-amd64.exe` : `${name}.exe`) : name;
  return process.env.ORLA_MONITORING_BIN_DIR ? join(process.env.ORLA_MONITORING_BIN_DIR, filename) : filename;
};

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, local, resolve);
  });
  return server.address().port;
}

async function freePort() {
  const socket = createTcpServer();
  const port = await listen(socket);
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

function start(name, args, env = process.env) {
  let child;
  try {
    child = spawn(binary(name), args, { env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  } catch (error) {
    throw new Error(`Falha ao iniciar ${name}: ${error.code ?? error.name}`);
  }
  const state = { child, name, error: "", closed: new Promise(resolve => child.once("close", resolve)) };
  child.once("error", error => { state.error = error.code ?? error.name; });
  child.stderr.on("data", part => { state.error = (state.error + part).slice(-3_000); });
  running.push(state);
}

async function until(condition, limit = 20_000) {
  const expires = Date.now() + limit;
  while (Date.now() < expires) {
    const value = await condition();
    if (value) return value;
    await delay(200);
  }
  throw new Error("O monitoramento simulado nao ficou pronto no prazo.");
}

async function get(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
    return response.ok ? response : null;
  } catch {
    return null;
  }
}

const cache = fileURLToPath(new URL("../node_modules/.cache/", import.meta.url));
await mkdir(cache, { recursive: true });
const parent = await realpath(cache);
const scratch = await mkdtemp(join(parent, "orla-monitoring-"));
const output = [];
const alerts = createMockReceiver((record) => output.push(record));
const token = randomBytes(32).toString("hex");
const exporter = createServer((request, response) => {
  if (request.url !== "/metrics" || request.headers.authorization !== `Bearer ${token}`) return response.writeHead(401).end();
  response.setHeader("Content-Type", "text/plain; version=0.0.4");
  response.end('orla_postgres_collection_up 1\norla_queue_items{queue="PAYMENT_ACTION",state="NEEDS_REVIEW"} 1\n');
});
const syslog = createSocket("udp4");

async function configure(name, content) {
  const filename = join(scratch, name);
  await writeFile(filename, content, { mode: 0o600 });
  return filename;
}

try {
  const rulesTest = spawnSync(binary("promtool"), ["test", "rules", "alerts.test.yml"], {
    cwd: directory, stdio: "inherit", windowsHide: true, timeout: 20_000,
  });
  assert.equal(rulesTest.status, 0, "promtool deve aprovar as regras de produção.");
  const ports = [];
  for (let i = 0; i < 6; i++) {
    let port;
    do { port = await freePort(); } while (ports.includes(port));
    ports.push(port);
  }
  const [managerPort, promPort, lokiPort, lokiGrpc, alloyPort, syslogPort] = ports;
  const receiverPort = await listen(alerts);
  const metricsPort = await listen(exporter);

  const notificationConfig = await configure("alertmanager.yml",
    (await readFile(join(directory, "alertmanager.yml"), "utf8"))
      .replace("15s", "1s").replace("alert-sink:8080", `${local}:${receiverPort}`));
  const ruleConfig = (await readFile(join(directory, "alerts.yml"), "utf8")).replace(/^        for: .+$/gm, "        for: 0s");
  await configure("alerts.yml", ruleConfig);
  const tokenFile = await configure("metrics-token", token);
  const metricsConfig = await configure("prometheus.yml",
    (await readFile(join(directory, "prometheus.yml"), "utf8"))
      .replaceAll("15s", "1s").replace("8s", "1s").replace("/run/secrets/metrics_token", JSON.stringify(tokenFile))
      .replace("api:9464", `${local}:${metricsPort}`).replace("alertmanager:9093", `${local}:${managerPort}`));
  const lokiConfig = await configure("loki.yml",
    (await readFile(join(directory, "loki.yml"), "utf8")).replaceAll("/loki", JSON.stringify(join(scratch, "loki").replaceAll("\\", "/")).slice(1, -1)));
  const alloyConfig = await configure("config.alloy",
    (await readFile(join(directory, "config.alloy"), "utf8")).replace("0.0.0.0:1514", `${local}:${syslogPort}`)
      .replace("loki:3100", `${local}:${lokiPort}`));

  start("alertmanager", [`--config.file=${notificationConfig}`, `--web.listen-address=${local}:${managerPort}`,
    `--storage.path=${join(scratch, "alertmanager")}`, "--cluster.listen-address="]);
  if (!mockAlertSource) {
    start("prometheus", [`--config.file=${metricsConfig}`, `--web.listen-address=${local}:${promPort}`,
      `--storage.tsdb.path=${join(scratch, "prometheus")}`]);
  }
  start("loki", [`-config.file=${lokiConfig}`, `-server.http-listen-address=${local}`, `-server.http-listen-port=${lokiPort}`,
    `-server.grpc-listen-address=${local}`, `-server.grpc-listen-port=${lokiGrpc}`]);
  start("alloy", ["run", "--disable-reporting", `--server.http.listen-addr=${local}:${alloyPort}`, `--storage.path=${join(scratch, "alloy")}`, alloyConfig],
    { ...process.env, ORLA_ENVIRONMENT: "staging" });

  const http = (port, resource) => `http://${local}:${port}${resource}`;
  if (mockAlertSource) {
    await until(() => get(http(managerPort, "/-/ready")));
    const result = await fetch(http(managerPort, "/api/v2/alerts"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{
        labels: { alertname: "OrlaPaymentNeedsReview", component: "payment", severity: "critical" },
        annotations: { summary: "Operacao ficticia para teste de alerta." },
        startsAt: new Date().toISOString(),
      }]),
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(result.status, 200, "Alertmanager deve aceitar o alerta ficticio.");
  } else {
    await until(() => get(http(promPort, "/-/ready")));
  }
  await until(() => output.find((item) => item.name === "OrlaPaymentNeedsReview" && item.status === "firing"));
  console.info(mockAlertSource
    ? "Alertmanager recebeu o alerta ficticio e notificou o receptor simulado."
    : "Prometheus coletou métricas e Alertmanager notificou o receptor simulado.");

  await until(() => get(http(lokiPort, "/ready")), 35_000);
  await until(() => get(http(alloyPort, "/-/ready")));
  const marker = `orla-smoke-${randomBytes(8).toString("hex")}`;
  function send(message) {
    const record = `<14>1 ${new Date().toISOString()} fixture orla-api - - - ${message}`;
    return new Promise((resolve, reject) => syslog.send(record, syslogPort, local, err => err ? reject(err) : resolve()));
  }
  await send(JSON.stringify({ service: "orla-api", msg: marker }));
  await send("linha-ficticia-invalida");
  await send(JSON.stringify({ service: "outro-produtor", msg: "produtor-ficticio-indesejado" }));
  const entries = await until(async () => {
    const query = encodeURIComponent('{service="orla-api",environment="staging"}');
    const response = await get(http(lokiPort, `/loki/api/v1/query_range?query=${query}`));
    if (!response) return;
    const result = (await response.json()).data?.result;
    return JSON.stringify(result).includes(marker) ? result : undefined;
  }, 35_000);
  assert.doesNotMatch(JSON.stringify(entries), /linha-ficticia-invalida|produtor-ficticio-indesejado/);
  console.info("Alloy centralizou o log JSON no Loki e descartou mensagens inválidas.");
} catch (error) {
  console.error(error.message);
  for (const state of running) if (state.error) console.error(state.name, state.error);
  process.exitCode = 1;
} finally {
  for (const { child } of running) if (child.exitCode === null) child.kill();
  await Promise.all(running.map(state => state.closed));
  alerts.close();
  exporter.close();
  try { syslog.close(); } catch { /* socket was not opened if startup failed */ }
  const target = await realpath(scratch);
  if (dirname(target) === parent && basename(target).startsWith("orla-monitoring-")) {
    await rm(target, { recursive: true, force: true, maxRetries: 4 });
  }
}
