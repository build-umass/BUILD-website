import {
  createCipheriv, createDecipheriv, createHash, createHmac,
  randomBytes, randomInt, scrypt, timingSafeEqual,
} from "node:crypto";
import { InterviewError } from "../../../../src/server/interview/http";

const keyFormat = /^[0-9a-f]{64}$/i;

function configuredKey(name: string): Buffer {
  const key = process.env[name];
  if (!key || !keyFormat.test(key)) {
    throw new InterviewError(503, "INTERVIEW_ACCESS_UNAVAILABLE", "Interview access is unavailable");
  }
  return Buffer.from(key, "hex");
}

export function credentialKey(): Buffer {
  return configuredKey("INTERVIEW_CREDENTIAL_KEY");
}

export function deliveryKey(): Buffer {
  const delivery = configuredKey("INTERVIEW_DELIVERY_KEY");
  if (delivery.equals(credentialKey())) {
    throw new InterviewError(503, "INTERVIEW_ACCESS_UNAVAILABLE", "Interview access is unavailable");
  }
  return delivery;
}

export function scopedDigest(key: Buffer, scope: string, value: string): string {
  return createHmac("sha256", key).update(scope).update("\0").update(value).digest("hex");
}

export function createInvitationCode(draw = randomInt): string {
  return String(draw(10_000_000)).padStart(7, "0");
}

export function sessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sessionDigest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function encryptInvitationCode(code: string, key: Buffer, event: string): Buffer<ArrayBuffer> {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(event));
  const encrypted = Buffer.concat([cipher.update(code, "ascii"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}

export function decryptInvitationCode(ciphertext: Uint8Array, key: Buffer, event: string): string {
  const decipher = createDecipheriv("aes-256-gcm", key, ciphertext.subarray(0, 12));
  decipher.setAAD(Buffer.from(event));
  decipher.setAuthTag(ciphertext.subarray(12, 28));
  return Buffer.concat([decipher.update(ciphertext.subarray(28)), decipher.final()]).toString("ascii");
}

const SCRYPT_PREFIX = "scrypt-15-8-3";
const dummyPassword = `${SCRYPT_PREFIX}:${"0".repeat(32)}:${"0".repeat(64)}`;

async function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

export async function hashInterviewerPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derivePassword(password, salt);
  return `${SCRYPT_PREFIX}:${salt.toString("hex")}:${derived.toString("hex")}`;
}

export async function verifyInterviewerPassword(password: string, encoded?: string): Promise<boolean> {
  const validHash = encoded?.match(/^scrypt-15-8-3:[0-9a-f]{32}:[0-9a-f]{64}$/);
  const [, salt, digest] = (validHash?.[0] ?? dummyPassword).split(":");
  const derived = await derivePassword(password, Buffer.from(salt, "hex"));
  return timingSafeEqual(derived, Buffer.from(digest, "hex")) && Boolean(validHash);
}
