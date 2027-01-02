// Coach: piccolo servizio su Cloudflare (piano gratuito) che riceve i dati di Apple Salute
// dai Comandi Rapidi e li dà all'app, su qualsiasi dispositivo.
// Impostazioni nel pannello Cloudflare:
//   CHIAVE  → una parola segreta lunga (segreto). La stessa va nei Comandi Rapidi e nell'app.
//   DATI    → collegamento a un archivio KV (Workers KV) chiamato "coach-dati".
//   PAROLA  → facoltativo: parola per entrare nell'app. Se manca vale la CHIAVE.
//   ASSETS  → i file dell'app (cartella sito), visibili solo dopo l'accesso.
const NUM = ["peso", "passi", "sonno", "fc", "hrv", "kcal", "fcMax", "fcMedia", "minAllenamento", "grassoCorporeo", "massaMuscolare", "massaOssea", "acquaCorporea", "grassoViscerale", "vita", "fianchi", "coscia", "altezza"];
// Health Auto Export → nome del dato in Salute : [nome nell'app, come si unisce nella giornata]
const MAPPA = {
  step_count: ["passi", "somma"], resting_heart_rate: ["fc", "media"], heart_rate_variability: ["hrv", "media"],
  weight_body_mass: ["peso", "ultimo"], body_fat_percentage: ["grassoCorporeo", "ultimo"], body_mass_index: ["bmi", "ultimo"], lean_body_mass: ["massaMagra", "ultimo"], height: ["altezza", "ultimo"],
  active_energy: ["kcal", "somma"], basal_energy_burned: ["kcalBase", "somma"], apple_exercise_time: ["minAllenamento", "somma"],
  walking_running_distance: ["km", "somma"], flights_climbed: ["piani", "somma"], apple_stand_hour: ["oreInPiedi", "somma"],
  blood_oxygen_saturation: ["spo2", "media"], respiratory_rate: ["respiro", "media"], vo2_max: ["vo2max", "ultimo"],
  walking_heart_rate_average: ["fcCamminata", "media"], body_temperature: ["temperatura", "ultimo"],
  dietary_energy: ["kcalCibo", "somma"], protein: ["proteine", "somma"], carbohydrates: ["carbo", "somma"],
  total_fat: ["grassi", "somma"], fiber: ["fibre", "somma"], dietary_sugar: ["zuccheri", "somma"],
  sodium: ["sodio", "somma"], dietary_water: ["acqua", "somma"], dietary_caffeine: ["caffeina", "somma"]
};
const num = v => { const x = parseFloat(String(v ?? "").replace(",", ".")); return isFinite(x) ? x : null; };
const r1 = v => Math.round(v * 10) / 10;
// porta le unità a quelle dell'app (kcal, kg, km, ml, %)
const unita = (nome, v, u) => {
  u = String(u || "").toLowerCase();
  if (u === "kj") return v / 4.184;
  if (u === "lb" || u === "lbs") return v * 0.4536;
  if (u === "mi") return v * 1.609;
  if (nome === "height") return u === "m" ? v * 100 : u === "in" ? v * 2.54 : u === "ft" ? v * 30.48 : v;
  if (nome === "dietary_water") return u === "l" ? v * 1000 : u.includes("oz") ? v * 29.57 : v;
  if ((nome === "blood_oxygen_saturation" || nome === "body_fat_percentage") && v <= 1) return v * 100;
  return v;
};
const giorno = d => String(d || "").slice(0, 10);
const oggiRoma = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

