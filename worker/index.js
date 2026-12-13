const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const encoder = new TextEncoder();

function base64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function decode64url(s) {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function signToken(secret, payload) {
  const head = base64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  const input = head + "." + body;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return input + "." + base64url(new Uint8Array(sig));
}
async function verifyToken(secret, token) {
  try {
    const [h, p, s] = token.split(".");
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, decode64url(s), encoder.encode(h + "." + p));
    const payload = JSON.parse(new TextDecoder().decode(decode64url(p)));
    return valid && payload.role === "admin" && payload.exp > Math.floor(Date.now() / 1000);
  } catch { return false; }
}
function config(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Database is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY as Worker secrets.");
  return { url: env.SUPABASE_URL.replace(/\/$/, ""), key: env.SUPABASE_SERVICE_ROLE_KEY, bucket: env.SUPABASE_STORAGE_BUCKET || "rec-tv-videos" };
}
async function sb(env, path, options = {}) {
  const c = config(env);
  const response = await fetch(c.url + path, {
    ...options,
    headers: {
      apikey: c.key,
      Authorization: "Bearer " + c.key,
      ...(options.body instanceof ArrayBuffer || options.body instanceof Blob ? {} : { "content-type": "application/json" }),
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text.slice(0, 500) || "Supabase request failed");
  return text ? JSON.parse(text) : null;
}
async function admin(request, env) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return !!(env.JWT_SECRET && await verifyToken(env.JWT_SECRET, token));
}
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/health" && request.method === "GET") return json({ ok: true, service: "REC TV Cloudflare" });

  if (path === "/api/admin/login" && request.method === "POST") {
    if (!env.ADMIN_PIN || !env.JWT_SECRET) return json({ error: "Set ADMIN_PIN and JWT_SECRET in Worker secrets." }, 503);
    const body = await request.json();
    if (String(body.pin || "") !== env.ADMIN_PIN) return json({ error: "Incorrect admin PIN" }, 401);
    const token = await signToken(env.JWT_SECRET, { role: "admin", exp: Math.floor(Date.now() / 1000) + 43200 });
    return json({ token, expiresIn: 43200 });
  }

  if (path.startsWith("/api/") && !["GET"].includes(request.method) && !(path === "/api/chat" && request.method === "POST") && !(path === "/api/admin/login" && request.method === "POST")) {
    if (!await admin(request, env)) return json({ error: "Admin login required" }, 401);
  }

  try {
    if (path === "/api/videos" && request.method === "GET") {
      const rows = await sb(env, "/rest/v1/videos?select=id,title,storage_path,duration,active,position,created_at&active=eq.true&order=position.asc");
      const c = config(env);
      const videos = await Promise.all(rows.map(async row => {
        const signed = await sb(env, "/storage/v1/object/sign/" + c.bucket + "/" + encodeURIComponent(row.storage_path), {
          method: "POST", body: JSON.stringify({ expiresIn: 3600 })
        });
        return { ...row, url: c.url + "/storage/v1" + signed.signedURL };
      }));
      return json(videos);
    }
    if (path === "/api/chat" && request.method === "GET") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 100);
      const rows = await sb(env, "/rest/v1/chat_messages?select=id,username,message,created_at&order=created_at.desc&limit=" + limit);
      return json(rows.reverse());
    }
    if (path === "/api/chat" && request.method === "POST") {
      const body = await request.json();
      const username = String(body.username || "Viewer").trim().slice(0, 24);
      const message = String(body.message || "").trim().slice(0, 500);
      if (!message) return json({ error: "Message is required" }, 400);
      const rows = await sb(env, "/rest/v1/chat_messages?select=id,username,message,created_at", {
        method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ username, message })
      });
      return json(rows[0], 201);
    }
    if (path === "/api/settings" && request.method === "GET") {
      const rows = await sb(env, "/rest/v1/channel_settings?select=key,value");
      return json(Object.fromEntries(rows.map(row => [row.key, row.value])));
    }
    if (path === "/api/settings" && request.method === "PUT") {
      const body = await request.json();
      const rows = await sb(env, "/rest/v1/channel_settings?on_conflict=key", {
        method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify(Object.entries(body).map(([key, value]) => ({ key, value })))
      });
      return json(rows);
    }
    if (path === "/api/videos" && request.method === "POST") {
      const form = await request.formData();
      const file = form.get("video");
      if (!(file instanceof File)) return json({ error: "Choose a video file" }, 400);
      if (file.size > 500 * 1024 * 1024) return json({ error: "Video exceeds the 500 MB upload limit" }, 413);
      const c = config(env);
      const id = crypto.randomUUID();
      const ext = (file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] || ".mp4").toLowerCase();
      const storagePath = id + ext;
      const uploaded = await fetch(c.url + "/storage/v1/object/" + c.bucket + "/" + storagePath, {
        method: "POST", headers: { apikey: c.key, Authorization: "Bearer " + c.key, "Content-Type": file.type || "video/mp4", "x-upsert": "false" }, body: file
      });
      if (!uploaded.ok) throw new Error("Video storage upload failed: " + (await uploaded.text()).slice(0, 300));
      const previous = await sb(env, "/rest/v1/videos?select=position&order=position.desc&limit=1");
      const position = (previous[0]?.position ?? -1) + 1;
      const rows = await sb(env, "/rest/v1/videos?select=*", {
        method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ id, title: String(form.get("title") || file.name).slice(0, 120), storage_path: storagePath, duration: Math.max(0, Number(form.get("duration")) || 0), active: true, position })
      });
      return json(rows[0], 201);
    }
    const videoMatch = path.match(/^\/api\/videos\/([0-9a-f-]+)$/i);
    if (videoMatch && request.method === "PATCH") {
      const body = await request.json();
      const changes = {};
      if (typeof body.active === "boolean") changes.active = body.active;
      if (Number.isFinite(Number(body.position))) changes.position = Number(body.position);
      if (typeof body.title === "string") changes.title = body.title.slice(0, 120);
      const rows = await sb(env, "/rest/v1/videos?id=eq." + videoMatch[1] + "&select=*", {
        method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(changes)
      });
      return json(rows[0] || null);
    }
    if (videoMatch && request.method === "DELETE") {
      const c = config(env);
      const rows = await sb(env, "/rest/v1/videos?select=storage_path&id=eq." + videoMatch[1]);
      if (!rows.length) return json({ error: "Video not found" }, 404);
      await sb(env, "/rest/v1/videos?id=eq." + videoMatch[1], { method: "DELETE" });
      await fetch(c.url + "/storage/v1/object/" + c.bucket, {
        method: "DELETE", headers: { apikey: c.key, Authorization: "Bearer " + c.key, "content-type": "application/json" },
        body: JSON.stringify({ prefixes: [rows[0].storage_path] })
      });
      return new Response(null, { status: 204 });
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    console.error("REC TV API error:", error);
    return json({ error: error.message || "Server error" }, 500);
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  }
};
