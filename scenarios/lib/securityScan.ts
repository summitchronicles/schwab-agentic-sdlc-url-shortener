import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "AWS access key", pattern: /AKIA[0-9A-Z]{16}/ },
  { name: "hardcoded password assignment", pattern: /password\s*[:=]\s*["'][^"']+["']/i },
  { name: "hardcoded API key assignment", pattern: /api[_-]?key\s*[:=]\s*["'][^"']{8,}["']/i },
  { name: "PEM private key block", pattern: /-----BEGIN (RSA |EC )?PRIVATE KEY-----/ },
];

function listFiles(dir: string, extFilter: string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...listFiles(full, extFilter));
    } else if (extFilter.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

/** Real static scan, not a mock: greps source for common hardcoded-secret
 * shapes. Cheap and far from a full SAST tool, but it's a genuine guardrail —
 * it will actually fail the release gate if someone commits a literal key. */
export function scanForHardcodedSecrets(dir: string): { clean: boolean; findings: string[] } {
  const findings: string[] = [];
  for (const file of listFiles(dir, [".ts"])) {
    const content = readFileSync(file, "utf-8");
    for (const { name, pattern } of SECRET_PATTERNS) {
      if (pattern.test(content)) {
        findings.push(`${name} pattern matched in ${file}`);
      }
    }
  }
  return { clean: findings.length === 0, findings };
}
