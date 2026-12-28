// Executa banco.ts com o Prisma e as funções do próprio back (entrada e saída em JSON).
import { spawn } from "node:child_process";
import path from "node:path";
import { BACK, LOCAL, ambienteBack } from "./comum.mjs";

export function executarBanco(acao, entrada = {}) {
  return new Promise((resolve, reject) => {
    const filho = spawn(process.execPath, ["--import", "tsx", path.join(LOCAL, "banco.ts"), acao], {
      cwd: BACK, env: ambienteBack(), windowsHide: true,
    });
    let saida = "";
    let erro = "";
    filho.stdout.on("data", (d) => { saida += d; });
    filho.stderr.on("data", (d) => { erro += d; });
    filho.on("error", reject);
    filho.on("close", (codigo) => {
      const linha = saida.split("\n").find((l) => l.startsWith("RESULTADO "));
      if (codigo !== 0 || !linha) return reject(new Error(`banco.ts ${acao} falhou. ${erro.slice(-1500)}`));
      resolve(JSON.parse(linha.slice(10)));
    });
    filho.stdin.end(JSON.stringify(entrada));
  });
}
