"use strict";

const byId = id => document.getElementById(id);
const stage = byId("live");
const input = byId("tickets");
const error = byId("error");
const controls = byId("controls");
const dialog = document.querySelector("dialog");
const amount = byId("amount");
const prize = byId("prize");
const storageKey = "carnival:2027-01-10:draw";
const ticketPattern = /^FD-(?!0000)\d{4}$/;
const entryNote = byId("entry-note").textContent;
const initialPlaceholder = input.placeholder;
let state = { pool: [], rounds: [], names: {} };
let pastedNames = null;

function validName(name) {
  return typeof name === "string" && name.length <= 40 && /^\p{L}[\p{L}\p{M} .·'’()（）-]*$/u.test(name)
    && !["姓名", "姓名或称呼", "联系方式", "手机号", "微信", "邮箱"].includes(name);
}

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
    const key = name.normalize("NFKC").toLowerCase().replace(/\s/g, "");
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

// Reject the incomplete tail of the 32-bit range so every index is equally likely.
function randomIndex(size) {
  const limit = Math.floor(2 ** 32 / size) * size;
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);
  return sample[0] % size;
}

function render() {
  const { pool, rounds, names } = state;
  const last = rounds.at(-1);
  const totalWon = rounds.reduce((sum, round) => sum + round.tickets.length, 0);
  const active = pool.length > 0 || totalWon > 0;
  byId("entry").hidden = active && !!names;
  byId("records").hidden = !active;
  byId("entry-note").textContent = names ? entryNote
    : "本场是旧版记录。请按原名单粘贴姓名和抽奖号两列，核对后恢复原轮次，不会重新抽奖。";
  byId("empty").hidden = !!last || !names;
  byId("export").disabled = !last || !names;
  byId("withdraw").hidden = controls.hidden = !pool.length || !names;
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
  byId("winners").replaceChildren(...(last?.tickets ?? []).map(id => {
    const winner = document.createElement("strong");
    winner.textContent = names[id];
    if (names[id].length > 5) winner.classList.add("long-name");
    return winner;
  }));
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
function commit(next) {
  try {
    if (!next.pool.length && !next.rounds.length) sessionStorage.removeItem(storageKey);
    else sessionStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    error.textContent = "无法保存本场状态，操作未生效。请检查浏览器存储权限。";
    return;
  }
  state = next;
  error.textContent = input.value = "";
  clearPaste();
  render();
}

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
  try {
    const names = pastedNames ?? readNames(input.value);
    const pool = Object.keys(names);
    if (!state.names) {
      const original = allTickets(state);
      if (pool.length !== original.length || original.some(id => !Object.hasOwn(names, id))) {
        throw new Error("名单与原场次不一致，请核对后重新粘贴，原记录已保留。");
      }
    }
    confirmAction(`确认 ${pool.length} 人的名单？`, "请确认每人只登记一次、已获抽奖资格，并同意中奖时在现场公布姓名或称呼。", () => {
      commit(state.names ? { pool, rounds: [], names } : { ...state, names });
    });
  } catch (problem) {
    error.textContent = problem.message;
  }
});

controls.addEventListener("submit", event => {
  event.preventDefault();
  const count = amount.valueAsNumber;
  const label = prize.value;
  if (!state.names || !Number.isInteger(count) || count < 1 || count > Math.min(10, state.pool.length)) return;
  confirmAction(`抽取${label} ${count} 人？`, "中奖者将不再参加后续抽奖，本轮不可撤销。", () => {
    const pool = [...state.pool];
    const tickets = [];
    try {
      while (tickets.length < count) tickets.push(pool.splice(randomIndex(pool.length), 1)[0]);
    } catch {
      error.textContent = "随机数不可用，本轮未开奖。";
      return;
    }
    const round = { prize: label, tickets };
    commit({ ...state, pool, rounds: [...state.rounds, round] });
    stage.scrollIntoView();
  });
});

byId("excluded").onchange = event => { byId("remove").disabled = !event.target.value; };
byId("remove").onclick = () => {
  const ticket = byId("excluded").value;
  if (!ticket) return;
  confirmAction(`移除${state.names[ticket]}？`, "此人不再参加本场抽奖。", () => {
    const names = { ...state.names };
    delete names[ticket];
    commit({ ...state, names, pool: state.pool.filter(t => t !== ticket) });
  });
};
byId("reset").onclick = () => {
  confirmAction("清空本场？", "当前标签页的名单和中奖记录将全部清除，无法恢复。请先导出所需记录。", () => {
    commit({ pool: [], rounds: [], names: {} });
  });
};
byId("export").onclick = () => {
  const lines = state.rounds.map((r, i) => `第 ${i + 1} 轮　${r.prize}　${r.tickets.map(id => state.names[id]).join("　")}`);
  downloadText("2027-01-10嘉年华中奖记录.txt", ["2027 年度嘉年华 · 本机中奖记录", ...lines]);
};

const fullscreen = byId("fullscreen");
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.requestFullscreen();
  } catch {
    error.textContent = "浏览器无法切换全屏，仍可在当前页面抽奖。";
  }
};
document.addEventListener("fullscreenchange", () => {
  const on = !!document.fullscreenElement;
  fullscreen.title = on ? "退出全屏" : "全屏展示";
  fullscreen.setAttribute("aria-label", fullscreen.title);
  fullscreen.querySelector("img").src = `./assets/icons/${on ? "Minimize" : "Maximize"}-white.svg`;
});

// A back/forward cached page may predate the latest round in this same tab.
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});

try {
  const saved = sessionStorage.getItem(storageKey);
  if (saved) {
    const { pool, rounds, names } = JSON.parse(saved);
    const all = allTickets({ pool, rounds });
    const labels = Array.from(prize.options, option => option.value);
    if (!Array.isArray(pool) || !Array.isArray(rounds) || !all.length || all.length > 500 ||
        all.some(t => typeof t !== "string" || !(ticketPattern.test(t) || (names && /^row-\d+$/.test(t)))) ||
        new Set(all).size !== all.length ||
        (names !== undefined && (!names || typeof names !== "object" || Array.isArray(names) ||
          Object.keys(names).length !== all.length || all.some(id => !validName(names[id])))) ||
        rounds.some(r => !labels.includes(r.prize) || !Array.isArray(r.tickets) || !r.tickets.length || r.tickets.length > 10)) {
      throw new Error("Invalid draw");
    }
    state = { pool, rounds, names };
  }
  render();
} catch {
  byId("entry").hidden = true;
  error.textContent = "无法读取本场记录，已暂停抽奖。请保留本页并核对已导出的记录。";
}
