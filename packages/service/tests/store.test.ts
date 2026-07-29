import { describe, expect, it } from "vitest";
import { InMemoryUrlStore } from "../src/infra/store.js";
import { AliasTakenError } from "../src/domain/types.js";

describe("InMemoryUrlStore", () => {
  it("generates a unique code and stores the record", async () => {
    const store = new InMemoryUrlStore();
    const record = await store.create({ longUrl: "https://example.com" });
    expect(record.code).toHaveLength(7);
    expect(await store.getByCode(record.code)).toEqual(record);
    expect(await store.size()).toBe(1);
  });

  it("honors a custom alias", async () => {
    const store = new InMemoryUrlStore();
    const record = await store.create({ longUrl: "https://example.com", customAlias: "custom" });
    expect(record.code).toBe("custom");
  });

  it("throws AliasTakenError on a duplicate alias", async () => {
    const store = new InMemoryUrlStore();
    await store.create({ longUrl: "https://example.com/1", customAlias: "dupe" });
    await expect(store.create({ longUrl: "https://example.com/2", customAlias: "dupe" })).rejects.toThrow(AliasTakenError);
  });

  it("recordHit increments hits and sets lastAccessedAt", async () => {
    const store = new InMemoryUrlStore();
    const record = await store.create({ longUrl: "https://example.com" });
    expect(record.hits).toBe(0);
    await store.recordHit(record.code);
    const after = await store.getByCode(record.code);
    expect(after?.hits).toBe(1);
    expect(after?.lastAccessedAt).not.toBeNull();
  });

  it("recordHit on an unknown code returns null without throwing", async () => {
    const store = new InMemoryUrlStore();
    await expect(store.recordHit("nope")).resolves.toBeNull();
  });

  it("sets expiresAt from ttlSeconds and leaves it null otherwise", async () => {
    const store = new InMemoryUrlStore();
    const withTtl = await store.create({ longUrl: "https://example.com", ttlSeconds: 60 });
    const withoutTtl = await store.create({ longUrl: "https://example.com" });
    expect(withTtl.expiresAt).not.toBeNull();
    expect(withoutTtl.expiresAt).toBeNull();
  });
});
