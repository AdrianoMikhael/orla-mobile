import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
// @ts-expect-error O script roda fora do build e nao tem tipos.
import { backupKeepDays, pruneBackups } from "../../docker/deploy/backup.mjs";

let folder: string;
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), "orla-retencao-")); });
afterEach(() => rm(folder, { recursive: true, force: true }));
const name = (day: string, end = "") => `orla-${day}T030000000Z-0f8fad5b-d9cb-469f-a165-70867728950e.dump.cms${end}`;
const now = Date.parse("2027-02-01T00:00:00Z");
const put = (...files: string[]) => Promise.all(files.map((file) => writeFile(join(folder, file), "x")));

it("apaga so as copias proprias mais antigas que o prazo", async () => {
  const keep = [name("20270131"), name("20270105"), "anotacoes.txt", "orla-20200101.dump.cms", "outro-20200101T030000000Z.dump.cms"];
  const old = [name("20261201"), name("20261101", ".partial")];
  await put(...keep, ...old);
  expect((await pruneBackups(folder, 30, now)).sort()).toEqual([...old].sort());
  expect((await readdir(folder)).sort()).toEqual([...keep].sort());
});

it("mantem a copia completa mais nova, mesmo vencida", async () => {
  await put(name("20250101"), name("20250201"), name("20250301", ".partial"));
  await pruneBackups(folder, 1, now);
  expect(await readdir(folder)).toEqual([name("20250201")]);
});

it("vazio guarda tudo e valor invalido e recusado", () => {
  expect(backupKeepDays({})).toBeNull();
  expect(backupKeepDays({ ORLA_BACKUP_KEEP_DAYS: "30" })).toBe(30);
  for (const wrong of ["0", "-1", "abc", "1.5"]) expect(() => backupKeepDays({ ORLA_BACKUP_KEEP_DAYS: wrong })).toThrow("ORLA_BACKUP_KEEP_DAYS");
});
