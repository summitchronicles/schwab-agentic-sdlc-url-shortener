import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

function buildApp() {
  return createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
}

describe("POST /api/shorten", () => {
  it("creates a short URL for a valid http(s) URL", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").send({ url: "https://example.com/some/long/path" });

    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[0-9a-zA-Z]{7}$/);
    expect(res.body.shortUrl).toBe(`http://short.test/${res.body.code}`);
    expect(res.body.longUrl).toBe("https://example.com/some/long/path");
  });

  it("rejects a missing url", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects non-http(s) protocols to close the open-redirect/XSS hole", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").send({ url: "javascript:alert(1)" });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe("url");
  });

  it("honors a valid custom alias", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").send({ url: "https://example.com", customAlias: "my-alias" });
    expect(res.status).toBe(201);
    expect(res.body.code).toBe("my-alias");
  });

  it("rejects a malformed custom alias", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").send({ url: "https://example.com", customAlias: "a" });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe("customAlias");
  });

  it("returns 409 when the custom alias is already taken", async () => {
    const app = buildApp();
    await request(app).post("/api/shorten").send({ url: "https://example.com/one", customAlias: "taken" });
    const res = await request(app).post("/api/shorten").send({ url: "https://example.com/two", customAlias: "taken" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ALIAS_TAKEN");
  });

  it("sets expiresAt when ttlSeconds is provided", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").send({ url: "https://example.com", ttlSeconds: 3600 });
    expect(res.status).toBe(201);
    expect(res.body.expiresAt).not.toBeNull();
  });

  it("rejects malformed JSON bodies with 400 instead of hanging", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten").set("Content-Type", "application/json").send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("MALFORMED_JSON");
  });
});

describe("GET /:code (redirect)", () => {
  it("redirects to the long URL and increments hit count", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/target" });
    const code = create.body.code;

    const redirect = await request(app).get(`/${code}`);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.location).toBe("https://example.com/target");

    const analytics = await request(app).get(`/api/analytics/${code}`);
    expect(analytics.body.totalHits).toBe(1);
  });

  it("returns 404 for an unknown code", async () => {
    const app = buildApp();
    const res = await request(app).get("/doesnotexist");
    expect(res.status).toBe(404);
  });

  it("returns 410 for an expired code", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/soon-gone", ttlSeconds: 0.001 });
    await new Promise((r) => setTimeout(r, 20));
    const res = await request(app).get(`/${create.body.code}`);
    expect(res.status).toBe(410);
  });
});

describe("GET /api/analytics/:code", () => {
  it("returns 404 for an unknown code", async () => {
    const app = buildApp();
    const res = await request(app).get("/api/analytics/nope");
    expect(res.status).toBe(404);
  });

  it("reports zero hits before any redirect", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com" });
    const res = await request(app).get(`/api/analytics/${create.body.code}`);
    expect(res.body.totalHits).toBe(0);
    expect(res.body.lastAccessedAt).toBeNull();
  });
});

describe("GET /health", () => {
  it("reports ok", async () => {
    const app = buildApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });
});

describe("rate limiting", () => {
  it("returns 429 once the per-window budget is exceeded", async () => {
    const app = createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 2 } });
    await request(app).get("/health");
    await request(app).get("/health");
    const res = await request(app).get("/health");
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });
});
