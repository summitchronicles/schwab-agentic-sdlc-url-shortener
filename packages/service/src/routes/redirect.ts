import { Router } from "express";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

const RESERVED_PATHS = new Set(["api", "health"]);

export function redirectRouter(store: UrlStore): Router {
  const router = Router();

  router.get("/:code", asyncHandler(async (req, res) => {
    const { code } = req.params;
    if (!code || RESERVED_PATHS.has(code)) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Unknown route" } });
    }

    const record = await store.getByCode(code);
    if (!record) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: `No URL found for code "${code}"` } });
    }
    if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
      return res.status(410).json({ error: { code: "EXPIRED", message: `Short URL "${code}" has expired` } });
    }

    await store.recordHit(code, req.ip);
    return res.redirect(302, record.longUrl);
  }));

  return router;
}