/* ---- accesso privato all'app: parola + biscotto firmato valido un anno ---- */
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const firma = async (env, testo) => { const k = await crypto.subtle.importKey("raw", enc.encode("coach|" + (env.PAROLA || env.CHIAVE)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return b64(await crypto.subtle.sign("HMAC", k, enc.encode(testo))) };
const uguali = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0 };
const biscotto = req => { const m = (req.headers.get("Cookie") || "").match(/(?:^|;\s*)coach_s=([^;]+)/); return m ? m[1] : "" };
/* biscotto: "scadenza.firma" (Elisa, formato vecchio) oppure "scadenza.utente.firma" */
const valido = async (req, env) => { const p = biscotto(req).split("."); if (p.length === 2) { const [scad, f] = p; if (!scad || !f || +scad < Date.now()) return null; return uguali(f, await firma(env, scad)) ? "" : null }
  if (p.length === 3) { const [scad, id, f] = p; if (!scad || !f || +scad < Date.now()) return null; return uguali(f, await firma(env, scad + "|" + id)) ? id : null } return null };
/* ---- famiglia: altri utenti, ognuno con la sua parola (che è anche la sua chiave per i dati) ---- */
const leggiUtenti = async env => { try { return JSON.parse((await env.DATI.get("utenti")) || "[]") } catch (e) { return [] } };
const nuovaParola = () => { const p = ["sole","mare","vento","bosco","luna","fiume","stella","monte","prato","nuvola"], a = new Uint32Array(3); crypto.getRandomValues(a); return p[a[0] % p.length] + "-" + p[a[1] % p.length] + "-" + (1000 + a[2] % 9000) };
const giornoRoma = t => { const d = new Date(t); return isNaN(d) ? giorno(t) : d.toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }) };
const paginaEntra = errore => new Response(`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Il mio coach</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#7a5ca8;color:#fff;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center}form{background:#fff;color:#14201f;border-radius:24px;padding:28px 22px;width:86%;max-width:340px;box-shadow:0 20px 50px rgba(0,0,0,.25)}h1{margin:0 0 6px;font-size:26px}p{margin:0 0 16px;color:#5b6866}input{width:100%;box-sizing:border-box;font-size:18px;padding:14px;border:2px solid #dbe6e4;border-radius:14px;margin-bottom:12px}button{width:100%;font-size:18px;font-weight:700;padding:14px;border:0;border-radius:14px;background:#3f7bbf;color:#fff}.e{color:#c0392b;font-weight:700}</style></head>
<body><form method="post" action="/entra" id="f"><h1>Il mio coach</h1><p>App privata di famiglia.</p>${errore ? '<p class="e">Parola non giusta, riprova.</p>' : ""}<input type="password" name="p" id="p" placeholder="Parola d'accesso" autocomplete="current-password" required><button>Entra</button></form>
<script>document.getElementById("f").onsubmit=function(){try{var s=JSON.parse(localStorage.getItem("coach.servizio")||"{}");s.url=location.origin;s.chiave=document.getElementById("p").value;localStorage.setItem("coach.servizio",JSON.stringify(s))}catch(e){}}</script></body></html>`, { status: errore ? 401 : 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
const API = ["/salute", "/stato", "/tutto", "/importa", "/turni", "/adatta", "/io", "/utenti", "/hc", "/chat"];
/* le altre app private di Elisa che possono parlare con il Coach */
const AMICHE = ["https://bullet-journal.e-piersantelli.workers.dev", "https://ellyrm83.github.io"];
/* ---- importa un esercizio da un link o da fotogrammi, con l'intelligenza artificiale di Cloudflare (piano gratuito) ---- */
const ZONE = ["Gambe","Glutei","Petto","Dorso","Spalle","Braccia","Addome e fianchi","Collo","Circolazione","Stretching"];
const meta = (html, k) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i")); return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'") : "" };
/* Instagram non mostra i reel ai programmi: si legge la pagina "incorpora" del post, che è pubblica */
const pulisciHtml = t => String(t || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/[ \t]+/g, " ").trim();
async function leggiInstagram(link) {
  const out = { titolo: "", testo: "", immagine: "", pulito: "" };
  const m = link.match(/instagram\.com\/(?:[^\/?#]+\/)?(reels?|p|tv)\/([A-Za-z0-9_-]+)/); if (!m) return out;
  const tipo = m[1] === "reels" ? "reel" : m[1], id = m[2]; out.pulito = "https://www.instagram.com/" + tipo + "/" + id + "/";
  const UA = [{ "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "Accept-Language": "it-IT,it;q=0.9" },
              { "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Accept-Language": "it-IT,it;q=0.9" }];
  for (const h of UA) {
    try { const html = await (await fetch("https://www.instagram.com/" + tipo + "/" + id + "/embed/captioned/", { headers: h })).text();
      const cap = html.match(/<div class="Caption">([\s\S]*?)<div class="CaptionComments/) || html.match(/<div class="Caption">([\s\S]*?)<\/div>/);
      if (cap) out.testo = pulisciHtml(cap[1]).slice(0, 1500);
      if (!out.testo) { const j = html.match(/"text\\?"\s*:\s*\\?"((?:[^"\\]|\\.){10,1500}?)\\?"/); if (j) try { out.testo = JSON.parse('"' + j[1].replace(/\\\\/g, "\\") + '"') } catch (e) {} }
      const im = html.match(/class="EmbeddedMediaImage"[^>]*src="([^"]+)"/) || html.match(/<img[^>]+src="([^"]+)"[^>]*class="EmbeddedMediaImage"/) || html.match(/\\?"display_url\\?"\s*:\s*\\?"([^"\\]+(?:\\\/[^"\\]*)*)/);
      if (im) out.immagine = im[1].replace(/\\\//g, "/").replace(/&amp;/g, "&");
      if (out.testo || out.immagine) break } catch (e) {}
  }
  if (!out.testo && !out.immagine) { try { const html = await (await fetch(out.pulito, { headers: UA[1] })).text();
    out.titolo = meta(html, "og:title"); out.testo = [meta(html, "og:title"), meta(html, "og:description")].filter(Boolean).join("\n"); out.immagine = meta(html, "og:image") } catch (e) {} }
  out.titolo = out.titolo || (out.testo || "").split("\n")[0].slice(0, 80);
  return out;
}
async function leggiLink(link) {
  const out = { titolo: "", testo: "", immagine: "" };
  try {
    if (/tiktok\.com/.test(link)) { const j = await (await fetch("https://www.tiktok.com/oembed?url=" + encodeURIComponent(link))).json(); out.titolo = j.title || ""; out.testo = (j.title || "") + " " + (j.author_name || ""); out.immagine = j.thumbnail_url || "" }
    else if (/youtu\.?be/.test(link)) { const j = await (await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(link))).json(); out.titolo = j.title || ""; out.testo = j.title || ""; out.immagine = j.thumbnail_url || "" }
    if (/instagram\.com/.test(link)) { const ig = await leggiInstagram(link); if (ig.testo || ig.immagine) return ig; link = ig.pulito || link }
    if (!out.testo) { const h = await (await fetch(link, { headers: { "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Accept-Language": "it-IT,it;q=0.9" } })).text();
      out.titolo = out.titolo || meta(h, "og:title"); out.testo = [meta(h, "og:title"), meta(h, "og:description"), meta(h, "description")].filter(Boolean).join("\n"); out.immagine = out.immagine || meta(h, "og:image") }
  } catch (e) {}
  return out;
}
const b64buf = buf => { let s = "", a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s) };
const testoRisposta = r => typeof r === "string" ? r : r && (r.response ?? r.result?.response ?? r.choices?.[0]?.message?.content) || "";
const primoJSON = t => { if (typeof t === "object" && t) return t; const m = String(t).match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null } catch (e) { return null } };
async function chiediAI(env, prompt, dataUrl, maxTok = 900) {
  const sys = "Sei una istruttrice di fitness italiana. Rispondi solo con un oggetto JSON valido, senza altro testo.";
  const errori = [];
  if (dataUrl) {
    try { const r = await env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct", { messages: [{ role: "system", content: sys }, { role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUrl } }] }], max_tokens: maxTok }); const j = primoJSON(testoRisposta(r)); if (j) return j } catch (e) { errori.push("scout: " + e.message) }
    try { const bytes = [...Uint8Array.from(atob(dataUrl.split(",")[1]), c => c.charCodeAt(0))];
      if (!(await env.DATI.get("ai:licenza"))) { try { await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { prompt: "agree" }) } catch (e) {} await env.DATI.put("ai:licenza", "1") }
      const r = await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { messages: [{ role: "system", content: sys }, { role: "user", content: prompt }], image: bytes, max_tokens: maxTok }); const j = primoJSON(testoRisposta(r)); if (j) return j } catch (e) { errori.push("vision: " + e.message) }
  }
  try { const r = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "system", content: sys }, { role: "user", content: prompt }], max_tokens: maxTok }); const j = primoJSON(testoRisposta(r)); if (j) return j } catch (e) { errori.push("testo: " + e.message) }
  throw new Error(errori.join(" | ") || "nessuna risposta");
}

