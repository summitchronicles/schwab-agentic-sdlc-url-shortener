import { Router } from "express";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function analyticsExportRouter(store: UrlStore): Router {
  const router = Router();

  router.get(
    "/api/analytics/:code/export.csv",
    asyncHandler(async (req, res) => {
      const { code } = req.params;
      if (!code) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Unknown route" } });

      const record = await store.getByCode(code);
      if (!record) {
        return res.status(404).json({ error: { code: "NOT_FOUND", message: `No URL found for code "${code}"` } });
      }

      const header = "code,longUrl,createdAt,expiresAt,totalHits,uniqueVisitors,lastAccessedAt";
      const row = [
        record.code,
        record.longUrl,
        record.createdAt,
        record.expiresAt ?? "",
        String(record.hits),
        String(record.uniqueVisitors),
        record.lastAccessedAt ?? "",
      ]
        .map(csvEscape)
        .join(",");

      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename="${code}-analytics.csv"`);
      return res.status(200).send(`${header}\n${row}\n`);
    })
  );

  return router;
}
