import { Router } from "express";
import { validateLongUrl } from "../domain/validation.js";
import { AliasTakenError, CodeSpaceExhaustedError, ValidationError } from "../domain/types.js";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

// Hard cap on batch size: without one, a single request can force the server
// to allocate an unbounded number of codes in one event-loop turn — a cheap
// self-inflicted DoS. Flagged in docs/brownfield/impact-analysis.md and
// enforced here; the release gate greps for this constant before shipping.
const MAX_BATCH_SIZE = 50;

export function batchShortenRouter(store: UrlStore, baseUrl: string): Router {
  const router = Router();

  router.post(
    "/api/shorten/batch",
    asyncHandler(async (req, res) => {
      const urls: unknown = req.body?.urls;
      if (!Array.isArray(urls) || urls.length === 0) {
        return res.status(400).json({ error: { code: "VALIDATION_ERROR", field: "urls", message: "urls must be a non-empty array" } });
      }
      if (urls.length > MAX_BATCH_SIZE) {
        return res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            field: "urls",
            message: `urls must contain at most ${MAX_BATCH_SIZE} items (got ${urls.length})`,
          },
        });
      }

      const results = await Promise.all(
        urls.map(async (raw: unknown) => {
          try {
            const longUrl = validateLongUrl(raw);
            const record = await store.create({ longUrl });
            return { url: raw, code: record.code, shortUrl: `${baseUrl}/${record.code}` };
          } catch (err) {
            if (err instanceof ValidationError || err instanceof AliasTakenError || err instanceof CodeSpaceExhaustedError) {
              return { url: raw, error: err.message };
            }
            return { url: raw, error: "unexpected error" };
          }
        })
      );

      // 207 Multi-Status: the call as a whole succeeded, but individual items
      // may have failed independently — the client needs per-item results, not
      // a single pass/fail for the batch.
      return res.status(207).json({ results });
    })
  );

  return router;
}