/* il pulsante "Testa Webhook" di HC Webhook manda dati finti: quelli già salvati si tolgono, riconoscendoli dai valori esatti */
const FINTI = { sonno: 7.5, hrv: 45.1, fc: 58, peso: 75.5, grassoCorporeo: 18.5, massaMagra: 61.5, altezza: 178, metabolismo: 1755.2, spo2: 97.8, respiro: 15, temperatura: 36.6, vo2max: 48, massaOssea: 3.2, fcMedia: 90.8, fcMin: 58, fcMax: 155 };
const FINTI_SOMME = { passi: [1240, 3180, 2450, 1562, 8432], kcal: [95, 217, 312], km: [2.1, 3.32, 5.42], acqua: [350, 500, 400], kcalCibo: [350, 620], proteine: [25, 40], carbo: [45, 55], grassi: [10, 22] };
const eTest = d => { const v = Object.values((d._hc || {}).passi || {}); return FINTI_SOMME.passi.every(x => v.includes(x)) };
const togliFinti = (d, primo) => { const t = {}; const via = (k, v) => { if (d[k] === v || (k === "metabolismo" && Math.abs(d[k] - v) < 0.2)) { t[k] = v; delete d[k] } };
  if (!primo) { via("fc", 57); via("peso", 75.4) }
  else { Object.entries(FINTI).forEach(([k, v]) => via(k, v)); if (d.pas === 120 && d.pad === 80) { via("pas", 120); via("pad", 80) }
    for (const [k, l] of Object.entries(FINTI_SOMME)) { const m = (d._hc || {})[k]; if (!m) continue; const prima = d[k];
      for (const x of l) { const id = Object.keys(m).find(i => i.includes("|") && Math.abs(m[i] - x) < 1e-6); if (id) delete m[id] }
      const r = Object.values(m); t[k] = prima; if (r.length) { const s = r.reduce((a, c) => a + c, 0); d[k] = k === "passi" ? Math.round(s) : r1(s) } else { delete d[k]; delete d._hc[k] } }
    if (d.allenamenti) { d.allenamenti = d.allenamenti.filter(a => !((a.nome === "running" && a.min === 60) || (a.nome === "walking" && a.min === 40))); t.allenamenti = true; if (!d.allenamenti.length) delete d.allenamenti } }
  d._tolti = t; return d };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const da = req.headers.get("Origin") || "";
    const cors = { "Access-Control-Allow-Origin": AMICHE.includes(da) ? da : url.origin, "Vary": "Origin", "Access-Control-Allow-Headers": "Content-Type, X-Chiave", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    /* l'app: si vede solo dopo aver inserito la parola */
    if (!API.includes(url.pathname)) {
      if (!env.CHIAVE) return new Response("Servizio non configurato", { status: 503 });
      const invito = url.pathname === "/entra" && req.method === "GET" && url.searchParams.get("p");
      if ((url.pathname === "/entra" && req.method === "POST") || invito) {
        const p = invito ? String(url.searchParams.get("p")) : String((await req.formData()).get("p") || "");
        let id = null; if (uguali(p, env.PAROLA || env.CHIAVE)) id = ""; else { const u = (await leggiUtenti(env)).find(x => uguali(p, x.parola)); if (u) id = u.id }
        if (id === null) { await new Promise(r => setTimeout(r, 800)); return paginaEntra(true) }
        const scad = String(Date.now() + 365 * 864e5), val = id ? `${scad}.${id}.${await firma(env, scad + "|" + id)}` : `${scad}.${await firma(env, scad)}`;
        const ck = `coach_s=${val}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`;
        /* link d'invito: salva anche la chiave nel telefono, così i dati si sincronizzano subito */
        if (invito) return new Response(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><script>try{localStorage.setItem("coach.servizio",JSON.stringify({url:location.origin,chiave:${JSON.stringify(p)}}))}catch(e){}location.replace("/")</script>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": ck, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
        return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": ck } });
      }
      /* file per installare l'app sul telefono: non contengono dati personali, devono aprirsi anche senza biscotto */
      if (["/manifest.webmanifest", "/icon-180.png", "/icon-192.png", "/icon-512.png", "/logo.svg"].includes(url.pathname)) return env.ASSETS.fetch(req);
      if (url.pathname === "/esci") return new Response(null, { status: 303, headers: { Location: "/entra", "Set-Cookie": "coach_s=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax" } });
      if ((await valido(req, env)) === null) return url.pathname === "/entra" || req.headers.get("Accept")?.includes("text/html") ? paginaEntra(false) : new Response("accesso negato", { status: 401 });
      if (url.pathname === "/entra") return Response.redirect(url.origin + "/", 303);
      const r = await env.ASSETS.fetch(req); const h = new Headers(r.headers); h.set("X-Robots-Tag", "noindex"); h.set("Cache-Control", "private, no-cache");
      return new Response(r.body, { status: r.status, headers: h });
    }
    const chiave = req.headers.get("X-Chiave") || url.searchParams.get("chiave") || "";
    if (!env.CHIAVE) return new Response("accesso negato", { status: 401, headers: cors });
    const utenti = await leggiUtenti(env);
    let io = null;
    if (chiave) { if (uguali(chiave, env.CHIAVE) || (env.PAROLA && uguali(chiave, env.PAROLA))) io = { id: "", nome: "Elisa", admin: true }; else { const u = utenti.find(x => uguali(chiave, x.parola)); if (u) io = { id: u.id, nome: u.nome, admin: false } } }
    /* dall'app aperta nel telefono basta il biscotto dell'accesso, senza chiave */
    if (!io) { const cid = await valido(req, env); if (cid === "") io = { id: "", nome: "Elisa", admin: true }; else if (cid) { const u = utenti.find(x => x.id === cid); if (u) io = { id: u.id, nome: u.nome, admin: false } } }
    if (!io) return new Response("accesso negato", { status: 401, headers: cors });
    /* Elisa può guardare i dati di un familiare con ?u=id */
    let uid = io.id; const chiesto = url.searchParams.get("u"); if (io.admin && chiesto && utenti.some(x => x.id === chiesto)) uid = chiesto;
    const K = s => (uid ? "u:" + uid + ":" : "") + s;
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
    if (url.pathname === "/io") return json({ ...io, famiglia: io.admin ? utenti.map(u => ({ id: u.id, nome: u.nome })) : [] });
    if (url.pathname === "/utenti") {
      if (!io.admin) return json({ errore: "solo Elisa" }, 403);
      if (req.method === "POST") { let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
        const nome = String(b.nome || "").trim().slice(0, 30); if (!nome) return json({ errore: "manca il nome" }, 400);
        const id = nome.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "").slice(0, 20) || "u" + Date.now();
        if (utenti.some(x => x.id === id)) return json({ errore: "esiste già" }, 409);
        utenti.push({ id, nome, parola: nuovaParola() }); await env.DATI.put("utenti", JSON.stringify(utenti)); return json(utenti) }
      if (req.method === "DELETE") { const id = url.searchParams.get("id"); await env.DATI.put("utenti", JSON.stringify(utenti.filter(x => x.id !== id))); return json({ ok: true }) }
      return json(utenti);
    }
    // Android (app "HC Webhook", da Health Connect: Samsung Health, Withings, orologi…) → qui: POST /hc
    if (url.pathname === "/hc" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      if (b.test === true) return json({ ok: true, prova: true });
      const giorni = {}, gg = k => (giorni[k] = giorni[k] || { set: {}, somme: {}, allenamenti: [], fc: [] });
      const rid = r => (r.metadata && r.metadata.id) || r.id || (r.start_time || r.time || "") + "|" + (r.end_time || "");
      const somma = (k, campo, r, v) => { if (v == null) return; (gg(k).somme[campo] = gg(k).somme[campo] || {})[rid(r)] = v };
      const lista = n => Array.isArray(b[n]) ? b[n] : [];
      lista("steps").forEach(r => somma(giornoRoma(r.start_time), "passi", r, num(r.count)));
      lista("active_calories").forEach(r => somma(giornoRoma(r.start_time), "kcal", r, num(r.calories)));
      lista("distance").forEach(r => somma(giornoRoma(r.start_time), "km", r, num(r.meters) != null ? num(r.meters) / 1000 : null));
      lista("hydration").forEach(r => somma(giornoRoma(r.start_time), "acqua", r, num(r.liters) != null ? num(r.liters) * 1000 : null));
      lista("nutrition").forEach(r => { const k = giornoRoma(r.start_time); somma(k, "kcalCibo", r, num(r.calories)); somma(k, "proteine", r, num(r.protein_grams)); somma(k, "carbo", r, num(r.carbs_grams)); somma(k, "grassi", r, num(r.fat_grams)) });
      lista("sleep").forEach(r => { const s = num(r.duration_seconds); if (s != null) gg(giornoRoma(r.session_end_time || r.end_time)).set.sonno = r1(s / 3600) });
      lista("heart_rate").forEach(r => { const k = giornoRoma(r.time || r.start_time), v = num(r.avg ?? r.bpm); if (v != null) gg(k).fc.push({ v, mn: num(r.min) ?? v, mx: num(r.max) ?? v }) });
      const ultimo = (n, campo, f) => lista(n).slice().sort((a, c) => String(a.time).localeCompare(String(c.time))).forEach(r => { const v = f(r); if (v != null) gg(giornoRoma(r.time)).set[campo] = r1(v) });
      ultimo("resting_heart_rate", "fc", r => num(r.bpm)); ultimo("weight", "peso", r => num(r.kilograms)); ultimo("body_fat", "grassoCorporeo", r => num(r.percentage));
      ultimo("lean_body_mass", "massaMagra", r => num(r.kilograms)); ultimo("bone_mass", "massaOssea", r => num(r.kilograms));
      lista("body_water_mass").forEach(r => { const kg = num(r.kilograms), t = Date.parse(r.time); if (kg == null) return;
        const w = lista("weight").filter(x => num(x.kilograms) > 0).sort((a, c) => Math.abs(Date.parse(a.time) - t) - Math.abs(Date.parse(c.time) - t))[0], g = gg(giornoRoma(r.time));
        g.set.acquaKg = r1(kg); if (w && Math.abs(Date.parse(w.time) - t) < 36e5) g.set.acquaCorporea = r1(kg / num(w.kilograms) * 100) });
      ultimo("height", "altezza", r => num(r.meters) != null ? num(r.meters) * 100 : null); ultimo("basal_metabolic_rate", "metabolismo", r => num(r.watts) != null ? num(r.watts) * 20.65 : null);
      ultimo("oxygen_saturation", "spo2", r => num(r.percentage)); ultimo("heart_rate_variability", "hrv", r => num(r.rmssd_millis)); ultimo("vo2_max", "vo2max", r => num(r.ml_per_kg_per_min));
      ultimo("respiratory_rate", "respiro", r => num(r.rate)); ultimo("body_temperature", "temperatura", r => num(r.celsius));
      lista("blood_pressure").forEach(r => { const g = gg(giornoRoma(r.time)); if (num(r.systolic) != null) { g.set.pas = Math.round(num(r.systolic)); g.set.pad = Math.round(num(r.diastolic) || 0) } });
      lista("exercise").forEach(r => gg(giornoRoma(r.start_time)).allenamenti.push({ inizio: r.start_time, nome: String(r.type || "Allenamento").replace(/_/g, " ").toLowerCase(), min: Math.round((num(r.duration_seconds) || 0) / 60), kcal: null }));
      const salvati = [];
      for (const [k, g] of Object.entries(giorni)) { if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
        const ck = K("salute:" + k), prima = JSON.parse((await env.DATI.get(ck)) || "{}");
        Object.assign(prima, g.set); prima._hc = prima._hc || {};
        for (const [campo, m] of Object.entries(g.somme)) { prima._hc[campo] = { ...(prima._hc[campo] || {}), ...m }; const tot = Object.values(prima._hc[campo]).reduce((a, c) => a + c, 0); prima[campo] = campo === "passi" ? Math.round(tot) : r1(tot) }
        if (g.fc.length) { prima.fcMedia = r1(g.fc.reduce((a, c) => a + c.v, 0) / g.fc.length); prima.fcMin = Math.min(...g.fc.map(x => x.mn)); prima.fcMax = Math.max(...g.fc.map(x => x.mx)) }
        if (g.allenamenti.length) { const m = {}; [...(prima.allenamenti || []), ...g.allenamenti].forEach(a => m[a.inizio] = a); prima.allenamenti = Object.values(m) }
        prima.aggiornato = new Date().toISOString(); await env.DATI.put(ck, JSON.stringify(prima)); salvati.push(k) }
      return json({ ok: true, giorni: salvati.sort() });
    }

    // Comandi Rapidi → qui: POST /salute con i valori letti da Salute
    if (url.pathname === "/salute" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const data = /^\d{4}-\d{2}-\d{2}$/.test(b.data || "") ? b.data : oggiRoma();
      const k = "salute:" + data, prima = JSON.parse((await env.DATI.get(K(k))) || "{}");
      for (const n of NUM) {
        const v = parseFloat(String(b[n] ?? "").replace(",", "."));
        if (isFinite(v)) prima[n] = Math.round(v * 10) / 10;
      }
      prima.aggiornato = new Date().toISOString();
      await env.DATI.put(K(k), JSON.stringify(prima));
      return json({ ok: true, data, valori: prima });
    }
    // l'app → qui: POST /chat {messaggi:[{ruolo:"io"|"coach",testo}], profilo, attrezzi, dati, allenamento}
    if (url.pathname === "/chat" && req.method === "POST") {
      if (!env.AI) return json({ errore: "Intelligenza artificiale non collegata al servizio" }, 503);
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const msg = (Array.isArray(b.messaggi) ? b.messaggi : []).slice(-14).map(m => ({ role: m.ruolo === "coach" ? "assistant" : "user", content: String(m.testo || "").slice(0, 1500) })).filter(m => m.content);
      if (!msg.length) return json({ errore: "nessun messaggio" }, 400);
      const sys = `Sei il coach personale di ${io.nome === "Elisa" && !uid ? "Elisa" : (b.nome || io.nome)}: preparatore atletico, fisioterapista e osteopata insieme, caldo, competente e concreto. Parli italiano semplice, dai del tu, risposte brevi (massimo 6-8 frasi), una domanda alla volta se ti serve sapere qualcosa. Ti prendi cura della persona: adatti tutto a come si sente, al suo obiettivo e al suo corpo. Non dare avvisi medici allarmistici e non parlare di emergenze.
Profilo: ${String(b.profilo || "").slice(0, 1500)}
${b.attrezzi ? "Attrezzi a casa: " + String(b.attrezzi).slice(0, 700) : ""}
${b.dati ? "Dati recenti: " + String(b.dati).slice(0, 600) : ""}
${b.allenamento ? "Allenamento di oggi già proposto: " + String(b.allenamento).slice(0, 600) : ""}
L'allenamento vero e proprio lo prepara subito dopo l'app, e la persona lo apre da un pulsante sotto la tua risposta: tu NON elencare gli esercizi, di' solo in 2-4 frasi come lo imposti e perché.
"prepara" è true ogni volta che la persona dice cosa vuole fare, come si sente, quanto tempo ha, cosa le fa male, oppure vuole cambiare qualcosa: non aspettare che chieda la scheda. È false solo per saluti, ringraziamenti o domande generali. In "richiesta" riassumi per il preparatore tutto quello che ha detto oggi: voglie, tempo, zone, fastidi, attrezzi, cosa togliere.
Rispondi SOLO con JSON: {"risposta":"testo per la persona","prepara":true,"richiesta":"riassunto"}`;
      try {
        const r = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "system", content: sys }, ...msg], max_tokens: 900 });
        const testo = testoRisposta(r), j = primoJSON(testo);
        if (j && j.risposta) return json({ risposta: String(j.risposta), prepara: j.prepara !== false && j.prepara !== "false", richiesta: String(j.richiesta || "").slice(0, 900), allenamento: null });
        return json({ risposta: String(testo || "Scusa, non ho capito: me lo ripeti?").replace(/^\{[\s\S]*$/, "Scusa, me lo ripeti con altre parole?"), prepara: null, allenamento: null });
      } catch (e) { return json({ errore: "AI: " + e.message }, 502) }
    }
    // l'app → qui: POST /adatta {testo, esercizi:[{id,n,sets,reps}], catalogo:[{id,n,z}], infortunio}
    if (url.pathname === "/adatta" && req.method === "POST") {
      if (!env.AI) return json({ errore: "Intelligenza artificiale non collegata al servizio" }, 503);
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const testo = String(b.testo || "").slice(0, 1200);
      if (!testo.trim() && !b.programma) return json({ errore: "testo vuoto" }, 400);
      const chi = b.profilo ? "La persona che segui: " + String(b.profilo).slice(0, 1500) : "La tua paziente è una donna di 43 anni, sovrappeso, con diastasi addominale di 2,5 cm (niente crunch, niente plank lunghi, niente spinte a pancia gonfia, espira sullo sforzo), ernia iatale con reflusso (evita di stare a lungo a testa in giù o a pancia in giù), una pericardite in passato (intensità moderata, niente fiatone forte).";
      if (b.programma) {
        const p2 = `Sei un preparatore atletico e fisioterapista esperto, attento e premuroso. ${chi}
${b.attrezzi ? "Attrezzi a disposizione: " + String(b.attrezzi).slice(0, 600) + ".\n" : ""}${b.dati ? "Dati recenti: " + String(b.dati).slice(0, 600) + ".\n" : ""}${b.storia ? "Allenamenti degli ultimi giorni: " + String(b.storia).slice(0, 400) + ".\n" : ""}Oggi come si sente e cosa vuole: "${testo || "bene"}"
${testo ? "Rispetta prima di tutto queste richieste: zone, tempo a disposizione, fastidi, esercizi da mettere o togliere.\n" : ""}${Array.isArray(b.schede) ? "Esercizi con scheda illustrata nell'app: " + b.schede.slice(0, 110).map(x => String(x).slice(0, 40)).join(", ") + ". Quando sono adatti alla persona e agli attrezzi, scegli questi e scrivi il nome identico.\n" : ""}Prepara l'allenamento di oggi cucito su di lui/lei, adatto al suo obiettivo, al suo sport, alla sua età e ai suoi dati, con progressione rispetto ai giorni precedenti. Se è minorenne niente diete né carichi massimali: tecnica, prevenzione infortuni, forza a corpo libero o carichi leggeri. Se segnala fastidi, inserisci prima esercizi per sciogliere e proteggere quella zona. 3 fasi: Riscaldamento, Parte centrale, Defaticamento; 3-6 esercizi per fase, ognuno con dose precisa (serie x ripetizioni o tempo), 2-3 istruzioni semplici e il motivo in una frase. Dai del tu, tono incoraggiante, niente avvisi medici.
Rispondi solo con questo JSON: {"titolo":"","nota":"una frase","fasi":[{"nome":"Riscaldamento","esercizi":[{"n":"","dose":"","come":["",""],"perche":""}]},{"nome":"Parte centrale","esercizi":[]},{"nome":"Defaticamento","esercizi":[]}]}`;
        try { return json(await chiediAI(env, p2, null, 3200)) } catch (e) { return json({ errore: "AI: " + e.message }, 502) }
      }
      const prompt = `Sei una fisioterapista e osteopata esperta e premurosa. ${chi}
${b.infortunio ? "Infortunio in corso: " + b.infortunio + ".\n" : ""}${b.attrezzi ? "Attrezzi che ha a casa: " + String(b.attrezzi).slice(0, 400) + ".\n" : ""}Oggi ha deciso di allenarsi e ti scrive come si sente: "${testo}"
Usa i suoi attrezzi quando aiutano (rullo, pallina, mattoncino, cerchio, elastici). Se c'è un elettrostimolatore e ha dolore o tensione muscolare, puoi proporre una seduta TENS antidolorifica o di massaggio di 20 minuti sui muscoli dolenti (collo dietro, trapezio, schiena, gambe), con gli elettrodi mai sul petto, sulla parte davanti del collo o sulla testa, e indica dove metterli. Prepara per lei una seduta di cura come faresti in studio: prima SCIOGLIERE (respiro, mobilità dolce, automassaggio), poi ALLUNGARE, poi RINFORZARE DOLCE (isometrie, esercizi lenti e controllati) le zone di cui parla. 2-4 esercizi per fase, ognuno con dose precisa, 2-3 istruzioni semplici e il motivo in una frase. Tono caldo e rassicurante, dai del tu. Non parlare di medici, emergenze o divieti: lei sa come sta, tu ti prendi cura di lei.
Il suo allenamento previsto oggi era:
${(b.esercizi || []).map(x => `- ${x.id}: ${x.n}, ${x.sets} x ${x.reps}`).join("\n")}
In "tieni" metti gli id di questo elenco che può fare comunque dopo la seduta di cura senza affaticare le zone dolenti.
Rispondi solo con questo JSON: {"titolo":"Seduta di cura: ...","nota":"una frase gentile","fasi":[{"nome":"Sciogliere","esercizi":[{"n":"","dose":"","come":["",""],"perche":""}]},{"nome":"Allungare","esercizi":[]},{"nome":"Rinforzare dolce","esercizi":[]}],"tieni":["id"]}`;
      try { const j = await chiediAI(env, prompt, null, 2000); return json(j); } catch (e) { return json({ errore: "AI: " + e.message }, 502); }
    }
    // l'app → qui: POST /importa {link?, img? (fotogrammi numerati in una sola immagine), n? (quanti riquadri)}
    if (url.pathname === "/importa" && req.method === "POST") {
      if (!env.AI) return json({ errore: "Intelligenza artificiale non collegata al servizio" }, 503);
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const info = b.link ? await leggiLink(b.link) : { titolo: "", testo: "", immagine: "" };
      let img = b.img || "", miniatura = "";
      if (!img && info.immagine) { try { const r = await fetch(info.immagine); if (r.ok) { const t = r.headers.get("content-type") || "image/jpeg"; miniatura = "data:" + t + ";base64," + b64buf(await r.arrayBuffer()); img = miniatura } } catch (e) {} }
      if (!img && !info.testo && !b.testo) return json({ errore: "Non riesco a leggere questo link. Prova a scegliere il video dal rullino." }, 422);
      const prompt = `Da questo contenuto social di allenamento ricava TUTTI gli esercizi diversi che si vedono, nell'ordine in cui compaiono: può essere un solo esercizio oppure una routine di più esercizi (per esempio diversi tipi di addominali uno dopo l'altro). Non unire esercizi diversi e non ripetere lo stesso esercizio.
Testo del post: """${(info.testo || "") + "\n" + (b.testo || "")}""".
${b.img ? `L'immagine è una griglia di ${b.n || 9} fotogrammi del video, numerati da 1 a ${b.n || 9} in ordine di tempo.` : img ? "L'immagine è la copertina del video." : "Non c'è immagine."}
Rispondi SOLO con questo JSON, in italiano semplice:
{"titolo":"nome breve della routine (o dell'esercizio se è uno solo)","esercizi":[{"n":"nome breve dell'esercizio","g":"una tra: ${ZONE.join(", ")}","reps":"ripetizioni (es. \"12\") oppure secondi (es. \"30 s\")","sets":2,"s":["3-6 passi brevi e chiari su come farlo"],"m":"muscoli che lavorano","e":["2-3 errori da evitare"],"inizio":numero del fotogramma con la posizione iniziale di QUESTO esercizio (0 se non ci sono fotogrammi),"fine":numero del fotogramma con la posizione finale di QUESTO esercizio (0 se non ci sono fotogrammi)}]}`;
      try {
        const r = await chiediAI(env, prompt, img, 2500);
        const grezzi = Array.isArray(r.esercizi) && r.esercizi.length ? r.esercizi : Array.isArray(r) ? r : [r];
        const lista = grezzi.filter(x => x && x.n).slice(0, 12).map(es => {
          if (!ZONE.includes(es.g)) es.g = "Gambe";
          es.n = String(es.n).slice(0, 60); es.m = String(es.m || "");
          es.s = Array.isArray(es.s) ? es.s.map(String).slice(0, 8) : []; es.e = Array.isArray(es.e) ? es.e.map(String).slice(0, 4) : [];
          es.sets = Math.min(4, Math.max(1, parseInt(es.sets) || 2)); es.reps = String(es.reps || "12"); return es });
        if (!lista.length) return json({ errore: "Non ho riconosciuto esercizi in questo video" }, 422);
        return json({ ok: true, es: lista[0], lista, routine: String(r.titolo || info.titolo || "").slice(0, 60), miniatura, titolo: info.titolo });
      } catch (e) { return json({ errore: "L'intelligenza artificiale non ha risposto: " + e.message }, 502) }
    }
    // Bullet Journal → qui: POST /turni {giorni:{"AAAA-MM-GG":{k,s,e,l}}}; il Coach li legge con GET /turni
    if (url.pathname === "/turni") {
      if (req.method === "POST") { let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
        const g = b && b.giorni && typeof b.giorni === "object" ? b.giorni : {}, prima = JSON.parse((await env.DATI.get(K("turni"))) || "{}");
        for (const [k, v] of Object.entries(g)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && typeof v === "object") prima[k] = { k: String(v.k || ""), s: num(v.s), e: num(v.e), l: String(v.l || "").slice(0, 40) };
        const lim = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10); for (const k of Object.keys(prima)) if (k < lim) delete prima[k];
        await env.DATI.put(K("turni"), JSON.stringify(prima)); return json({ ok: true, giorni: Object.keys(g).length }) }
      return json(JSON.parse((await env.DATI.get(K("turni"))) || "{}"));
    }
    // Health Auto Export → qui: POST /tutto con tutti i dati di Salute (raggruppati per giorno)
    if (url.pathname === "/tutto" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const d0 = b.data || b, metriche = d0.metrics || [], allen = d0.workouts || [], giorni = {};
      const gg = k => (giorni[k] = giorni[k] || { campi: {}, tutti: {}, allenamenti: [] });
      for (const m of metriche) {
        const nome = m.name, punti = m.data || [];
        const acc = {};
        for (const p of punti) {
          const k = giorno(p.date || p.sleepEnd || p.endDate); if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
          (acc[k] = acc[k] || []).push(p);
        }
        for (const [k, lista] of Object.entries(acc)) {
          const g = gg(k), ultimo = lista[lista.length - 1];
          if (nome === "heart_rate") {
            const mn = lista.map(p => num(p.Min ?? p.min)).filter(v => v != null), mx = lista.map(p => num(p.Max ?? p.max)).filter(v => v != null), av = lista.map(p => num(p.Avg ?? p.avg ?? p.qty)).filter(v => v != null);
            if (mn.length) g.campi.fcMin = Math.min(...mn); if (mx.length) g.campi.fcMax = Math.max(...mx);
            if (av.length) g.campi.fcMedia = r1(av.reduce((a, c) => a + c, 0) / av.length);
            continue;
          }
          if (nome === "blood_pressure") {
            const sy = lista.map(p => num(p.systolic)).filter(v => v != null), di = lista.map(p => num(p.diastolic)).filter(v => v != null);
            if (sy.length) { g.campi.pas = Math.round(sy[sy.length - 1]); g.campi.pasMax = Math.round(Math.max(...sy)); }
            if (di.length) { g.campi.pad = Math.round(di[di.length - 1]); g.campi.padMax = Math.round(Math.max(...di)); }
            g.campi.misurePressione = lista.map(p => ({ ora: String(p.date || "").slice(11, 16), pas: num(p.systolic), pad: num(p.diastolic) }));
            continue;
          }
          if (nome === "sleep_analysis") {
            const ore = lista.map(p => num(p.totalSleep ?? p.asleep ?? ((num(p.core) || 0) + (num(p.deep) || 0) + (num(p.rem) || 0) || null))).filter(v => v != null);
            if (ore.length) g.campi.sonno = r1(Math.max(...ore));
            const p = ultimo; ["deep", "rem", "core", "awake", "inBed"].forEach(f => { const v = num(p[f]); if (v != null) g.campi["sonno_" + f] = r1(v); });
            continue;
          }
          const val = lista.map(p => num(p.qty)).filter(v => v != null).map(v => unita(nome, v, m.units));
          if (!val.length) continue;
          const [campo, modo] = MAPPA[nome] || [null, "ultimo"];
          const v = modo === "somma" ? val.reduce((a, c) => a + c, 0) : modo === "media" ? val.reduce((a, c) => a + c, 0) / val.length : val[val.length - 1];
          if (campo) g.campi[campo] = campo === "passi" ? Math.round(v) : r1(v);
          else g.tutti[nome] = { v: r1(v), u: m.units || "" };
        }
      }
      for (const w of allen) {
        const k = giorno(w.start); if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
        const q = x => (x && typeof x === "object" ? num(x.qty) : num(x));
        let kc = q(w.activeEnergyBurned ?? w.activeEnergy); if (kc != null && /kj/i.test(w.activeEnergyBurned?.units || "")) kc /= 4.184;
        gg(k).allenamenti.push({ inizio: w.start, nome: w.name, min: Math.round((num(w.duration) || 0) / 60), kcal: kc != null ? Math.round(kc) : null,
          fcMedia: q(w.avgHeartRate ?? w.heartRate?.avg), fcMax: q(w.maxHeartRate ?? w.heartRate?.max) });
      }
      const salvati = [];
      for (const [k, g] of Object.entries(giorni)) {
        const chiaveK = K("salute:" + k), prima = JSON.parse((await env.DATI.get(chiaveK)) || "{}");
        Object.assign(prima, g.campi);
        if (Object.keys(g.tutti).length) prima.tutti = { ...(prima.tutti || {}), ...g.tutti };
        if (g.allenamenti.length) { const m = {}; [...(prima.allenamenti || []), ...g.allenamenti].forEach(a => m[a.inizio] = a); prima.allenamenti = Object.values(m); }
        prima.aggiornato = new Date().toISOString();
        await env.DATI.put(chiaveK, JSON.stringify(prima)); salvati.push(k);
      }
      return json({ ok: true, giorni: salvati.sort() });
    }
    // app → qui: GET /salute?giorni=30
    if (url.pathname === "/salute" && req.method === "GET") {
      const g = Math.min(800, parseInt(url.searchParams.get("giorni") || "30", 10) || 30), out = []; let dopoTest = false;
      const base = new Date(oggiRoma() + "T12:00:00Z");
      for (let i = 0; i < g; i++) {
        const d = new Date(base - i * 864e5).toISOString().slice(0, 10), v = await env.DATI.get(K("salute:" + d));
        if (!v) { dopoTest = false; continue }
        const o = JSON.parse(v), test = eTest(o);
        if (test || (dopoTest && !o._tolti)) { togliFinti(o, test); await env.DATI.put(K("salute:" + d), JSON.stringify(o)) }
        dopoTest = test; out.push({ data: d, ...o });
      }
      return json(out);
    }
    // copia dei dati dell'app, per ritrovarli su ogni dispositivo
    if (url.pathname === "/stato" && req.method === "PUT") {
      const t = await req.text(); if (t.length > 4e6) return json({ errore: "troppo grande" }, 413);
      let nuovo; try { nuovo = JSON.parse(t) } catch (e) { return json({ errore: "dati non validi" }, 400) }
      /* copia di sicurezza: una al giorno, più una ogni volta che i nuovi dati sono molto più corti dei precedenti */
      const prima = await env.DATI.get(K("stato"));
      if (prima && prima.length > 20) { const ck = K("copia:" + oggiRoma()), ttl = { expirationTtl: 90 * 86400 };
        if (!(await env.DATI.get(ck))) await env.DATI.put(ck, prima, ttl); else if (t.length < prima.length * 0.7) await env.DATI.put(K("copia:" + new Date().toISOString()), prima, ttl) }
      await env.DATI.put(K("stato"), JSON.stringify(nuovo)); return json({ ok: true });
    }
    if (url.pathname === "/stato" && req.method === "GET") return new Response((await env.DATI.get(K("stato"))) || "{}", { headers: { ...cors, "Content-Type": "application/json" } });
    return json({ errore: "non trovato" }, 404);
  }
};
