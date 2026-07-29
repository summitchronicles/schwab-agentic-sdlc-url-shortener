import { Router } from "express";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

export function analyticsRouter(store: UrlStore): Router {
  const router = Router();

  router.get("/api/analytics/:code", asyncHandler(async (req, res) => {
    const { code } = req.params;
    if (!code) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Unknown route" } });

    const record = await store.getByCode(code);
    if (!record) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: `No URL found for code "${code}"` } });
    }
    return res.json({
      code: record.code,
      longUrl: record.longUrl,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      totalHits: record.hits,
      uniqueVisitors: record.uniqueVisitors,
      lastAccessedAt: record.lastAccessedAt,
    });
  }));

  return router;
}
