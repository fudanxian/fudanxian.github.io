export function validName(name) {
  return typeof name === "string" && name.length <= 40 && /^\p{L}[\p{L}\p{M} .·'’()（）-]*$/u.test(name)
    && !["姓名", "姓名或称呼", "联系方式", "手机号", "微信", "邮箱", "待核对称呼"].includes(name);
}

export const nameKey = name => name.normalize("NFKC").toLowerCase().replace(/\s/g, "");
export const validId = id => typeof id === "string" && /^guest-[a-f0-9]{64}$/.test(id);

// Winners keep the name announced in their round. Neither removals nor a new
// check-in under the same identity can put a winner back in the pool.
export function mergeRoster({ names: previous, rounds, withdrawn }, entries) {
  if (!Array.isArray(entries) || entries.length > 500) throw new Error("签到名单异常。");
  const won = rounds.flatMap(round => round.tickets);
  const blocked = new Set([...won, ...withdrawn]);
  const seen = new Set();
  const names = Object.fromEntries(won.map(id => [id, previous[id]]));
  const labels = new Set(won.map(id => nameKey(names[id])));
  const pool = [];
  for (const row of entries) {
    if (!validId(row.id) || !validName(row.name) || seen.has(row.id)) throw new Error("签到名单异常。");
    seen.add(row.id);
    if (blocked.has(row.id)) continue;
    const key = nameKey(row.name);
    if (labels.has(key)) throw new Error("上屏称呼与其他人重复，请在签到台核对。");
    labels.add(key);
    names[row.id] = row.name;
    pool.push(row.id);
  }
  if (pool.length + blocked.size > 500) throw new Error("本场人数超过 500 人，请核对。");
  return { pool, names, rounds, withdrawn };
}
