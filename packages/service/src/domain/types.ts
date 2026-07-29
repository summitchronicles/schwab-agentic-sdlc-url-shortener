export interface ShortUrl {
  code: string;
  longUrl: string;
  createdAt: string;
  expiresAt: string | null;
  hits: number;
  uniqueVisitors: number;
  lastAccessedAt: string | null;
}

export interface CreateShortUrlInput {
  longUrl: string;
  customAlias?: string;
  ttlSeconds?: number;
}

export class ValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
    this.name = "ValidationError";
  }
}

export class AliasTakenError extends Error {
  constructor(alias: string) {
    super(`Alias "${alias}" is already in use`);
    this.name = "AliasTakenError";
  }
}

export class CodeSpaceExhaustedError extends Error {
  constructor() {
    super("Could not allocate a unique short code after the retry budget was exhausted");
    this.name = "CodeSpaceExhaustedError";
  }
}
