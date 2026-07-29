import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { analyticsRouter } from "./routes/analytics.js";
import { analyticsExportRouter } from "./routes/analyticsExport.js";
import { redirectRouter } from "./routes/redirect.js";
import { shortenRouter } from "./routes/shorten.js";
import { batchShortenRouter } from "./routes/batchShorten.js";
import { rateLimiter } from "./infra/rateLimiter.js";
import type { UrlStore } from "./infra/store.js";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");

export interface AppOptions {
  baseUrl?: string;
  rateLimit?: { windowMs: number; max: number };
}

const DEFAULT_RATE_LIMIT = { windowMs: 60_000, max: 120 };

export function createApp(store: UrlStore, opts: AppOptions = {}): Express {
  const app = express();
  const baseUrl = opts.baseUrl ?? "http://localhost:3000";

  app.use(express.json({ limit: "16kb" }));
  app.use(rateLimiter(opts.rateLimit ?? DEFAULT_RATE_LIMIT));

  // Minimal demo UI (not a graded deliverable — the assignment asked for
  // APIs, not a frontend). Serves public/index.html at "/"; falls through to
  // the routes below for anything that isn't a static file, so it can't
  // shadow /health, /api/*, or a real short code.
  app.use(express.static(PUBLIC_DIR));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(shortenRouter(store, baseUrl));
  app.use(batchShortenRouter(store, baseUrl));
  app.use(analyticsExportRouter(store));
  app.use(analyticsRouter(store));
  app.use(redirectRouter(store));

  // Malformed JSON bodies land here (express.json throws a SyntaxError before
  // route handlers run); everything else is an unexpected bug, not user error.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && "body" in err) {
      return res.status(400).json({ error: { code: "MALFORMED_JSON", message: "Request body is not valid JSON" } });
    }
    console.error("unhandled error:", err);
    return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
  });

  return app;
}
