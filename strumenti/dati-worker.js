// Coach: piccolo servizio su Cloudflare (piano gratuito) che riceve i dati di Apple Salute
// dai Comandi Rapidi e li dà all'app, su qualsiasi dispositivo.
// Impostazioni nel pannello Cloudflare:
//   CHIAVE  → una parola segreta lunga (segreto). La stessa va nei Comandi Rapidi e nell'app.
//   DATI    → collegamento a un archivio KV (Workers KV) chiamato "coach-dati".
//   PAROLA  → facoltativo: parola per entrare nell'app. Se manca vale la CHIAVE.
//   ASSETS  → i file dell'app (cartella sito), visibili solo dopo l'accesso.
const NUM = ["peso", "passi", "sonno", "fc", "hrv", "kcal", "fcMax", "fcMedia", "minAllenamento"];
// Health Auto Export → nome del dato in Salute : [nome nell'app, come si unisce nella giornata]
const MAPPA = {
  step_count: ["passi", "somma"], resting_heart_rate: ["fc", "media"], heart_rate_variability: ["hrv", "media"],
  weight_body_mass: ["peso", "ultimo"], body_fat_percentage: ["grassoCorporeo", "ultimo"], body_mass_index: ["bmi", "ultimo"],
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
const valido = async (req, env) => { const v = biscotto(req); const [scad, f] = v.split("."); if (!scad || !f || +scad < Date.now()) return false; return uguali(f, await firma(env, scad)) };
const paginaEntra = errore => new Response(`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Il mio coach</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#7a5ca8;color:#fff;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center}form{background:#fff;color:#14201f;border-radius:24px;padding:28px 22px;width:86%;max-width:340px;box-shadow:0 20px 50px rgba(0,0,0,.25)}h1{margin:0 0 6px;font-size:26px}p{margin:0 0 16px;color:#5b6866}input{width:100%;box-sizing:border-box;font-size:18px;padding:14px;border:2px solid #dbe6e4;border-radius:14px;margin-bottom:12px}button{width:100%;font-size:18px;font-weight:700;padding:14px;border:0;border-radius:14px;background:#3f7bbf;color:#fff}.e{color:#c0392b;font-weight:700}</style></head>
<body><form method="post" action="/entra" id="f"><h1>Il mio coach</h1><p>App privata di Elisa.</p>${errore ? '<p class="e">Parola non giusta, riprova.</p>' : ""}<input type="password" name="p" id="p" placeholder="Parola d'accesso" autocomplete="current-password" required><button>Entra</button></form>
<script>document.getElementById("f").onsubmit=function(){try{var s=JSON.parse(localStorage.getItem("coach.servizio")||"{}");s.url=location.origin;s.chiave=document.getElementById("p").value;localStorage.setItem("coach.servizio",JSON.stringify(s))}catch(e){}}</script></body></html>`, { status: errore ? 401 : 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
const API = ["/salute", "/stato", "/tutto", "/importa", "/turni", "/adatta"];
/* le altre app private di Elisa che possono parlare con il Coach */
const AMICHE = ["https://bullet-journal.e-piersantelli.workers.dev", "https://ellyrm83.github.io"];
/* ---- importa un esercizio da un link o da fotogrammi, con l'intelligenza artificiale di Cloudflare (piano gratuito) ---- */
const ZONE = ["Gambe","Glutei","Petto","Dorso","Spalle","Braccia","Addome e fianchi","Collo","Circolazione","Stretching"];
const meta = (html, k) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i")); return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'") : "" };
async function leggiLink(link) {
  const out = { titolo: "", testo: "", immagine: "" };
  try {
    if (/tiktok\.com/.test(link)) { const j = await (await fetch("https://www.tiktok.com/oembed?url=" + encodeURIComponent(link))).json(); out.titolo = j.title || ""; out.testo = (j.title || "") + " " + (j.author_name || ""); out.immagine = j.thumbnail_url || "" }
    else if (/youtu\.?be/.test(link)) { const j = await (await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(link))).json(); out.titolo = j.title || ""; out.testo = j.title || ""; out.immagine = j.thumbnail_url || "" }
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
    try { const r = await env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct", { messages: [{ role: "system", content: sys }, { role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUrl } }] }], max_tokens: 900 }); const j = primoJSON(testoRisposta(r)); if (j) return j } catch (e) { errori.push("scout: " + e.message) }
    try { const bytes = [...Uint8Array.from(atob(dataUrl.split(",")[1]), c => c.charCodeAt(0))];
      if (!(await env.DATI.get("ai:licenza"))) { try { await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { prompt: "agree" }) } catch (e) {} await env.DATI.put("ai:licenza", "1") }
      const r = await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { messages: [{ role: "system", content: sys }, { role: "user", content: prompt }], image: bytes, max_tokens: 900 }); const j = primoJSON(testoRisposta(r)); if (j) return j } catch (e) { errori.push("vision: " + e.message) }
  }
  try { const r = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "system", content: sys }, { role: "user", content: prompt }], max_tokens: maxTok }); const j = primoJSON(testoRisposta(r)); if (j) return j } catch (e) { errori.push("testo: " + e.message) }
  throw new Error(errori.join(" | ") || "nessuna risposta");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const da = req.headers.get("Origin") || "";
    const cors = { "Access-Control-Allow-Origin": AMICHE.includes(da) ? da : url.origin, "Vary": "Origin", "Access-Control-Allow-Headers": "Content-Type, X-Chiave", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    /* l'app: si vede solo dopo aver inserito la parola */
    if (!API.includes(url.pathname)) {
      if (!env.CHIAVE) return new Response("Servizio non configurato", { status: 503 });
      if (url.pathname === "/entra" && req.method === "POST") {
        const f = await req.formData(); const p = String(f.get("p") || "");
        if (!uguali(p, env.PAROLA || env.CHIAVE)) { await new Promise(r => setTimeout(r, 800)); return paginaEntra(true) }
        const scad = String(Date.now() + 365 * 864e5);
        return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": `coach_s=${scad}.${await firma(env, scad)}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax` } });
      }
      if (url.pathname === "/esci") return new Response(null, { status: 303, headers: { Location: "/entra", "Set-Cookie": "coach_s=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax" } });
      if (!(await valido(req, env))) return url.pathname === "/entra" || req.headers.get("Accept")?.includes("text/html") ? paginaEntra(false) : new Response("accesso negato", { status: 401 });
      if (url.pathname === "/entra") return Response.redirect(url.origin + "/", 303);
      const r = await env.ASSETS.fetch(req); const h = new Headers(r.headers); h.set("X-Robots-Tag", "noindex"); h.set("Cache-Control", "private, no-cache");
      return new Response(r.body, { status: r.status, headers: h });
    }
    const chiave = req.headers.get("X-Chiave") || url.searchParams.get("chiave");
    if (!env.CHIAVE || chiave !== env.CHIAVE) return new Response("accesso negato", { status: 401, headers: cors });
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

    // Comandi Rapidi → qui: POST /salute con i valori letti da Salute
    if (url.pathname === "/salute" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const data = /^\d{4}-\d{2}-\d{2}$/.test(b.data || "") ? b.data : oggiRoma();
      const k = "salute:" + data, prima = JSON.parse((await env.DATI.get(k)) || "{}");
      for (const n of NUM) {
        const v = parseFloat(String(b[n] ?? "").replace(",", "."));
        if (isFinite(v)) prima[n] = Math.round(v * 10) / 10;
      }
      prima.aggiornato = new Date().toISOString();
      await env.DATI.put(k, JSON.stringify(prima));
      return json({ ok: true, data, valori: prima });
    }
    // l'app → qui: POST /adatta {testo, esercizi:[{id,n,sets,reps}], catalogo:[{id,n,z}], infortunio}
    if (url.pathname === "/adatta" && req.method === "POST") {
      if (!env.AI) return json({ errore: "Intelligenza artificiale non collegata al servizio" }, 503);
      let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
      const testo = String(b.testo || "").slice(0, 600);
      if (!testo.trim()) return json({ errore: "testo vuoto" }, 400);
      const prompt = `Sei una fisioterapista e osteopata esperta e premurosa. La tua paziente è una donna di 43 anni, sovrappeso, con diastasi addominale di 2,5 cm (niente crunch, niente plank lunghi, niente spinte a pancia gonfia, espira sullo sforzo), ernia iatale con reflusso (evita di stare a lungo a testa in giù o a pancia in giù), una pericardite in passato (intensità moderata, niente fiatone forte).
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
      const prompt = `Da questo contenuto social di allenamento ricava UN solo esercizio (il principale).
Testo del post: """${(info.testo || "") + "\n" + (b.testo || "")}""".
${b.img ? `L'immagine è una griglia di ${b.n || 9} fotogrammi del video, numerati da 1 a ${b.n || 9} in ordine di tempo.` : img ? "L'immagine è la copertina del video." : "Non c'è immagine."}
Rispondi SOLO con questo JSON, in italiano semplice:
{"n":"nome breve dell'esercizio","g":"una tra: ${ZONE.join(", ")}","reps":"ripetizioni (es. \"12\") oppure secondi (es. \"30 s\")","sets":2,"s":["3-6 passi brevi e chiari su come farlo"],"m":"muscoli che lavorano","e":["2-3 errori da evitare"],"inizio":numero del fotogramma con la posizione iniziale (0 se non ci sono fotogrammi),"fine":numero del fotogramma con la posizione finale (0 se non ci sono fotogrammi)}`;
      try {
        const es = await chiediAI(env, prompt, img);
        if (!ZONE.includes(es.g)) es.g = "Gambe";
        es.s = Array.isArray(es.s) ? es.s.map(String).slice(0, 8) : []; es.e = Array.isArray(es.e) ? es.e.map(String).slice(0, 4) : [];
        es.sets = Math.min(4, Math.max(1, parseInt(es.sets) || 2)); es.reps = String(es.reps || "12");
        return json({ ok: true, es, miniatura, titolo: info.titolo });
      } catch (e) { return json({ errore: "L'intelligenza artificiale non ha risposto: " + e.message }, 502) }
    }
    // Bullet Journal → qui: POST /turni {giorni:{"AAAA-MM-GG":{k,s,e,l}}}; il Coach li legge con GET /turni
    if (url.pathname === "/turni") {
      if (req.method === "POST") { let b; try { b = await req.json(); } catch (e) { return json({ errore: "dati non validi" }, 400); }
        const g = b && b.giorni && typeof b.giorni === "object" ? b.giorni : {}, prima = JSON.parse((await env.DATI.get("turni")) || "{}");
        for (const [k, v] of Object.entries(g)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && typeof v === "object") prima[k] = { k: String(v.k || ""), s: num(v.s), e: num(v.e), l: String(v.l || "").slice(0, 40) };
        const lim = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10); for (const k of Object.keys(prima)) if (k < lim) delete prima[k];
        await env.DATI.put("turni", JSON.stringify(prima)); return json({ ok: true, giorni: Object.keys(g).length }) }
      return json(JSON.parse((await env.DATI.get("turni")) || "{}"));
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
        const chiaveK = "salute:" + k, prima = JSON.parse((await env.DATI.get(chiaveK)) || "{}");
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
      const g = Math.min(800, parseInt(url.searchParams.get("giorni") || "30", 10) || 30), out = [];
      const base = new Date(oggiRoma() + "T12:00:00Z");
      for (let i = 0; i < g; i++) {
        const d = new Date(base - i * 864e5).toISOString().slice(0, 10), v = await env.DATI.get("salute:" + d);
        if (v) out.push({ data: d, ...JSON.parse(v) });
      }
      return json(out);
    }
    // copia dei dati dell'app, per ritrovarli su ogni dispositivo
    if (url.pathname === "/stato" && req.method === "PUT") {
      const t = await req.text(); if (t.length > 4e6) return json({ errore: "troppo grande" }, 413);
      await env.DATI.put("stato", t); return json({ ok: true });
    }
    if (url.pathname === "/stato" && req.method === "GET") return new Response((await env.DATI.get("stato")) || "{}", { headers: { ...cors, "Content-Type": "application/json" } });
    return json({ errore: "non trovato" }, 404);
  }
};
