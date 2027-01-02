import { validName, nameKey, validId, mergeRoster } from "./roster.js";

const input = byId("tickets");
const dialog = document.querySelector("dialog");
const storageKey = "carnival:2027-01-10:draw";
const ticketPattern = /^FD-(?!0000)\d{4}$/;
const deskOrigin = "http://127.0.0.1:8918";
const initialPlaceholder = input.placeholder;
const emptyState = () => ({ pool: [], rounds: [], names: {}, withdrawn: [] });
let state = emptyState();
let pastedNames = null;
let desk, revision;
let connected = false;
let syncing = false;
let paused = true;

function readNames(text) {
  const rows = text.split(/\r\n?|\n/).filter(row => row.trim());
  if (!rows.length || rows.length > 500) throw new Error("请提供 1 至 500 人的名单，每人一行。");
  const names = {};
  const seen = new Set();
  for (const [i, row] of rows.entries()) {
    const columns = row.split("\t").map(s => s.trim());
    let id = `row-${i + 1}`;
    if (columns.length === 2) {
      const index = columns.findIndex(s => ticketPattern.test(s.toUpperCase()));
      if (index !== -1) id = columns.splice(index, 1)[0].toUpperCase();
    }
    const name = columns[0].normalize("NFC").replace(/ +/g, " ");
    if (columns.length !== 1 || !validName(name)) {
      throw new Error(`第 ${i + 1} 行有误，请只粘贴姓名或称呼，不含表头、联系方式或其他资料。`);
    }
    const key = nameKey(name);
    if (seen.has(key)) throw new Error(`第 ${i + 1} 行重名。请核对重复登记，同名者请使用本人确认的不同称呼。`);
    if (Object.hasOwn(names, id)) throw new Error(`第 ${i + 1} 行登记重复，请核对名单。`);
    seen.add(key);
    names[id] = name;
  }
  return names;
}

function allTickets({ pool, rounds }) {
  return [...pool, ...rounds.flatMap(r => r.tickets)];
}

function clearPaste() {
  pastedNames = null;
  input.placeholder = initialPlaceholder;
  byId("roster-size").textContent = "每人一行，最多 500 人";
}

function render() {
  const { pool, rounds, names } = state;
  const last = rounds.at(-1);
  const totalWon = rounds.reduce((sum, round) => sum + round.tickets.length, 0);
  const legacy = !state.withdrawn;
  const active = pool.length > 0 || totalWon > 0 || !!state.withdrawn?.length;
  byId("entry").hidden = !!names;
  byId("checkin").hidden = legacy;
  byId("legacy").hidden = !legacy;
  byId("records").hidden = !active;
  byId("empty").hidden = !!last || !names;
  byId("export").disabled = !last || !names;
  byId("withdraw").hidden = controls.hidden = !pool.length || legacy;
  updateControls();
  amount.max = Math.min(10, pool.length);
  amount.value = Math.min(Number(amount.max), Number(amount.value) || 1) || 1;
  byId("counts").textContent = active
    ? `本机场次　·　待抽 ${pool.length} 人　·　已中奖 ${totalWon} 人`
    : "本机独立场次 · 以现场主持人公布为准";
  if (!names) {
    byId("headline").textContent = "待核对姓名";
    return;
  }
  byId("headline").textContent = last ? `第 ${rounds.length} 轮 · ${last.prize}` : active ? "准备开奖" : "现场抽奖";
  byId("winners").replaceChildren(...(last?.tickets ?? []).map(id => winnerName(names[id])));
  byId("history").replaceChildren(...rounds.map((round, i) => {
    const row = document.createElement("li");
    const title = document.createElement("b");
    title.textContent = `第 ${i + 1} 轮 · ${round.prize}`;
    const list = document.createElement("div");
    for (const id of round.tickets) {
      const winner = document.createElement("span");
      winner.textContent = names[id];
      list.append(winner);
    }
    row.append(title, list);
    return row;
  }).reverse());
  const remaining = [...pool].sort((a, b) => names[a].localeCompare(names[b], "zh-CN"));
  byId("excluded").replaceChildren(new Option("选择人员", ""), ...remaining.map(id => new Option(names[id], id)));
  byId("remove").disabled = true;
}

// Commit before revealing a result. A failed write must leave the pool untouched.
function commit(next, display = render) {
  try {
    if (!next.pool.length && !next.rounds.length && !next.withdrawn?.length) sessionStorage.removeItem(storageKey);
    else sessionStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    error.textContent = "无法保存本场状态，操作未生效。请检查浏览器存储权限。";
    return false;
  }
  state = next;
  error.textContent = input.value = "";
  clearPaste();
  display();
  return true;
}

