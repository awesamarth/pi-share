import type { AnyShareEnvelope, ShareMetadata, UploadResponse } from "./types.ts";

export const DEFAULT_API_URL = "https://pi-share.samarthsaxena1672003.workers.dev";

function cleanBaseUrl(baseUrl?: string) {
  return (baseUrl ?? process.env.PI_SHARE_API_URL ?? DEFAULT_API_URL).replace(/\/$/, "");
}

export async function uploadShare(envelope: AnyShareEnvelope, options: { apiUrl?: string; ttlDays?: number } = {}) {
  const base = cleanBaseUrl(options.apiUrl);
  const res = await fetch(`${base}/v1/shares`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ envelope, ttlDays: options.ttlDays }),
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as UploadResponse;
}

export async function fetchShare(id: string, options: { apiUrl?: string } = {}) {
  const base = cleanBaseUrl(options.apiUrl);
  const res = await fetch(`${base}/v1/shares/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Fetch failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as { envelope: AnyShareEnvelope; metadata: ShareMetadata };
}

export async function deleteShare(id: string, deleteToken: string, options: { apiUrl?: string } = {}) {
  const base = cleanBaseUrl(options.apiUrl);
  const res = await fetch(`${base}/v1/shares/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ deleteToken }),
  });
  if (!res.ok) throw new Error(`Delete failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as { ok: true };
}
