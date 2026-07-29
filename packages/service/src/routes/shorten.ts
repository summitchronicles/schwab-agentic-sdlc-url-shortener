import { Router } from "express";
import { validateCustomAlias, validateLongUrl, validateTtlSeconds } from "../domain/validation.js";
import { AliasTakenError, CodeSpaceExhaustedError, ValidationError } from "../domain/types.js";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

export function shortenRouter(store: UrlStore, baseUrl: string): Router {
  const router = Router();

  router.post("/api/shorten", asyncHandler(async (req, res) => {
    try {
      const longUrl = validateLongUrl(req.body?.url);
      const customAlias = validateCustomAlias(req.body?.customAlias);
      const ttlSeconds = validateTtlSeconds(req.body?.ttlSeconds);

      const record = await store.create({ longUrl, customAlias, ttlSeconds });

      res.status(201).json({
        code: record.code,
        shortUrl: `${baseUrl}/${record.code}`,
        longUrl: record.longUrl,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
      });
    } catch (err) {
      if (err instanceof ValidationError) {
        return res.status(400).json({ error: { code: "VALIDATION_ERROR", field: err.field, message: err.message } });
      }
      if (err instanceof AliasTakenError) {
        return res.status(409).json({ error: { code: "ALIAS_TAKEN", message: err.message } });
      }
      if (err instanceof CodeSpaceExhaustedError) {
        return res.status(503).json({ error: { code: "CODE_SPACE_EXHAUSTED", message: err.message } });
      }
      throw err;
    }
  }));

  return router;
}
