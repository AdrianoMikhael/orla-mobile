import { describe, expect, it } from "vitest";
import { escapeLike, findUnstorableText } from "./text.js";

describe("findUnstorableText", () => {
  it("acha byte nulo e metade de par em qualquer nivel, e aceita acento e emoji", () => {
    expect(findUnstorableText({ name: "José 😀", items: [{ note: "ok" }, 1, null, true] })).toBeNull();
    expect(findUnstorableText({ items: [{ note: "a\u0000b" }] })).toBe("items.0.note");
    expect(findUnstorableText({ name: "\ud83d" })).toBe("name");
    expect(findUnstorableText({ "a\u0000": 1 })).toBe("");
    expect(findUnstorableText(undefined)).toBeNull();
  });

  it("aguenta um corpo de 1 MB so de listas aninhadas", () => {
    let deep: unknown = "a\u0000";
    for (let i = 0; i < 500_000; i++) deep = [deep];
    expect(findUnstorableText(deep)).not.toBeNull();
  });
});

it("escapeLike trata curingas como texto", () => {
  expect(escapeLike("50%_a\\b")).toBe("50\\%\\_a\\\\b");
});