function updateControls() {
  if (connected) {
    byId("connection").textContent = `已连接　·　待抽 ${state.pool.length} 人　·　已移出 ${state.withdrawn.length} 人`;
  }
  byId("start").disabled = !connected || syncing;
  byId("sync").disabled = !desk || desk.closed || syncing;
  byId("checkin").inert = !reveal.hidden || syncing;
  byId("records").inert = !reveal.hidden || syncing;
}

function disconnect(message) {
  connected = false;
  byId("connection").textContent = message;
  updateControls();
}

function snapshot() {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => { port1.close(); reject(); }, 5000);
    port1.onmessage = event => {
      clearTimeout(timer);
      port1.close();
      if (event.data === null) reject();
      else resolve(event.data);
    };
    desk.postMessage({ type: "checkin-read" }, deskOrigin, [port2]);
  });
}

// Re-read the live desk on every confirmation, including in fullscreen.
// A change while the dialog was open requires a new draw confirmation.
async function sync(draw) {
  if (paused || !state.withdrawn || syncing || !reveal.hidden || dialog.open) return;
  if (!desk || desk.closed) return disconnect("签到台已断开，请重新连接。");
  syncing = true;
  updateControls();
  try {
    const next = mergeRoster(state, await snapshot());
    const changed = JSON.stringify(next.pool) !== JSON.stringify(state.pool) ||
      next.pool.some(id => next.names[id] !== state.names[id]);
    if (changed && !commit(next)) return disconnect("保存失败，已暂停开奖。");
    connected = true;
    if (draw && changed) error.textContent = "签到名单有变动，请核对人数并重新确认开奖。";
    else if (draw) draw();
    else error.textContent = "";
  } catch (problem) {
    disconnect("签到名单未更新，已暂停开奖。");
    error.textContent = problem?.message || "请检查签到台连接并刷新名单。";
  } finally {
    syncing = false;
    updateControls();
  }
}

byId("open-desk").onclick = () => {
  if (desk && !desk.closed) return desk.focus();
  desk = window.open(deskOrigin + "/", "_blank");
  revision = undefined;
  disconnect(desk ? "等待负责人进入签到台" : "无法打开签到台，请检查浏览器弹窗设置。");
};
byId("sync").onclick = () => sync();
window.addEventListener("message", event => {
  if (paused || !state.withdrawn || event.origin !== deskOrigin || event.data?.type !== "checkin-status" ||
      !event.source || event.source.opener !== window || (desk && !desk.closed && event.source !== desk)) return;
  desk = event.source;
  if (!event.data.ready) return disconnect("签到台正在更新或不可用，已暂停开奖。");
  if (!syncing && reveal.hidden && !dialog.open && revision !== event.data.revision) {
    revision = event.data.revision;
    sync();
  }
});
setInterval(() => {
  if (connected && desk?.closed) disconnect("签到台已断开，请重新连接。");
}, 1500);

function confirmAction(question, detail, action) {
  byId("question").textContent = question;
  byId("detail").textContent = detail;
  byId("confirm").onclick = () => {
    dialog.close();
    action();
  };
  dialog.showModal();
}

byId("cancel").onclick = () => dialog.close();
dialog.addEventListener("close", () => { byId("confirm").onclick = null; });

// Keep the full clipboard roster off the projection screen, even during import.
input.addEventListener("paste", event => {
  event.preventDefault();
  input.value = "";
  clearPaste();
  try {
    pastedNames = readNames(event.clipboardData.getData("text/plain"));
    input.placeholder = "名单已隐藏";
    byId("roster-size").textContent = `待导入 ${Object.keys(pastedNames).length} 人`;
    error.textContent = "";
  } catch (problem) {
    error.textContent = problem.message;
  }
});
input.addEventListener("drop", event => event.preventDefault());
input.addEventListener("input", () => {
  clearPaste();
  error.textContent = "";
  if (/[@＠]|\p{N}/u.test(input.value)) {
    input.value = "";
    error.textContent = "仅限姓名或称呼，请勿填写编号或联系方式。";
  }
});

byId("entry").addEventListener("submit", event => {
  event.preventDefault();
  if (state.names || paused) return;
  try {
    const names = pastedNames ?? readNames(input.value);
    const pool = Object.keys(names);
    const original = allTickets(state);
    if (pool.length !== original.length || original.some(id => !Object.hasOwn(names, id))) {
      throw new Error("名单与原场次不一致，请核对后重新粘贴，原记录已保留。");
    }
    confirmAction(`恢复 ${pool.length} 人的旧记录？`, "仅供核对与导出，不会重新抽奖。", () => {
      commit({ ...state, names });
    });
  } catch (problem) {
    error.textContent = problem.message;
  }
});

