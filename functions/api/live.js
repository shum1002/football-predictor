// Cloudflare Pages Function: /api/live
// Edge-cached (30s) aggregator returning live_now.json + matches.json metadata
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const origin = url.origin;
  const [liveRes, jcRes] = await Promise.all([
    fetch(`${origin}/live_now.json`, { cf: { cacheTtl: 30, cacheEverything: true } }).catch(() => null),
    fetch(`${origin}/matches.json`, { cf: { cacheTtl: 30, cacheEverything: true } }).catch(() => null),
  ]);
  const live = liveRes && liveRes.ok ? await liveRes.json() : { matches: [] };
  const jc = jcRes && jcRes.ok ? await jcRes.json() : { matches: [] };
  return new Response(
    JSON.stringify({
      updatedAt: live.updatedAt || null,
      liveCount: live.liveCount || 0,
      live: live.matches || [],
      jingcaiCount: (jc.matches || []).length,
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=30, s-maxage=30",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}
