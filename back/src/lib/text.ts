/** Texto que o PostgreSQL nao guarda: byte nulo ou metade de um par UTF-16. */
const unstorable = /\0|\p{Surrogate}/u;

/** Caminho do primeiro texto que o banco recusaria, ou `null`. Sem recursao: o corpo pode vir muito aninhado. */
export function findUnstorableText(root: unknown): string | null {
  const pending: Array<{ value: unknown; path: string }> = [{ value: root, path: "" }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { value, path } = next;
    if (typeof value === "string" && unstorable.test(value)) return path;
    if (value === null || typeof value !== "object") continue;
    for (const [key, child] of Object.entries(value)) {
      if (unstorable.test(key)) return path;
      if (typeof child === "string" || (child !== null && typeof child === "object")) {
        pending.push({ value: child, path: path.length > 200 ? path : path ? `${path}.${key}` : key });
      }
    }
  }
  return null;
}

/** Para `contains` e `startsWith` do Prisma: %, _ e \\ valem como texto, e nao como curinga. */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");
