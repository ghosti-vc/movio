
const BASE = "https://movievn.z3azky.com";
const SALT = "47Q8tBqO4YqrMHf4";
const IV = "2015030120123456";
const BADCI = "00b5f05c40b4f1d91dbc9b3fd8a059ef";
const SIGNKEY = "Zox882LYjEn4Rqpa";
const UA = "okhttp/3.12.0";

const rnd = (n) => Array.from({ length: n }, () =>
  "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");

async function device() {
  let d = await kino.storage.get("dev");
  try { d = d && typeof d === "string" ? JSON.parse(d) : d; } catch (e) { d = null; }
  if (!d) {
    d = { id: rnd(32), androidid: rnd(16), gaid: rnd(32), token: "" };
    await kino.storage.set("dev", JSON.stringify(d));
  }
  return d;
}

const LANGS = {
  es: { api: "es", corto: "Cortos", sin: "Sin título", ep: "Episodio", noLink: "MovieVN no entregó el enlace" },
  "es-ES": { api: "es_ES", fallback: "es", corto: "Cortos", sin: "Sin título", ep: "Episodio", noLink: "MovieVN no entregó el enlace" },
  en: { api: "en", corto: "Shorts", sin: "Untitled", ep: "Episode", noLink: "MovieVN did not return the link" },
  vi: { api: "vi", corto: "Phim ngắn", sin: "Không có tên", ep: "Tập", noLink: "MovieVN không trả về liên kết" }
};
async function L() {
  let k = "es";
  try { k = String(await kino.config.get("idioma") || "es"); } catch (e) {}
  const o = LANGS[k] ? LANGS[k] : LANGS.es;
  return { ...o, key: LANGS[k] ? k : "es" };
}

const form = (o) => Object.keys(o)
  .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(o[k])).join("&");

const AB = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function b64(s) {
  let o = "";
  for (let i = 0; i < s.length; i += 3) {
    const a = s.charCodeAt(i), b = s.charCodeAt(i + 1), c = s.charCodeAt(i + 2);
    o += AB[a >> 2] + AB[((a & 3) << 4) | ((b || 0) >> 4)];
    o += isNaN(b) ? "=" : AB[((b & 15) << 2) | ((c || 0) >> 6)];
    o += isNaN(c) ? "=" : AB[c & 63];
  }
  return o;
}
function d64(s) {
  const t = String(s).replace(/[^A-Za-z0-9+/]/g, "");
  let o = "", buf = 0, bits = 0;
  for (let i = 0; i < t.length; i++) {
    buf = (buf << 6) | AB.indexOf(t[i]);
    bits += 6;
    if (bits >= 8) { bits -= 8; o += String.fromCharCode((buf >> bits) & 255); }
  }
  return o;
}
function dec(b64s) {
  let s = String(b64s).trim();
  while (s.length % 4) s += "=";
  return kino.crypto.decrypt("aes-128-cbc", {
    data: s, key: kino.secret("clave"), iv: IV,
    ivEncoding: "utf8",
    inputEncoding: "base64", outputEncoding: "utf8"
  });
}

async function call(path, params, st, forceLang) {
  const d = st || await device();
  const lg = await L();
  const apiLang = forceLang || lg.api;
  const now = String(Date.now());
  const sign = kino.crypto.hash("md5", SALT + d.id + now,
    { outputEncoding: "hex" }).toUpperCase();
  const h = {
    "app_id": "movievn", "package_name": "com.movievn.cinevi",
    "version": "40000", "sys_platform": "2", "device_id": d.id,
    "cur_time": now, "sign": sign, "channel_code": "movievn_1006",
    "app_language": apiLang, "is_language": "1", "is_vvv": "1",
    "is_display": "1", "en_al": "1", ...(d.token ? { token: d.token } : {}),
    "mob_mfr": "samsung", "mobmodel": "SM-G991B", "sysrelease": "13",
    "androidid": d.androidid, "gaid": d.gaid,
    "Content-Type": "application/x-www-form-urlencoded"
  };
  if (!d.token) delete h.token;
  const r = await kino.fetch(BASE + path, { method: "POST", headers: h, body: form(params) });
  if (r.status === 429) throw kino.error("rate_limited", "demasiadas peticiones");
  if (!r.ok) {
    if (lg.fallback && !forceLang) return call(path, params, st, lg.fallback);
    throw kino.error("unavailable", "MovieVN respondió " + r.status);
  }
  const raw = await r.text();
  let j;
  try { j = JSON.parse(dec(raw)); }
  catch (e) {
    if (lg.fallback && !forceLang) return call(path, params, st, lg.fallback);
    throw kino.error("unavailable", String(raw).slice(0, 80));
  }
  if (j.code !== 10000) {
    if (lg.fallback && !forceLang) return call(path, params, st, lg.fallback);
    throw kino.error("unavailable", j.message || "error");
  }
  return j.result;
}

