// Supabase Edge Function "puzzle": GET ?date=YYYY-MM-DD -> NYT puzzle JSON (board SVG stripped).
// Exists only because NYT sends no CORS header. The page calls it with the publishable key as Bearer token.
// ponytail: no caching; fetches NYT live per load. Add a puzzles table if NYT starts blocking or rate-limiting.
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const date = new URL(req.url).searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Response("bad date", { status: 400, headers: cors });
  const r = await fetch(`https://www.nytimes.com/svc/crosswords/v6/puzzle/daily/${date}.json`);
  if (!r.ok) return new Response(`nyt ${r.status}`, { status: r.status === 404 ? 404 : 502, headers: cors });
  const d = await r.json();
  delete d.body[0].board;
  delete d.body[0].SVG;
  return new Response(JSON.stringify(d), {
    headers: { ...cors, "content-type": "application/json", "cache-control": "public, max-age=600" },
  });
});
