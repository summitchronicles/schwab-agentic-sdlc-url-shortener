import { randomInt } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DEFAULT_LENGTH = 7;

/** crypto-random, not sequential — a sequential/incrementing code would let
 * anyone enumerate every short URL ever created (id 1, 2, 3, ...) and scrape
 * the whole link table. Collision odds at length 7 over this alphabet are
 * astronomically low, but the store still checks and the caller retries. */
export function generateCode(length: number = DEFAULT_LENGTH): string {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ALPHABET[randomInt(0, ALPHABET.length)];
  }
  return code;
}
