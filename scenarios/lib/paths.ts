import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Repo root, resolved from this file's location rather than process.cwd() —
 * scenario stages need it to be correct even if the CLI is invoked from elsewhere. */
export const REPO_ROOT = resolve(here, "..", "..");
export const SERVICE_DIR = resolve(REPO_ROOT, "packages", "service");
export const DOCS_DIR = resolve(REPO_ROOT, "docs");
