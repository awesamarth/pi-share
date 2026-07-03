import { gzipSync, gunzipSync } from "node:zlib";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import type { AnyShareEnvelope, EncryptedShareEnvelope, ShareEnvelope, ShareProfile } from "./types.ts";
import { validateProfile } from "./profile.ts";

const SCRYPT_KEYLEN = 32;

export function createEnvelope(profile: ShareProfile, password?: string): AnyShareEnvelope {
  validateProfile(profile);
  const gz = gzipSync(Buffer.from(JSON.stringify(profile), "utf8"));

  if (!password) {
    return {
      schemaVersion: 1,
      name: profile.name,
      encoding: "gzip+base64",
      encrypted: false,
      payload: gz.toString("base64"),
    } satisfies ShareEnvelope;
  }

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, SCRYPT_KEYLEN);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(gz), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    schemaVersion: 1,
    name: profile.name,
    encoding: "gzip+base64",
    encrypted: true,
    crypto: {
      algorithm: "aes-256-gcm",
      kdf: "scrypt",
      saltBase64: salt.toString("base64"),
      ivBase64: iv.toString("base64"),
      tagBase64: tag.toString("base64"),
    },
    payload: ciphertext.toString("base64"),
  } satisfies EncryptedShareEnvelope;
}

export function openEnvelope(envelope: AnyShareEnvelope, password?: string): ShareProfile {
  if (envelope.schemaVersion !== 1 || envelope.encoding !== "gzip+base64") {
    throw new Error("Unsupported pi-share envelope");
  }

  let gz: Buffer;
  if (!envelope.encrypted) {
    gz = Buffer.from(envelope.payload, "base64");
  } else {
    if (!password) throw new Error("This share is password encrypted");
    const salt = Buffer.from(envelope.crypto.saltBase64, "base64");
    const iv = Buffer.from(envelope.crypto.ivBase64, "base64");
    const tag = Buffer.from(envelope.crypto.tagBase64, "base64");
    const key = scryptSync(password, salt, SCRYPT_KEYLEN);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    gz = Buffer.concat([decipher.update(Buffer.from(envelope.payload, "base64")), decipher.final()]);
  }

  const profile = JSON.parse(gunzipSync(gz).toString("utf8")) as ShareProfile;
  validateProfile(profile);
  return profile;
}
