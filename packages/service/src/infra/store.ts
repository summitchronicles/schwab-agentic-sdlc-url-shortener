import { createHash } from "node:crypto";
import { generateCode } from "../domain/codec.js";
import { AliasTakenError, CodeSpaceExhaustedError, type CreateShortUrlInput, type ShortUrl } from "../domain/types.js";

const CODE_GENERATION_ATTEMPTS = 5;
// Caps memory spent deduping visitors on one very popular link: once a code
// has this many distinct hashes tracked, further hits still count toward
// `hits`, they just stop growing the dedupe set. uniqueVisitors then reads as
// "at least N" past the cap — called out in the API docs, not left implicit.
const MAX_TRACKED_VISITORS_PER_CODE = 10_000;

/**
 * Storage is behind an interface on purpose: the in-memory map below is fine
 * for a prototype and for tests, but it doesn't survive a restart and doesn't
 * scale past one process. Swapping in a Postgres/Redis-backed implementation
 * later means writing one new class, not touching routes or domain logic.
 */
export interface UrlStore {
  create(input: CreateShortUrlInput): Promise<ShortUrl>;
  getByCode(code: string): Promise<ShortUrl | null>;
  recordHit(code: string, visitorId?: string): Promise<ShortUrl | null>;
  size(): Promise<number>;
}

/** Not an anonymization guarantee: an unsalted hash of an IPv4 address is
 * reversible by dictionary lookup over the (small) address space. It only
 * needs to be a stable per-visitor dedup key, which this provides — it is
 * not a substitute for a real privacy review if a no-PII requirement ever
 * applies here (see docs/ambiguous/design.md). */
function hashVisitorId(visitorId: string): string {
  return createHash("sha256").update(visitorId).digest("hex").slice(0, 16);
}

export class InMemoryUrlStore implements UrlStore {
  private readonly byCode = new Map<string, ShortUrl>();
  private readonly visitorHashesByCode = new Map<string, Set<string>>();

  async create(input: CreateShortUrlInput): Promise<ShortUrl> {
    const code = input.customAlias ? await this.reserveAlias(input.customAlias) : await this.reserveGeneratedCode();
    const now = new Date();
    const record: ShortUrl = {
      code,
      longUrl: input.longUrl,
      createdAt: now.toISOString(),
      expiresAt: input.ttlSeconds ? new Date(now.getTime() + input.ttlSeconds * 1000).toISOString() : null,
      hits: 0,
      uniqueVisitors: 0,
      lastAccessedAt: null,
    };
    this.byCode.set(code, record);
    return record;
  }

  async getByCode(code: string): Promise<ShortUrl | null> {
    return this.byCode.get(code) ?? null;
  }

  async recordHit(code: string, visitorId?: string): Promise<ShortUrl | null> {
    const record = this.byCode.get(code);
    if (!record) return null;
    record.hits += 1;
    record.lastAccessedAt = new Date().toISOString();

    if (visitorId) {
      let hashes = this.visitorHashesByCode.get(code);
      if (!hashes) {
        hashes = new Set();
        this.visitorHashesByCode.set(code, hashes);
      }
      if (hashes.size < MAX_TRACKED_VISITORS_PER_CODE) {
        hashes.add(hashVisitorId(visitorId));
      }
      record.uniqueVisitors = hashes.size;
    }

    return record;
  }

  async size(): Promise<number> {
    return this.byCode.size;
  }

  private async reserveAlias(alias: string): Promise<string> {
    if (this.byCode.has(alias)) throw new AliasTakenError(alias);
    return alias;
  }

  private async reserveGeneratedCode(): Promise<string> {
    for (let attempt = 0; attempt < CODE_GENERATION_ATTEMPTS; attempt++) {
      const candidate = generateCode();
      if (!this.byCode.has(candidate)) return candidate;
    }
    throw new CodeSpaceExhaustedError();
  }
}
