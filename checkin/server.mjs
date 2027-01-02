import { createPrivateKey, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { Desk } from "./desk.mjs";
import { candidate, createReader } from "./inbox.mjs";

const address = "127.0.0.1:8918";
const files = new Map([
  ["/", ["text/html; charset=utf-8", "desk.html"]],
  ["/desk.css", ["text/css", "desk.css"]],
  ["/desk.js", ["text/javascript", "desk.js"]],
  ["/styles.css", ["text/css", "../docs/styles.css"]],
  ["/seal.png", ["image/png", "../docs/assets/fudan-seal.png"]],
  ["/wordmark.png", ["image/png", "../docs/assets/fudan-wordmark.png"]]
]);

export function createDeskServer({ read, code, hostOrigin }) {
  const desk = new Desk(read);
  if (!code || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$|^https:\/\/127\.0\.0\.1:8917$/.test(hostOrigin)) {
    throw new Error("Invalid configuration");
  }
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    const fail = status => res.writeHead(status).end();
    if (req.headers.host !== address) return fail(403);
    try {
      if (req.method === "GET" && files.has(req.url)) {
        const [type, file] = files.get(req.url);
        res.setHeader("Content-Type", type);
        return res.end(readFileSync(new URL(file, import.meta.url)));
      }
      if (req.method !== "POST" || req.headers.origin !== `http://${address}` ||
          req.headers.authorization !== `Bearer ${code}` || req.headers["content-type"] !== "application/json") {
        return fail(403);
      }
      if (!/^\d+$/.test(req.headers["content-length"]) || Number(req.headers["content-length"]) > 1024) return fail(413);
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) body += chunk;
      let data;
      switch (req.url) {
        case "/view": data = { ...desk.view(), hostOrigin }; break;
        case "/refresh": data = await desk.refresh(); break;
        case "/confirm": data = desk.confirm(JSON.parse(body)); break;
        case "/roster": data = desk.roster(); break;
        default: return fail(404);
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(data));
    } catch {
      fail(req.url === "/confirm" ? 409 : 503);
    }
  });
}

function demo() {
  const people = ["测试甲", "测试乙", "测试丙", "测试甲", "测试丁", "测试戊"];
  return people.map((person, i) => candidate(`demo-${i}`, "demo", {
    receivedAt: "2027-01-01T00:00:00Z",
    record: { person, affiliation: i === 1 ? "no" : "yes", channel: "手机", contact: `1234567890${i}`,
      ...i === 5 ? {} : { attend: "on", draw: i === 4 ? "no" : "yes", role: i === 1 ? "特邀嘉宾" : "校友" } }
  })).filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const preview = process.argv[2] === "--demo";
    const { HOST_ORIGIN, INBOX_PASSPHRASE } = process.env;
    if (!preview && (!process.stdout.isTTY || !INBOX_PASSPHRASE || !HOST_ORIGIN?.endsWith(".workers.dev"))) {
      throw new Error();
    }
    const code = preview ? "demo" : randomBytes(12).toString("hex");
    const read = preview ? demo : createReader(process.env, createPrivateKey({
      key: readFileSync(process.argv[2]), passphrase: INBOX_PASSPHRASE
    }));
    const server = createDeskServer({ read, code, hostOrigin: preview ? "https://127.0.0.1:8917" : HOST_ORIGIN });
    server.on("error", () => { console.error("签到台启动失败，请检查本机端口。"); process.exitCode = 1; });
    server.listen(8918, "127.0.0.1", () => {
      process.stdout.write(`本机签到台已启动${preview ? "（虚构演示）" : ""}。本次临时签到口令：${code}\n`);
    });
  } catch {
    console.error("签到台未启动。请核对受控终端、只读收件配置、主持人站点和保管密钥。");
    process.exitCode = 1;
  }
}
