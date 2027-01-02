const bytes = new TextEncoder();
async function sha256(data) {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

export async function guestId(name) {
  return "guest-" + await sha256(bytes.encode(`draw-2027:${name}`));
}

export function deskFields({ record, identity }, receivedAt) {
  if (record.attend !== "on" || record.draw !== "yes") return null;
  const hint = record.channel === "手机" ? `手机尾号 ${identity.slice(-4)}`
    : `${record.channel}登记 · ${new Date(receivedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`;
  const normalized = record.person.normalize("NFKC").toLowerCase().replace(/[\s()+-]/g, "");
  const person = /@|\p{N}{5}/u.test(normalized) || normalized.includes(identity.slice(record.channel.length + 1))
    ? "待核对称呼" : record.person;
  return { person, hint };
}

// Stage each attempt separately. Only the exact envelope accepted by the
// private inbox may populate the roster, even after a lost upload response.
export async function stage(db, data, { name, body }) {
  const id = await guestId(name);
  const fields = deskFields(data, Date.now());
  const digest = "sha256:" + await sha256(body);
  if (fields) {
    await db.prepare("INSERT INTO pending(digest,id,person,hint) VALUES (?,?,?,?)")
      .bind(digest, id, fields.person, fields.hint).run();
  }
  return { id, digest };
}

export async function publish(db, id, digest) {
  if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error("Unverified receipt");
  await db.batch([
    db.prepare(`INSERT INTO guests(id,person,hint)
      SELECT id,person,hint FROM pending WHERE id=? AND digest=?
      ON CONFLICT(id) DO NOTHING`).bind(id, digest),
    db.prepare("DELETE FROM pending WHERE id=?").bind(id)
  ]);
}
