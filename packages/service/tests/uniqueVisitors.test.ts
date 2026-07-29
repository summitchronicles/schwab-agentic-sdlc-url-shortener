import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

function buildApp() {
  return createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
}

describe("unique visitor tracking (HTTP)", () => {
  it("counts repeat visits from the same client as one unique visitor", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/a" });
    const code = create.body.code;

    await request(app).get(`/${code}`);
    await request(app).get(`/${code}`);

    const analytics = await request(app).get(`/api/analytics/${code}`);
    expect(analytics.body.totalHits).toBe(2);
    expect(analytics.body.uniqueVisitors).toBe(1);
  });

  it("reports zero unique visitors before any redirect", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/b" });
    const analytics = await request(app).get(`/api/analytics/${create.body.code}`);
    expect(analytics.body.uniqueVisitors).toBe(0);
  });
});

describe("unique visitor tracking (store)", () => {
  it("counts distinct visitor ids as distinct unique visitors, repeats as one", async () => {
    const store = new InMemoryUrlStore();
    const record = await store.create({ longUrl: "https://example.com/c" });
    await store.recordHit(record.code, "1.2.3.4");
    await store.recordHit(record.code, "5.6.7.8");
    await store.recordHit(record.code, "1.2.3.4");
    const after = await store.getByCode(record.code);
    expect(after?.hits).toBe(3);
    expect(after?.uniqueVisitors).toBe(2);
  });
});
