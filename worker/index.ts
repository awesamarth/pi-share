export interface Env {
  SHARES: R2Bucket;
  DB: D1Database;
  MAX_BYTES?: string;
  UPLOADS_PER_HOUR?: string;
}

type StoredEnvelope = Record<string, unknown> & { name?: string; encrypted?: boolean };

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

function error(message: string, status = 400) {
  return json({ error: message }, { status });
}

function cors(res: Response) {
  const headers = new Headers(res.headers);
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-allow-methods", "GET,POST,DELETE,OPTIONS");
  headers.set("access-control-allow-headers", "content-type");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function randomId(bytes = 9) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr)).replace(/[+/=]/g, "").slice(0, 12);
}

async function sha256Hex(input: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function getId(pathname: string) {
  const match = pathname.match(/^\/v1\/shares\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

function normalizeName(name: string) {
  const trimmed = name.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,63}$/.test(trimmed)) {
    throw new Error("Name must be 2-64 chars: letters, numbers, dots, underscores, and hyphens");
  }
  return trimmed;
}

async function handlePost(req: Request, env: Env) {
  const body = (await req.json().catch(() => undefined)) as { envelope?: StoredEnvelope; ttlDays?: number } | undefined;
  if (!body?.envelope) return error("Missing envelope");

  const name = normalizeName(String(body.envelope.name ?? "pi-config"));
  const bytes = new TextEncoder().encode(JSON.stringify({ ...body.envelope, name }));
  const maxBytes = Number(env.MAX_BYTES ?? 5 * 1024 * 1024);
  if (bytes.byteLength > maxBytes) return error(`Share too large; max ${maxBytes} bytes`, 413);

  const clientIp = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  if (clientIp) {
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const recent = await env.DB.prepare(`SELECT COUNT(*) AS count FROM shares WHERE client_ip = ? AND created_at > ?`)
      .bind(clientIp, since)
      .first<{ count: number }>();
    const limit = Number(env.UPLOADS_PER_HOUR ?? 30);
    if ((recent?.count ?? 0) >= limit) return error("Upload rate limit exceeded", 429);
  }

  const id = randomId();
  const deleteToken = randomId(18);
  const now = new Date();
  const expiresAt = "9999-12-31T23:59:59.999Z";
  const r2Key = `shares/${id}.json`;

  await env.SHARES.put(r2Key, bytes, {
    httpMetadata: { contentType: "application/json" },
    customMetadata: { id },
  });

  await env.DB.prepare(
    `INSERT INTO shares (id, name, r2_key, encrypted, size, created_at, expires_at, download_count, delete_token_hash, client_ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  )
    .bind(
      id,
      name,
      r2Key,
      body.envelope.encrypted ? 1 : 0,
      bytes.byteLength,
      now.toISOString(),
      expiresAt,
      await sha256Hex(deleteToken),
      clientIp,
    )
    .run();

  return json({
    id,
    name,
    expiresAt: null,
    deleteToken,
    importCommand: `/share-import ${id}`,
  });
}

async function handleGet(id: string, env: Env) {
  const row = await env.DB.prepare(`SELECT * FROM shares WHERE id = ?`).bind(id).first<{
    id: string;
    name: string;
    r2_key: string;
    encrypted: number;
    size: number;
    created_at: string;
    expires_at: string;
    download_count: number;
  }>();
  if (!row) return error("Share not found", 404);

  const obj = await env.SHARES.get(row.r2_key);
  if (!obj) return error("Share blob missing", 404);
  const envelope = await obj.json();
  await env.DB.prepare(`UPDATE shares SET download_count = download_count + 1 WHERE id = ?`).bind(id).run();

  return json({
    envelope,
    metadata: {
      id: row.id,
      name: row.name,
      encrypted: Boolean(row.encrypted),
      size: row.size,
      createdAt: row.created_at,
      expiresAt: null,
      downloadCount: row.download_count + 1,
    },
  });
}

async function handleDelete(req: Request, ref: string, env: Env) {
  const body = (await req.json().catch(() => undefined)) as { deleteToken?: string } | undefined;
  if (!body?.deleteToken) return error("Missing deleteToken");
  const row = await env.DB.prepare(`SELECT id, r2_key, delete_token_hash FROM shares WHERE id = ?`).bind(ref).first<{
    id: string;
    r2_key: string;
    delete_token_hash: string;
  }>();
  if (!row) return error("Share not found", 404);
  if ((await sha256Hex(body.deleteToken)) !== row.delete_token_hash) return error("Invalid delete token", 403);
  await env.SHARES.delete(row.r2_key);
  await env.DB.prepare(`DELETE FROM shares WHERE id = ?`).bind(row.id).run();
  return json({ ok: true });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
    const url = new URL(req.url);
    let res: Response;
    try {
      if (url.pathname === "/health") res = json({ ok: true });
      else if (url.pathname === "/v1/shares" && req.method === "POST") res = await handlePost(req, env);
      else {
        const id = getId(url.pathname);
        if (id && req.method === "GET") res = await handleGet(id, env);
        else if (id && req.method === "DELETE") res = await handleDelete(req, id, env);
        else res = error("Not found", 404);
      }
    } catch (err) {
      res = error(err instanceof Error ? err.message : String(err), 500);
    }
    return cors(res);
  },
};