controls.addEventListener("submit", event => {
  event.preventDefault();
  const count = amount.valueAsNumber;
  const label = prize.value;
  if (!connected || syncing || !reveal.hidden || !Number.isInteger(count) || count < 1 || count > Math.min(10, state.pool.length)) return;
  confirmAction(`抽取${label} ${count} 人？`, "中奖者将不再参加后续抽奖，本轮不可撤销。", () => sync(() => {
    const pool = [...state.pool];
    const tickets = [];
    try {
      while (tickets.length < count) tickets.push(pool.splice(randomIndex(pool.length), 1)[0]);
    } catch {
      error.textContent = "随机数不可用，本轮未开奖。";
      return;
    }
    const round = { prize: label, tickets };
    commit({ ...state, pool, rounds: [...state.rounds, round] }, () => {
      playDraw(`第 ${state.rounds.length} 轮 · ${label}`, tickets.map(id => state.names[id]), render);
    });
  }));
});

byId("excluded").onchange = event => { byId("remove").disabled = !event.target.value; };
byId("remove").onclick = () => {
  const ticket = byId("excluded").value;
  if (!state.withdrawn || !state.pool.includes(ticket) || syncing || !reveal.hidden) return;
  confirmAction(`移除${state.names[ticket]}？`, "此人不再参加本场抽奖。", () => {
    const names = { ...state.names };
    delete names[ticket];
    if (commit({ ...state, names, pool: state.pool.filter(t => t !== ticket), withdrawn: [...state.withdrawn, ticket] })) sync();
  });
};
byId("reset").onclick = () => {
  confirmAction("清空本场？", "当前标签页的名单和中奖记录将全部清除，无法恢复。请先导出所需记录。", () => {
    if (commit(emptyState())) {
      revision = undefined;
      desk?.close();
      desk = undefined;
      disconnect("本场已清空。签到台的签到记录仍保留至本机服务关闭。");
    }
  });
};
byId("export").onclick = () => {
  const lines = state.rounds.map((r, i) => `第 ${i + 1} 轮　${r.prize}　${r.tickets.map(id => state.names[id]).join("　")}`);
  downloadText("2027-01-10嘉年华中奖记录.txt", ["2027 年度嘉年华 · 本机中奖记录", ...lines]);
};

// A back/forward cached page may predate the latest round in this same tab.
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});

function restore() {
  const saved = sessionStorage.getItem(storageKey);
  if (saved) {
    const { pool, rounds, names, withdrawn } = JSON.parse(saved);
    const all = allTickets({ pool, rounds });
    const legacy = withdrawn === undefined;
    const identities = [...all, ...(withdrawn ?? [])];
    const labels = Array.from(prize.options, option => option.value);
    if (!Array.isArray(pool) || !Array.isArray(rounds) || !identities.length || identities.length > 500 ||
        (legacy ? all.some(t => typeof t !== "string" || !(ticketPattern.test(t) || (names && /^row-\d+$/.test(t))))
          : !Array.isArray(withdrawn) || !names || !identities.every(validId)) ||
        new Set(identities).size !== identities.length ||
        (names !== undefined && (!names || typeof names !== "object" || Array.isArray(names) ||
          Object.keys(names).length !== all.length || all.some(id => !validName(names[id])))) ||
        rounds.some(r => !labels.includes(r.prize) || !Array.isArray(r.tickets) || !r.tickets.length || r.tickets.length > 10)) {
      throw new Error("Invalid draw");
    }
    state = { pool, rounds, names, withdrawn };
  }
  render();
  paused = false;
}

function pauseDraw() {
  byId("entry").hidden = true;
  byId("checkin").hidden = true;
  error.textContent = "无法独占或读取本场记录，已暂停抽奖。请保留本页并核对已导出的记录。";
}

// A second tab has a separate sessionStorage and must not start a parallel draw.
if (!navigator.locks) pauseDraw();
else navigator.locks.request(storageKey, { ifAvailable: true }, async lock => {
  if (!lock) {
    error.textContent = "本浏览器已有主持人页面，请回到原标签页继续抽奖。";
    return;
  }
  restore();
  await new Promise(resolve => window.addEventListener("pagehide", resolve, { once: true }));
}).catch(pauseDraw);
