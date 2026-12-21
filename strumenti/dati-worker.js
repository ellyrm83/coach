// Coach: piccolo servizio su Cloudflare (piano gratuito) che riceve i dati di Apple Salute
// dai Comandi Rapidi e li dà all'app, su qualsiasi dispositivo.
// Impostazioni nel pannello Cloudflare:
//   CHIAVE  → una parola segreta lunga (segreto). La stessa va nei Comandi Rapidi e nell'app.
//   DATI    → collegamento a un archivio KV (Workers KV) chiamato "coach-dati".
//   ORIGIN  → facoltativo, predefinito https://ellyrm83.github.io
const NUM = ["peso", "passi", "sonno", "fc", "hrv", "kcal", "fcMax", "fcMedia", "minAllenamento"];
const oggiRoma = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

export default {
  async fetch(req, env) {
    const origin = env.ORIGIN || "https://ellyrm83.github.io";
    const cors = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type, X-Chiave", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(req.url);
    if (url.pathname === "/") return new Response("Coach dati: attivo", { headers: cors });
    if (!env.CHIAVE || req.headers.get("X-Chiave") !== env.CHIAVE) return new Response("accesso negato", { status: 401, headers: cors });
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
