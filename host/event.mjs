import { validId, validName, nameKey, mergeRoster } from "./roster.mjs";

const prizes = ["幸运奖", "三等奖", "二等奖", "一等奖", "特等奖", "纪念奖"];
const version = value => Number.isSafeInteger(value) && value >= 0;
const only = (data, keys) => Object.keys(data).every(k => keys.includes(k));
const result = (status, body) => ({ status, body });

async function desk(db) {
  const { results } = await db.prepare(`SELECT id,person,hint,version,coalesce(name,'') AS name
    FROM guests ORDER BY rowid`).all();
  return result(200, { rows: results, updated: Date.now() });
}

async function confirm(db, data) {
  const { id, name, version: expected, confirmed } = data;
  if (!validId(id) || !version(expected) || confirmed !== true ||
      !only(data, ["id", "name", "version", "confirmed"])) return result(400);
  let change;
  if (name === null) {
    change = db.prepare(`UPDATE guests SET name=NULL,label=NULL,version=version+1
      WHERE id=? AND version=? AND name IS NOT NULL`).bind(id, expected);
  } else {
    if (typeof name !== "string") return result(400);
    const display = name.trim().normalize("NFC").replace(/ +/g, " ");
    if (!validName(display)) return result(400);
    const label = nameKey(display);
    // Each desk edits only its selected registration. Other arrivals need not wait.
    change = db.prepare(`UPDATE guests SET name=?,label=?,version=version+1
      WHERE id=? AND version=? AND name IS NULL
      AND NOT EXISTS (SELECT 1 FROM guests WHERE label=?)
      AND NOT EXISTS (SELECT 1 FROM winners WHERE label=? AND id<>?)
      AND (SELECT count(*) FROM (
        SELECT id FROM guests WHERE name IS NOT NULL OR withdrawn=1 UNION SELECT id FROM winners
      ) WHERE id<>?) < 500`).bind(display, label, id, expected, label, label, id, id);
  }
  if (!(await change.run()).meta.changes) return result(409);
  return desk(db);
}

async function snapshot(db) {
  const [event, entries, winners] = await db.batch([
    db.prepare("SELECT revision,rehearsal FROM event WHERE day='2027-01-10'"),
    db.prepare("SELECT id,name,withdrawn FROM guests WHERE name IS NOT NULL OR withdrawn=1 ORDER BY id"),
    db.prepare("SELECT id,name,round,prize,request_id FROM winners ORDER BY round,position")
  ]);
  const { revision, rehearsal } = event.results[0];
  const names = {};
  const rounds = [];
  for (const row of winners.results) {
    if (!validId(row.id) || !validName(row.name)) throw new Error("Invalid record");
    names[row.id] = row.name;
    if (row.round > rounds.length) rounds.push({ prize: row.prize, requestId: row.request_id, tickets: [] });
    rounds[row.round - 1].tickets.push(row.id);
  }
  const withdrawn = entries.results.filter(row => row.withdrawn).map(row => row.id);
  const roster = mergeRoster({ names, rounds, withdrawn }, entries.results.filter(row => row.name));
  return { ...roster, revision, rehearsal: rehearsal === 1 };
}

// Reject the incomplete tail of the 32-bit range for uniform sampling.
function randomIndex(size) {
  const limit = Math.floor(2 ** 32 / size) * size;
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);
  return sample[0] % size;
}

async function draw(db, data) {
  const { revision, count, prize, requestId } = data;
  if (!only(data, ["revision", "count", "prize", "requestId"]) || !prizes.includes(prize) ||
      !Number.isInteger(count) || count < 1 || count > 10 || typeof requestId !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId)) return result(400);
  const state = await snapshot(db);
  if (state.rounds.some(row => row.requestId === requestId)) return result(200, state);
  if (state.revision !== revision || state.pool.length < count) return result(409);
  // The nonce belongs to this invocation, not the caller. A losing batch
  // cannot append winners even if both requests used the same idempotency key.
  const op = crypto.randomUUID();
  const batch = [db.prepare(`UPDATE event SET operation=?,revision=revision+1
    WHERE revision=? AND NOT EXISTS (SELECT 1 FROM winners WHERE request_id=?)`).bind(op, revision, requestId)];
  for (let i = 0; i < count; i++) {
    const [id] = state.pool.splice(randomIndex(state.pool.length), 1);
    const name = state.names[id];
    batch.push(db.prepare(`INSERT INTO winners(id,name,label,round,prize,position,request_id)
      SELECT ?,?,?,?,?,?,? FROM event WHERE operation=?`)
      .bind(id, name, nameKey(name), state.rounds.length + 1, prize, i, requestId, op));
  }
  await db.batch(batch);
  const next = await snapshot(db);
  return next.rounds.some(row => row.requestId === requestId) ? result(200, next) : result(409);
}

export async function eventAction(db, path, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return result(400);
  if (path === "/api/desk") return desk(db);
  if (path === "/api/confirm") return confirm(db, data);
  if (path === "/api/roster") return result(200, await snapshot(db));
  if (!version(data.revision)) return result(400);
  if (path === "/api/draw") return draw(db, data);
  if (path === "/api/withdraw" && validId(data.id)) {
    const updated = await db.prepare(`UPDATE guests SET withdrawn=1 WHERE id=? AND name IS NOT NULL
      AND withdrawn=0 AND NOT EXISTS (SELECT 1 FROM winners WHERE id=?)
      AND EXISTS (SELECT 1 FROM event WHERE revision=?)`).bind(data.id, data.id, data.revision).run();
    if (!updated.meta.changes) return result(409);
    return result(200, await snapshot(db));
  }
  if (path === "/api/reset" && data.confirmed === true) {
    const op = crypto.randomUUID();
    const [gate] = await db.batch([
      db.prepare(`UPDATE event SET operation=?,revision=revision+1
        WHERE rehearsal=1 AND revision=? RETURNING revision`).bind(op, data.revision),
      db.prepare("DELETE FROM winners WHERE EXISTS (SELECT 1 FROM event WHERE operation=?)").bind(op),
      db.prepare("UPDATE guests SET withdrawn=0 WHERE withdrawn=1 AND EXISTS (SELECT 1 FROM event WHERE operation=?)").bind(op)
    ]);
    if (!gate.results.length) return result(409);
    return result(200, await snapshot(db));
  }
  return result(400);
}