async function boot() {
  const d = await device();
  if (!d.token) {
    const r = await call("/api/public/init",
      { device_id: d.id, channel_code: "movievn_1006" }, d);
    d.token = r.user_info.token;
    await kino.storage.set("dev", JSON.stringify(d));
  }
  return d;
}

/* ---------- CDN: firma y playlist ---------- */

const PC = new Map();

function md5hex(s) {
  return kino.crypto.hash("md5", s, { outputEncoding: "hex" }).toLowerCase();
}
function pad10(n) {
  let h = n.toString(16);
  while (h.length < 10) h = "0" + h;
  return h;
}
function signPath(path) {
  const wst = pad10(Math.floor(Date.now() / 1000));
  return { wst: wst, sec: md5hex(BADCI + path + wst) };
}
function splitUrl(u) {
  const m = /^(https?):\/\/([^\/?#]+)([^?#]*)(\?[^#]*)?/.exec(String(u));
  if (!m) return null;
  return { host: m[2], path: m[3] || "/", query: m[4] || "" };
}
function makeHandle(host, path) { return b64(host + "\n" + path); }
function parseHandle(h) {
  const raw = d64(h);
  const i = raw.indexOf("\n");
  return { host: raw.slice(0, i), path: raw.slice(i + 1) };
}
function signUri(line, host, dir) {
  return line.replace(/URI="([^"]+)"/, (m, u) => {
    const p = u.replace(/^https?:\/\/[^\/]+/, "");
    const full = p.charAt(0) === "/" ? p : dir + p;
    const w = signPath(full);
    return 'URI="https://' + host + full + "?wsSecret=" + w.sec + "&wsTime=" + w.wst + '"';
  });
}
async function buildPlaylist(host, path) {
  const w = signPath(path);
  const r = await kino.fetch(
    "https://" + host + path + "?wsSecret=" + w.sec + "&wsTime=" + w.wst,
    { method: "GET", headers: { "User-Agent": UA } });
  if (!r.ok) throw kino.error("unavailable", "CDN " + r.status);
  const txt = await r.text();
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  const out = [];
  for (let ln of txt.split("\n")) {
    ln = ln.replace(/\r$/, "");
    if (!ln) { out.push(""); continue; }
    if (ln.charAt(0) === "#") { out.push(signUri(ln, host, dir)); continue; }
    const q = ln.indexOf("?");
    const seg = q < 0 ? ln : ln.slice(0, q);
    const qs = q < 0 ? "" : ln.slice(q + 1);
    const p2 = /^https?:\/\//.test(seg)
      ? seg.replace(/^https?:\/\/[^\/]+/, "") : dir + seg;
    const w2 = signPath(p2);
    out.push("https://" + host + p2 + "?" + (qs ? qs + "&" : "") +
      "wsSecret=" + w2.sec + "&wsTime=" + w2.wst);
  }
  return out.join("\n");
}

export async function read(a, b, c) {
  let h, off, len;
  if (typeof a === "string") { h = a; off = b; len = c; }
  else {
    h = a && a.handle;
    off = a && (a.offset !== undefined ? a.offset : a.start);
    len = a && (a.length !== undefined ? a.length : a.count);
  }
  off = Number(off) || 0;
  len = Number(len) || 0;
  const ph = parseHandle(h);
  let body = PC.get(h);
  if (body === undefined) {
    body = await buildPlaylist(ph.host, ph.path);
    PC.set(h, body);
    if (PC.size > 8) PC.delete(PC.keys().next().value);
  }
  const n = Math.min(len, body.length - off);
  if (n <= 0) return { bytes: "" };
  return { bytes: b64(body.slice(off, off + n)) };
}

/* ---------- catálogo ---------- */

let CUR = LANGS.es;
function item(v, short) {
  const id = String(v.vod_id || v.id);
  const serie = Number(v.type_pid) === 2 || Number(v.vod_total) > 1;
  return {
    id: short ? "s" + id : id,
    ref: (short ? "s:" : "v:") + id,
    title: String(v.vod_name || CUR.sin).trim(),
    kind: serie && !short ? "series" : "movie",
    overview: String(v.vod_blurb || "").trim() || undefined,
    year: v.vod_year ? String(v.vod_year) : undefined,
    poster: v.vod_pic || undefined,
    genres: String(v.vod_tag || "").split(/[,，]/)
      .map((s) => s.trim()).filter(Boolean).slice(0, 3),
    rating: Number(v.vod_douban_score) > 0 ? Number(v.vod_douban_score) : undefined
  };
}

