import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

describe("GET /api/analytics/:code/export.csv", () => {
  it("returns a CSV row for the code's analytics", async () => {
    const app = createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/csv" });
    const res = await request(app).get(`/api/analytics/${create.body.code}/export.csv`);

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.text.split("\n")[0]).toBe("code,longUrl,createdAt,expiresAt,totalHits,uniqueVisitors,lastAccessedAt");
    expect(res.text).toContain(create.body.code);
  });

  it("returns 404 for an unknown code", async () => {
    const app = createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
    const res = await request(app).get("/api/analytics/nope/export.csv");
    expect(res.status).toBe(404);
  });
});
