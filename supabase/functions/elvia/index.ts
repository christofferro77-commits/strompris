// Supabase Edge Function "elvia": henter målerdata fra Elvia for appen Strømpris hjemme.
// Elvia-tokenet ligger som hemmelighet (ELVIA_TOKEN) i Supabase og sendes aldri til telefonene.
const ELVIA = "https://elvia.azure-api.net/customer/metervalues/api/v1";
const ORIGIN = "https://christofferro77-commits.github.io";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const { pin, days } = await req.json().catch(() => ({ pin: "", days: 3 }));
    // Sjekk koden mot databasen (samme sjekk som appen bruker, med feil-teller).
    const url = Deno.env.get("SUPABASE_URL")!;
    const key = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    const chk = await fetch(`${url}/rest/v1/rpc/get_settings`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ p_pin: String(pin || "") }),
    }).then((r) => r.json()).catch(() => null);
    if (!chk || chk.error) return json({ error: chk?.error || "bad_pin" });

    // Tokenet legges inn i appen og lagres i tabellen app_secrets (kan ikke leses fra appen).
    let tok = Deno.env.get("ELVIA_TOKEN") || "";
    if (!tok) {
      const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
      const rows = await fetch(`${url}/rest/v1/app_secrets?id=eq.1&select=elvia_token`, {
        headers: { apikey: sk, Authorization: `Bearer ${sk}` },
      }).then((r) => r.json()).catch(() => []);
      tok = (Array.isArray(rows) && rows[0]?.elvia_token) || "";
    }
    if (!tok) return json({ error: "no_token" });
    const h = { Authorization: `Bearer ${tok}` };
    const now = new Date();
    const nd = Math.min(40, Math.max(1, Number(days) || 3));
    const start = new Date(now.getTime() - nd * 864e5);
    const iso = (d: Date) => d.toISOString().slice(0, 19) + "Z";
    const get = (u: string) =>
      fetch(u, { headers: h }).then(async (r) => (r.ok ? await r.json() : { httpStatus: r.status, body: (await r.text()).slice(0, 300) }));
    const [mv, mh] = await Promise.all([
      get(`${ELVIA}/metervalues?startTime=${encodeURIComponent(iso(start))}&endTime=${encodeURIComponent(iso(now))}&includeProduction=false`),
      get(`${ELVIA}/maxhours?calculateTime=${encodeURIComponent(iso(now))}`),
    ]);
    return json({ mv, mh, at: now.toISOString() });
  } catch (e) {
    return json({ error: "server", detail: String(e).slice(0, 200) }, 500);
  }
});
