import { base64, decode } from "./registration.mjs";

const bytes = new TextEncoder();

export async function guestId(id) {
  const hash = await crypto.subtle.digest("SHA-256", bytes.encode(`draw-2027:${id}`));
  return "guest-" + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

export function deskFields({ record, identity }, receivedAt) {
  if (record.attend !== "on" || record.draw !== "yes") return null;
  const hint = record.channel === "手机" ? `手机尾号 ${identity.slice(-4)}`
    : `${record.channel}登记 · ${new Date(receivedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`;
  const compact = value => value.normalize("NFKC").toLowerCase().replace(/[\s()+-]/g, "");
  const normalized = compact(record.person);
  const contact = compact(identity.slice(record.channel.length + 1));
  const person = /@|\p{N}{5}/u.test(normalized) || (contact && normalized.includes(contact))
    ? "待核对称呼" : record.person;
  return { person, hint };
}

// This key can open only the temporary desk projection, never the full archive.
export function syncKey(env) {
  const key = decode(env.SYNC_KEY);
  if (key.length !== 32 || env.SYNC_KEY === env.INDEX_KEY) throw new Error("Invalid sync key");
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function cipher(id, iv) {
  return { name: "AES-GCM", iv, additionalData: bytes.encode(`desk-2027:${id}`) };
}

export async function deskPacket(data, { id, receivedAt }, key) {
  const fields = deskFields(data, receivedAt);
  if (!fields) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(cipher(id, iv), key, bytes.encode(JSON.stringify(fields)));
  return JSON.stringify({ iv: base64(iv), ciphertext: base64(ciphertext) });
}

export async function deliver(env, { id, desk_packet }, key) {
  const { iv, ciphertext } = JSON.parse(desk_packet);
  const data = await crypto.subtle.decrypt(cipher(id, decode(iv)), key, decode(ciphertext));
  const { person, hint } = JSON.parse(new TextDecoder().decode(data));
  const guest = await guestId(id);
  const db = env.EVENT_DB;
  // A lost acknowledgement can repeat delivery, never reset check-in or a withdrawal.
  const [, saved] = await db.batch([
    db.prepare(`INSERT INTO guests(id,person,hint)
      SELECT ?,?,? FROM event WHERE day='2027-01-10' AND rehearsal=0
      ON CONFLICT(id) DO NOTHING`).bind(guest, person, hint),
    db.prepare(`SELECT 1 FROM guests, event WHERE day='2027-01-10' AND rehearsal=0
      AND id=? AND person=? AND hint=?`).bind(guest, person, hint)
  ]);
  if (!saved.results.length) throw new Error("Desk delivery not confirmed");
  await env.ALUMNI_DB.prepare(`UPDATE registrations SET desk_packet=NULL
    WHERE id=? AND desk_packet=?`).bind(id, desk_packet).run();
}
