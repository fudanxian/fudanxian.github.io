import { seal, validate } from "./registration.mjs";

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

async function store({ name, body }, env, send) {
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
      String(target.id) !== env.REPO_ID || target.archived || target.fork || target.has_pages) return false;
  function validDraft(draft) {
    return draft.draft === true && draft.tag_name === "registration-2027" && String(draft.id) === env.RELEASE_ID;
  }
  if (!validDraft(await read(release))) return false;

  // GitHub enforces unique names within a release. Never replace/delete an existing attachment.
  const uploaded = await send(`https://uploads.github.com/repos/${repo}${release}/assets?name=${name}`, {
    ...options, method: "POST", body, headers: {
      ...headers, "Content-Type": "application/octet-stream", "Content-Length": String(body.byteLength)
    }
  });
  const complete = asset => asset.name === name && asset.state === "uploaded" && asset.size > 0;
  if (uploaded.status === 201) {
    const asset = await uploaded.json();
    return complete(asset) && asset.size === body.length;
  }
  if (uploaded.status !== 422) return false;
  const conflict = await uploaded.json();
  if (!conflict.errors?.some(error => error.code === "already_exists" && error.field === "name")) return false;
  // A name conflict alone is not a receipt: failed uploads may leave an empty starter.
  const current = await read(release);
  return validDraft(current) && current.assets.some(complete);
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
  if (env.ACCEPTING !== "yes" || !ip || !env.INBOX_TOKEN || !env.INDEX_KEY || !env.RECIPIENT_SPKI ||
      !/^\d+$/.test(env.REPO_ID) || !/^\d+$/.test(env.RELEASE_ID)) return fail(503);
  try {
    if (!(await env.LIMITER.limit({ key: ip })).success) return fail(429);
    const data = await parse(request);
    if (!data) return fail(400);
    if (!await store(await seal(data, env), env, send)) return fail(503);
    // Do not expose a public membership lookup via different duplicate responses.
    return Response.json({ status: "received" }, { headers });
  } catch {
    return fail(503);
  }
}

export default { fetch: (request, env) => handle(request, env) };
