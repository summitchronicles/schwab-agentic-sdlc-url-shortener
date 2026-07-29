import { describe, expect, it } from "vitest";
import { validateCustomAlias, validateLongUrl, validateTtlSeconds } from "../src/domain/validation.js";
import { ValidationError } from "../src/domain/types.js";

describe("validateLongUrl", () => {
  it("accepts a well-formed https URL", () => {
    expect(validateLongUrl("https://example.com/path?q=1")).toBe("https://example.com/path?q=1");
  });

  it("rejects an empty string", () => {
    expect(() => validateLongUrl("")).toThrow(ValidationError);
  });

  it("rejects a non-string", () => {
    expect(() => validateLongUrl(123)).toThrow(ValidationError);
  });

  it("rejects a relative path (no scheme)", () => {
    expect(() => validateLongUrl("/just/a/path")).toThrow(ValidationError);
  });

  it("rejects dangerous schemes", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,<script>1</script>", "file:///etc/passwd"]) {
      expect(() => validateLongUrl(url)).toThrow(ValidationError);
    }
  });

  it("rejects URLs over the length cap", () => {
    const huge = "https://example.com/" + "a".repeat(3000);
    expect(() => validateLongUrl(huge)).toThrow(ValidationError);
  });
});

describe("validateCustomAlias", () => {
  it("passes through undefined", () => {
    expect(validateCustomAlias(undefined)).toBeUndefined();
  });

  it("accepts a valid alias", () => {
    expect(validateCustomAlias("my_alias-1")).toBe("my_alias-1");
  });

  it("rejects aliases that are too short", () => {
    expect(() => validateCustomAlias("ab")).toThrow(ValidationError);
  });

  it("rejects aliases with disallowed characters", () => {
    expect(() => validateCustomAlias("has space")).toThrow(ValidationError);
    expect(() => validateCustomAlias("has/slash")).toThrow(ValidationError);
  });
});

describe("validateTtlSeconds", () => {
  it("passes through undefined", () => {
    expect(validateTtlSeconds(undefined)).toBeUndefined();
  });

  it("accepts a positive number", () => {
    expect(validateTtlSeconds(3600)).toBe(3600);
  });

  it("rejects zero and negative values", () => {
    expect(() => validateTtlSeconds(0)).toThrow(ValidationError);
    expect(() => validateTtlSeconds(-5)).toThrow(ValidationError);
  });

  it("rejects values beyond the 1-year cap", () => {
    expect(() => validateTtlSeconds(60 * 60 * 24 * 400)).toThrow(ValidationError);
  });
});