/* ---------- títulos en español (TMDB) ---------- */
const TMDBC = new Map();
const TLANG = { es: "es-MX", "es-ES": "es-ES", en: "en-US" };
async function conTope(p, ms) {
  return Promise.race([p, kino.sleep(ms).then(() => null)]);
}
async function latino1(it, tl) {
  if (!it || !it.title || it.id.charAt(0) === "s") return;
  const key = tl + "|" + it.title + "|" + (it.year || "");
  let r = TMDBC.get(key);
  if (r === undefined) {
    r = null;
    try {
      const j = await conTope(kino.tmdb("/search/multi",
        { query: it.title, language: tl, page: 1, include_adult: "false" }), 4000);
      const lista = ((j && j.results) || []).filter((x) => x &&
        (x.media_type === "movie" || x.media_type === "tv"));
      for (const x of lista.slice(0, 5)) {
        const y = String(x.release_date || x.first_air_date || "").slice(0, 4);
        if (it.year && y && Math.abs(Number(y) - Number(it.year)) > 1) continue;
        if (it.kind === "series" && x.media_type !== "tv") continue;
        r = x; break;
      }
    } catch (e) {}
    TMDBC.set(key, r);
    if (TMDBC.size > 600) TMDBC.delete(TMDBC.keys().next().value);
  }
  if (!r) return;
  const t = r.title || r.name;
  if (t) it.title = t;
  if (r.overview) it.overview = r.overview;
  if (r.poster_path) it.poster = "https://image.tmdb.org/t/p/w342" + r.poster_path;
}
async function latinizar(items) {
  const lg = await L();
  const tl = TLANG[lg.key];
  if (!tl || typeof kino.tmdb !== "function") return items;
  const cola = items.slice();
  const obreros = Array.from({ length: 8 }, async () => {
    while (cola.length) await latino1(cola.shift(), tl);
  });
  await Promise.all(obreros);
  return items;
}

function walk(node, out) {
  if (Array.isArray(node)) return node.forEach((x) => walk(x, out));
  if (node && typeof node === "object") {
    if (node.vod_id && node.vod_name) out.push(item(node, false));
    else if (node.vod_id && node.vod_url) out.push(item(node, true));
    for (const k of Object.keys(node)) walk(node[k], out);
  }
}

function collect(mods, out) {
  const seen = {};
  const push = (x) => { if (x && x.ref && !seen[x.ref]) { seen[x.ref] = 1; out.push(x); } };
  const list = Array.isArray(mods) ? mods : [];
  for (const m of list) {
    const bl = (m && m.block_list) || [];
    for (const b of bl) {
      const v = b && b.vod_info;
      if (v && v.vod_name) push(item({ ...v, vod_id: b.data_id || v.vod_id }, false));
    }
  }
  walk(mods, out);
  return out;
}

function findUrl(o) {
  if (!o || typeof o !== "object") return "";
  if (typeof o.vod_url === "string" && o.vod_url) return o.vod_url;
  for (const k of Object.keys(o)) {
    const v = findUrl(o[k]);
    if (v) return v;
  }
  return "";
}

export async function home() {
  CUR = await L();
  await boot();
  const chans = await call("/api/channel/get_list", {});
  const rows = [];
  for (const c of chans.slice(0, 5)) {
    const mods = await call("/api/channel/get_info", { channel_id: String(c.id) });
    const items = [];
    collect(mods, items);
    if (!items.length) continue;
    const g = Number(c.vod_type_id);
    rows.push({
      id: "ch" + c.id, title: String(c.channel_name), ref: "c:" + c.id,
      items: items.slice(0, 24),
      genre: g === 2 ? "series" : g === 4 ? "anime" : g === 1 ? "peliculas" : "otros"
    });
  }
  const todos = [];
  rows.forEach((r) => { r.items = r.items.slice(0, 18); r.items.forEach((x) => todos.push(x)); });
  await latinizar(todos);
  const cortos = await call("/api/vod_short/list", {});
  const cs = cortos.map((x) => item(x, true)).filter((x) => x.title);
  if (cs.length) rows.push({ id: "cortos", title: CUR.corto, ref: "shorts", items: cs.slice(0, 24), genre: "otros" });
  return rows;
}

export async function browse(ref, cursor) {
  CUR = await L();
  await boot();
  if (ref === "shorts") {
    const l = await call("/api/vod_short/list", {});
    return { items: l.map((x) => item(x, true)) };
  }
  if (ref.startsWith("c:")) {
    const mods = await call("/api/channel/get_info", { channel_id: ref.slice(2) });
    const out = [];
    collect(mods, out);
    await latinizar(out);
    return { items: out };
  }
  return { items: [] };
}

export async function search(q) {
  CUR = await L();
  await boot();
  const l = await call("/api/search/result", { kw: q.q, pn: "1" });
  const res = (l || []).map((x) => item(x, false)).filter((x) => x.title);
  await latinizar(res);
  return res;
}

