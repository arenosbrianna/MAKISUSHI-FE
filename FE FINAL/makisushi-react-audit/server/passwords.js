import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = await scrypt(String(password), salt, 64);
  return { salt, hash: hash.toString("hex") };
}

export async function verifyPassword(password, salt, storedHash) {
  const candidate = await scrypt(String(password), String(salt), 64);
  const expected = Buffer.from(String(storedHash), "hex");
  return expected.length === candidate.length && crypto.timingSafeEqual(candidate, expected);
}
