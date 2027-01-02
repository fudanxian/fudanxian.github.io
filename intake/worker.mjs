import { seal, validate } from "./registration.mjs";
import { deliver, deskPacket, syncKey } from "./event.mjs";

const origin = "https://fudanxian.github.io";
const maxBytes = 8192;

async function parse(request) {
  if (!request.body || Number(request.headers.get("content-length")) > maxBytes) return;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length > maxBytes - offset) {
      await reader.cancel();
      return;
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  try {
    return validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset))));
  } catch {
    return;
  }
}

async function store(data, env) {
  const db = env.ALUMNI_DB;
  const key = await syncKey(env);
  const archive = await seal(data, env);
  const packet = await deskPacket(data, archive, key);
  // Read only the winning insert's packet, including on a retry with different answers.
  const [, receipt] = await db.batch([
    db.prepare(`INSERT INTO registrations(id,envelope,desk_packet) VALUES (?,?,?)
      ON CONFLICT(id) DO NOTHING`).bind(archive.id, archive.envelope, packet),
    db.prepare("SELECT id,desk_packet FROM registrations WHERE id=?").bind(archive.id)
  ]);
  const row = receipt.results[0];
  if (row?.id !== archive.id) throw new Error("Missing receipt");
  if (row.desk_packet !== null) {
    try {
      await deliver(env, row, key);
    } catch {
      // The archive is committed. The scheduled job retries the same encrypted packet.
    }
  }
}

export async function reconcile(env) {
  if (env.ACCEPTING !== "yes") return;
  const key = await syncKey(env);
  const db = env.ALUMNI_DB;
  const { results } = await db.prepare(`SELECT id,desk_packet FROM registrations
    WHERE desk_packet IS NOT NULL AND retry_at<=unixepoch() ORDER BY retry_at LIMIT 12`).all();
  let failed = false;
  for (const row of results) {
    try {
      await deliver(env, row, key);
    } catch {
      // Rotate failures to the back so one corrupt packet cannot block other arrivals.
      failed = true;
      await db.prepare(`UPDATE registrations SET retry_at=unixepoch()+120
        WHERE id=? AND desk_packet=?`).bind(row.id, row.desk_packet).run();
    }
  }
  if (failed) throw new Error("Desk sync incomplete");
}

export async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/register" || url.search || request.headers.get("Origin") !== origin) {
    return new Response(null, { status: 403 });
  }
  const headers = {
    "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Cache-Control": "no-store",
    "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type"
  };
  const fail = status => new Response(null, { headers, status });
  if (request.method === "OPTIONS") return fail(204);
  if (request.method !== "POST") return fail(405);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return fail(415);
  const ip = request.headers.get("CF-Connecting-IP");
  if (env.ACCEPTING !== "yes" || !env.ALUMNI_DB || !env.EVENT_DB || env.ALUMNI_DB === env.EVENT_DB ||
      !ip || !env.INDEX_KEY || !env.SYNC_KEY || !env.RECIPIENT_SPKI) return fail(503);
  try {
    if (!(await env.LIMITER.limit({ key: ip })).success) return fail(429);
    const data = await parse(request);
    if (!data) return fail(400);
    await store(data, env);
    // Do not expose a public membership lookup via different duplicate responses.
    return Response.json({ status: "received" }, { headers });
  } catch {
    return fail(503);
  }
}

export default {
  fetch: (request, env) => handle(request, env),
  scheduled: (_controller, env) => reconcile(env)
};
