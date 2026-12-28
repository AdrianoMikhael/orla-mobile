// Carrega o back sem alterá-lo (executado com cwd em back/ e o carregador tsx).
import { Server } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

// O back escuta em 0.0.0.0; no ambiente local restringimos a este computador.
const escutar = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  if (args[1] === "0.0.0.0") args[1] = "127.0.0.1";
  return escutar.apply(this, args);
};

// No Windows não há SIGTERM entre processos: o pedido chega pelo canal IPC.
// Se o iniciador morrer, o canal fecha e o back também encerra.
let saindo = false;
function sair() {
  if (saindo) return;
  saindo = true;
  if (process.connected) process.disconnect();
  process.emit("SIGTERM");
  setTimeout(() => process.exit(0), 8_000).unref();
}
process.on("message", (m) => { if (m === "parar") sair(); });
process.on("disconnect", sair);

await import(pathToFileURL(path.resolve("src/server.ts")).href);
