import page from "./site/draw.html";
import draw from "./site/draw.js";
import roster from "./site/roster.js";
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
  ["/roster.js", ["text/javascript; charset=utf-8", roster]],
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
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "Strict-Transport-Security": "max-age=31536000"
};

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
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
    }
    let keys;
    try {
      keys = JSON.parse(env.HOST_KEYS);
    } catch {
      return new Response(null, { status: 503, headers });
    }
    if (!keys || typeof keys !== "object" || Array.isArray(keys) || !Object.keys(keys).length) {
      return new Response(null, { status: 503, headers });
    }
    if (!await authorized(request.headers.get("Authorization"), keys)) {
      return new Response(null, {
        status: 401, headers: { ...headers, "WWW-Authenticate": 'Basic realm="Fudan Xian Host"' }
      });
    }
    const file = files.get(url.pathname);
    if (!file) return new Response(null, { status: 404, headers });
    return new Response(request.method === "HEAD" ? null : file[1], {
      headers: { ...headers, "Content-Type": file[0] }
    });
  }
};
