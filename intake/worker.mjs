import { seal, validate } from "./registration.mjs";
import { guestId, publish, stage } from "./event.mjs";

const origin = "https://fudanxian.github.io";
const repo = "fudanxian/registration-inbox";
const api = `https://api.github.com/repos/${repo}`;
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

async function inbox(env, send) {
  const headers = {
    Authorization: `Bearer ${env.INBOX_TOKEN}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "alumni-registration-inbox"
  };
  const options = { headers, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15000) };
  const release = `/releases/${env.RELEASE_ID}`;
  async function read(path) {
    const res = await send(api + path, options);
    if (res.status !== 200) throw new Error("Inbox unavailable");
    return res.json();
  }
  const target = await read("");
  if (target.private !== true || target.visibility !== "private" || target.full_name !== repo ||
      String(target.id) !== env.REPO_ID || target.archived || target.fork || target.has_pages) throw new Error("Wrong inbox");
  function validDraft(draft) {
    return draft.draft === true && draft.tag_name === "registration-2027" && String(draft.id) === env.RELEASE_ID;
  }
  if (!validDraft(await read(release))) throw new Error("Wrong draft");
  async function* assets() {
    for (let page = 1; ; page++) {
      const rows = await read(`${release}/assets?per_page=100&page=${page}`);
      if (!Array.isArray(rows) || rows.length > 100) throw new Error("Invalid page");
      yield* rows;
      if (rows.length < 100) return;
    }
  }
  return { options, release, assets };
}

async function store({ name, body }, digest, { options, release, assets }, send) {
  // GitHub enforces unique names within a release. Never replace/delete an existing attachment.
  const uploaded = await send(`https://uploads.github.com/repos/${repo}${release}/assets?name=${name}`, {
    ...options, method: "POST", body, headers: {
      ...options.headers, "Content-Type": "application/octet-stream", "Content-Length": String(body.byteLength)
    }
  });
  const complete = asset => asset.name === name && asset.state === "uploaded" && asset.size > 0;
  if (uploaded.status === 201) {
    const asset = await uploaded.json();
    return complete(asset) && asset.size === body.length && asset.digest === digest && asset;
  }
  if (uploaded.status !== 422) return false;
  const conflict = await uploaded.json();
  if (!conflict.errors?.some(error => error.code === "already_exists" && error.field === "name")) return false;
  // A name conflict alone is not a receipt: failed uploads may leave an empty starter.
  for await (const asset of assets()) if (complete(asset)) return asset;
  return false;
}

// Recover uploads whose final D1 write timed out, without decrypting records.
export async function reconcile(env, send = fetch) {
  const db = env.EVENT_DB;
  const { results } = await db.prepare("SELECT DISTINCT id FROM pending WHERE created < unixepoch()-120").all();
  if (!results.length) return;
  const pending = new Set(results.map(row => row.id));
  const { assets } = await inbox(env, send);
  for await (const asset of assets()) {
    const id = await guestId(asset.name);
    if (!pending.has(id)) continue;
    pending.delete(id);
    if (asset.state === "uploaded" && asset.size > 0) await publish(db, id, asset.digest);
  }
  // Allow for in-flight or delayed uploads. Never discard a starter or partial page.
  for (const id of pending) {
    await db.prepare("DELETE FROM pending WHERE id=? AND created < unixepoch()-86400").bind(id).run();
  }
}

export async function handle(request, env, send = fetch) {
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
  if (env.ACCEPTING !== "yes" || !env.EVENT_DB || !ip || !env.INBOX_TOKEN || !env.INDEX_KEY || !env.RECIPIENT_SPKI ||
      !/^\d+$/.test(env.REPO_ID) || !/^\d+$/.test(env.RELEASE_ID)) return fail(503);
  try {
    if (!(await env.LIMITER.limit({ key: ip })).success) return fail(429);
    const data = await parse(request);
    if (!data) return fail(400);
    const target = await inbox(env, send);
    const envelope = await seal(data, env);
    const { id, digest } = await stage(env.EVENT_DB, data, envelope);
    const receipt = await store(envelope, digest, target, send);
    if (!receipt) return fail(503);
    await publish(env.EVENT_DB, id, receipt.digest);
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
