import page from "./site/draw.html";
import draw from "./site/draw.js";
import { eventAction } from "./event.mjs";
import desk from "../checkin/desk.html";
import deskLayout from "../checkin/desk.css";
import deskScript from "../checkin/desk.js";
import stage from "./site/draw-stage.js";
import download from "./site/download.js";
import layout from "./site/draw.css";
import styles from "../docs/styles.css";
import favicon from "../docs/assets/favicon.png";
import seal from "../docs/assets/fudan-seal.png";
import wordmark from "../docs/assets/fudan-wordmark.png";
import campus from "../docs/assets/campus.png";
import maximize from "../docs/assets/icons/Maximize-white.svg";
import minimize from "../docs/assets/icons/Minimize-white.svg";
import party from "../docs/assets/icons/PartyPopper-red.svg";
import save from "../docs/assets/icons/Download-red.svg";

// Bundle only the files used by the host. No public static-asset fallback.
const files = new Map([
  ["/", ["text/html; charset=utf-8", page]],
  ["/draw.html", ["text/html; charset=utf-8", page]],
  ["/draw.js", ["text/javascript; charset=utf-8", draw]],
  ["/checkin", ["text/html; charset=utf-8", desk]],
  ["/desk.js", ["text/javascript; charset=utf-8", deskScript]],
  ["/desk.css", ["text/css; charset=utf-8", deskLayout]],
  ["/draw-stage.js", ["text/javascript; charset=utf-8", stage]],
  ["/download.js", ["text/javascript; charset=utf-8", download]],
  ["/styles.css", ["text/css; charset=utf-8", styles]],
  ["/draw.css", ["text/css; charset=utf-8", layout]],
  ["/assets/favicon.png", ["image/png", favicon]],
  ["/assets/fudan-seal.png", ["image/png", seal]],
  ["/assets/fudan-wordmark.png", ["image/png", wordmark]],
  ["/assets/campus.png", ["image/png", campus]],
  ["/assets/icons/Maximize-white.svg", ["image/svg+xml", maximize]],
  ["/assets/icons/Minimize-white.svg", ["image/svg+xml", minimize]],
  ["/assets/icons/PartyPopper-red.svg", ["image/svg+xml", party]],
  ["/assets/icons/Download-red.svg", ["image/svg+xml", save]]
]);

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "Strict-Transport-Security": "max-age=31536000"
};
const common = new Set(["/styles.css", "/assets/favicon.png", "/assets/fudan-seal.png", "/assets/fudan-wordmark.png"]);
const staff = new Set(["/checkin", "/desk.css", "/desk.js", "/api/desk", "/api/confirm"]);
const actions = new Set(["/api/desk", "/api/confirm", "/api/roster", "/api/draw", "/api/withdraw", "/api/reset"]);

function accounts(secret) {
  const keys = JSON.parse(secret ?? "{}");
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) throw new Error("Invalid login configuration");
  return keys;
}

// Keys are 32 random bytes, never user-chosen passwords. Bind each digest to its login.
async function authorized(header, keys) {
  if (!header || header.length > 128 || !/^Basic [A-Za-z0-9+/]+=*$/i.test(header)) return false;
  let credential;
  try {
    credential = atob(header.slice(6));
  } catch {
    return false;
  }
  const match = /^([A-Za-z0-9_-]{1,32}):[A-Za-z0-9_-]{43}$/.exec(credential);
  if (!match || !Object.hasOwn(keys, match[1])) return false;
  const expected = keys[match[1]];
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected)) return false;
  const actual = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
  const bytes = Uint8Array.from(expected.match(/../g), x => parseInt(x, 16));
  return crypto.subtle.timingSafeEqual(actual, bytes);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol !== "https:") return new Response(null, { status: 403, headers });
    const path = url.pathname;
    const auth = request.headers.get("Authorization");
    const fail = status => new Response(null, { status, headers });
    let host, checkin;
    try {
      const hosts = accounts(env.HOST_KEYS);
      const desks = accounts(env.DESK_KEYS);
      if (!Object.keys(hosts).length && !Object.keys(desks).length) return fail(503);
      host = await authorized(auth, hosts);
      checkin = await authorized(auth, desks);
    } catch {
      return fail(503);
    }
    if (!host && !checkin) {
      return new Response(null, {
        status: 401, headers: { ...headers, "WWW-Authenticate": 'Basic realm="Fudan Xian Host"' }
      });
    }
    if (!common.has(path) && !(staff.has(path) ? checkin : host)) return fail(403);
    if (actions.has(path)) {
      if (request.method !== "POST") return fail(405);
      if (url.search || request.headers.get("Origin") !== url.origin ||
          request.headers.get("Content-Type") !== "application/json") return fail(403);
      const size = Number(request.headers.get("Content-Length"));
      if (!Number.isInteger(size) || size < 2 || size > 1024) return fail(413);
      let data;
      try {
        data = await request.json();
      } catch {
        return fail(400);
      }
      try {
        const { status, body } = await eventAction(env.EVENT_DB, path, data);
        if (status !== 200) return fail(status);
        if (path === "/api/roster") body.canCheckIn = checkin;
        return Response.json(body, { headers });
      } catch {
        return fail(503);
      }
    }
    if (!["GET", "HEAD"].includes(request.method)) return fail(405);
    const file = files.get(path);
    if (!file) return new Response(null, { status: 404, headers });
    return new Response(request.method === "HEAD" ? null : file[1], {
      headers: { ...headers, "Content-Type": file[0] }
    });
  }
};
