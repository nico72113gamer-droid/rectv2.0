import express from "express";
import cors from "cors";
import multer from "multer";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const app = express();
const port = process.env.PORT || 10000;
const bucket = process.env.SUPABASE_STORAGE_BUCKET || "rec-tv-videos";

let supabase = null;
function getSupabase(res) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    res.status(503).json({ error: "Database is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Render environment settings." });
    return null;
  }
  if (!supabase) {
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supabase;
}

app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map(s => s.trim()) : true
}));
app.use(express.json({ limit: "1mb" }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(process.env.MAX_UPLOAD_MB || 500) * 1024 * 1024 }
});

function adminOnly(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin") throw new Error("Invalid role");
    next();
  } catch {
    res.status(401).json({ error: "Admin login required" });
  }
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

async function db(query, res) {
  const { data, error } = await query;
  if (error) {
    console.error(error);
    res.status(500).json({ error: "Database request failed" });
    return null;
  }
  return data;
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "REC TV API" }));

app.post("/api/admin/login", (req, res) => {
  if (!safeEqual(req.body?.pin || "", process.env.ADMIN_PIN)) {
    return res.status(401).json({ error: "Incorrect admin PIN" });
  }
  if (!process.env.ADMIN_PIN || !process.env.JWT_SECRET) {
    return res.status(503).json({ error: "Admin authentication is not configured on the server." });
  }
  const token = jwt.sign({ role: "admin" }, process.env.JWT_SECRET, { expiresIn: "12h" });
  res.json({ token, expiresIn: 43200 });
});

app.get("/api/videos", async (_req, res) => {
  const client = getSupabase(res); if (!client) return;
  const rows = await db(client.from("videos").select("id,title,storage_path,duration,active,position,created_at").eq("active", true).order("position"), res);
  if (rows) res.json(rows);
});

app.get("/api/chat", async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const client = getSupabase(res); if (!client) return;
  const rows = await db(client.from("chat_messages").select("id,username,message,created_at").order("created_at", { ascending: false }).limit(limit), res);
  if (rows) res.json(rows.reverse());
});

app.post("/api/chat", async (req, res) => {
  const client = getSupabase(res); if (!client) return;
  const username = String(req.body?.username || "Viewer").trim().slice(0, 24);
  const message = String(req.body?.message || "").trim().slice(0, 500);
  if (!message) return res.status(400).json({ error: "Message is required" });
  const rows = await db(supabase.from("chat_messages").insert({ username, message }).select("id,username,message,created_at").single(), res);
  if (rows) res.status(201).json(rows);
});

app.get("/api/settings", async (_req, res) => {
  const client = getSupabase(res); if (!client) return;
  const rows = await db(client.from("channel_settings").select("key,value"), res);
  if (rows) res.json(Object.fromEntries(rows.map(row => [row.key, row.value])));
});

app.post("/api/videos", adminOnly, upload.single("video"), async (req, res) => {
  const client = getSupabase(res); if (!client) return;
  if (!req.file) return res.status(400).json({ error: "Choose a video file" });
  const id = crypto.randomUUID();
  const ext = (req.file.originalname.match(/\.[a-z0-9]{1,8}$/i)?.[0] || ".mp4").toLowerCase();
  const storagePath = `${id}${ext}`;
  const { error: storageError } = await client.storage.from(bucket).upload(storagePath, req.file.buffer, {
    contentType: req.file.mimetype || "video/mp4", upsert: false
  });
  if (storageError) {
    console.error(storageError);
    return res.status(500).json({ error: "Video upload failed" });
  }
  const { data: maxRows } = await client.from("videos").select("position").order("position", { ascending: false }).limit(1);
  const position = (maxRows?.[0]?.position ?? -1) + 1;
  const { data, error } = await supabase.from("videos").insert({
    id, title: String(req.body.title || req.file.originalname).slice(0, 120),
    storage_path: storagePath, duration: Math.max(0, Number(req.body.duration) || 0),
    active: true, position
  }).select().single();
  if (error) {
    await supabase.storage.from(bucket).remove([storagePath]);
    console.error(error);
    return res.status(500).json({ error: "Could not save video record" });
  }
  res.status(201).json(data);
});

app.patch("/api/videos/:id", adminOnly, async (req, res) => {
  const client = getSupabase(res); if (!client) return;
  const changes = {};
  if (typeof req.body.active === "boolean") changes.active = req.body.active;
  if (Number.isFinite(Number(req.body.position))) changes.position = Number(req.body.position);
  if (typeof req.body.title === "string") changes.title = req.body.title.slice(0, 120);
  const data = await db(supabase.from("videos").update(changes).eq("id", req.params.id).select().single(), res);
  if (data) res.json(data);
});

app.delete("/api/videos/:id", adminOnly, async (req, res) => {
  const client = getSupabase(res); if (!client) return;
  const rows = await db(client.from("videos").select("storage_path").eq("id", req.params.id).single(), res);
  if (!rows) return;
  const client = getSupabase(res); if (!client) return;
  const { error } = await client.from("videos").delete().eq("id", req.params.id);
  if (error) return res.status(500).json({ error: "Could not delete video" });
  await supabase.storage.from(bucket).remove([rows.storage_path]);
  res.status(204).end();
});

app.put("/api/settings/:key", adminOnly, async (req, res) => {
  const client = getSupabase(res); if (!client) return;
  const key = String(req.params.key).slice(0, 80);
  const value = req.body?.value;
  const data = await db(client.from("channel_settings").upsert({ key, value }, { onConflict: "key" }).select().single(), res);
  if (data) res.json(data);
});

app.listen(port, () => console.log(`REC TV API listening on ${port}`));
