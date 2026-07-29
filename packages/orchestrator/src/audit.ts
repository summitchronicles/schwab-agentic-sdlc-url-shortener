import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AuditEvent } from "./types.js";

/** Append-only audit log. One JSON object per line, never rewritten in place,
 * so the trail can't be silently edited after the fact — audit-grade traceability. */
export class AuditLog {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
  }

  record(event: AuditEvent): void {
    appendFileSync(this.path, JSON.stringify(event) + "\n", "utf-8");
  }
}