async function infoFor(vod, audio) {
  const st = await boot();
  const ts = String(Date.now());
  const sg = md5hex(SIGNKEY + st.id + vod + ts).toUpperCase();
  return await call("/api/vod/info_new",
    { vod_id: vod, audio_type: audio || "1", sign: sg, cur_time: ts }, st);
}

export async function episodes(ref) {
  CUR = await L();
  const vod = ref.slice(2);
  const r2 = await infoFor(vod);
  const col = (r2 && r2.vod_collection) || [];
  const eps = col.map((x) => {
    const n = Number(x.collection) || 0;
    return {
      season: 1, number: n, ref: "e:" + vod + ":" + n,
      title: (!x.title || /^(t[aậ]p|episod\w*|ep\.?|\u7b2c)\s*\d+/i.test(String(x.title).trim()) || !/^[\u0000-\u024F\s]+$/.test(String(x.title)))
        ? CUR.ep + " " + n : String(x.title).trim(),
      runtimeMinutes: x.vod_duration ? Math.round(Number(x.vod_duration) / 60) : undefined
    };
  }).filter((x) => x.number > 0).slice(0, 5000);
  return { episodes: eps, seasons: [1] };
}

function pickOf(r2, idx) {
  const col = (r2 && r2.vod_collection) || [];
  if (idx) {
    const hit = col.find((x) => Number(x.collection) === idx);
    if (hit) return hit;
  }
  return col.find((x) => x && x.is_selected === 1) || col[0] || {};
}


/* diagnóstico de audio: qué versiones de idioma ofrece el servidor */
function resumen(o, depth) {
  if (!o || typeof o !== "object" || depth > 3) return "";
  const out = [];
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (/audio|lang|dub|track|sound|voice/i.test(k))
      out.push(k + "=" + JSON.stringify(v).slice(0, 160));
    else if (v && typeof v === "object") {
      const r = resumen(v, depth + 1);
      if (r) out.push(k + "{" + r + "}");
    }
  }
  return out.join(" ");
}
async function logAudio(vod, r2, idx) {
  try {
    kino.log("audio base: " + (resumen(r2, 0) || "(sin campos de audio)"));
    kino.log("info claves: " + Object.keys(r2 || {}).join(","));
    for (const t of ["2", "3"]) {
      try {
        const x = await infoFor(vod, t);
        const p = pickOf(x, idx);
        const u = p.vod_url || findUrl(x);
        kino.log("audio_type=" + t + " url=" + (u ? String(u).slice(0, 60) : "(vacío)") + " " + (resumen(x, 0) || ""));
      } catch (e) { kino.log("audio_type=" + t + " error " + String((e && (e.message || e.code)) || e)); }
    }
  } catch (e) {}
}

export async function resolve(ref) {
  CUR = await L();
  if (ref.startsWith("s:")) {
    const id = ref.slice(2);
    const l = await call("/api/vod_short/list", {});
    const h = (l || []).find((x) => String(x.vod_id) === id);
    if (!h || !h.vod_url) throw kino.error("not_found", "el corto ya no está");
    const su = splitUrl(h.vod_url);
    if (!su) return { url: h.vod_url, mime: "video/mp4" };
    const w = signPath(su.path);
    return {
      url: "https://" + su.host + su.path + (su.query ? su.query + "&" : "?") +
        "wsSecret=" + w.sec + "&wsTime=" + w.wst,
      mime: "video/mp4"
    };
  }
  let vod = "", idx = 0;
  if (ref.startsWith("e:")) {
    const parts = ref.slice(2).split(":");
    vod = parts[0];
    idx = Number(parts[1]) || 0;
  } else {
    vod = ref.slice(2);
  }
  const r2 = await infoFor(vod);
  await logAudio(vod, r2, idx);
  const pick = pickOf(r2, idx);
  const u = pick.vod_url || findUrl(r2);
  if (!u) throw kino.error("unavailable", CUR.noLink);
  let raw = u;
  if (!/^https?:\/\//.test(raw)) { try { raw = dec(raw); } catch (e) {} }
  const su = splitUrl(raw);
  if (!su) throw kino.error("unavailable", "enlace ilegible");
  if (su.path.indexOf(".m3u8") < 0) {
    const w = signPath(su.path);
    return {
      url: "https://" + su.host + su.path + (su.query ? su.query + "&" : "?") +
        "wsSecret=" + w.sec + "&wsTime=" + w.wst,
      mime: "video/mp4"
    };
  }
  const hnd = makeHandle(su.host, su.path);
  const body = await buildPlaylist(su.host, su.path);
  PC.set(hnd, body);
  if (PC.size > 8) PC.delete(PC.keys().next().value);
  return {
    source: "plugin", handle: hnd, size: body.length,
    mime: "application/vnd.apple.mpegurl"
  };
}