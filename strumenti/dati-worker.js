// Coach: piccolo servizio su Cloudflare (piano gratuito) che riceve i dati di Apple Salute
// dai Comandi Rapidi e li dà all'app, su qualsiasi dispositivo.
// Impostazioni nel pannello Cloudflare:
//   CHIAVE  → una parola segreta lunga (segreto). La stessa va nei Comandi Rapidi e nell'app.
//   DATI    → collegamento a un archivio KV (Workers KV) chiamato "coach-dati".
//   ORIGIN  → facoltativo, predefinito https://ellyrm83.github.io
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

export default {
  async fetch(req, env) {
    const origin = env.ORIGIN || "https://ellyrm83.github.io";
    const cors = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type, X-Chiave", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(req.url);
    if (url.pathname === "/") return new Response("Coach dati: attivo", { headers: cors });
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
      const g = Math.min(90, parseInt(url.searchParams.get("giorni") || "30", 10) || 30), out = [];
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
