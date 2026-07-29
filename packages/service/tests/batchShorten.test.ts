import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

function buildApp() {
  return createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
}

describe("POST /api/shorten/batch", () => {
  it("shortens every valid URL and reports per-item results", async () => {
    const app = buildApp();
    const res = await request(app)
      .post("/api/shorten/batch")
      .send({ urls: ["https://example.com/one", "https://example.com/two"] });

    expect(res.status).toBe(207);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0].code).toBeDefined();
    expect(res.body.results[1].code).toBeDefined();
  });

  it("reports a per-item error without failing the whole batch", async () => {
    const app = buildApp();
    const res = await request(app)
      .post("/api/shorten/batch")
      .send({ urls: ["https://example.com/ok", "javascript:alert(1)"] });

    expect(res.status).toBe(207);
    expect(res.body.results[0].code).toBeDefined();
    expect(res.body.results[1].error).toBeDefined();
    expect(res.body.results[1].code).toBeUndefined();
  });

  it("rejects an empty array", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten/batch").send({ urls: [] });
    expect(res.status).toBe(400);
  });

  it("rejects a batch over the size cap", async () => {
    const app = buildApp();
    const urls = Array.from({ length: 51 }, (_, i) => `https://example.com/${i}`);
    const res = await request(app).post("/api/shorten/batch").send({ urls });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe("urls");
  });
});
