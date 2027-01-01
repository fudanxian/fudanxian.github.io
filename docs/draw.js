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
let state = { pool: [], rounds: [] };

function readTickets(text) {
  const tickets = text.trim().toUpperCase().split(/[\s,，、;；]+/);
  if (tickets.some(t => !ticketPattern.test(t))) throw new Error("请只提供 FD-0001 至 FD-9999 格式的抽奖号码。");
  if (tickets.length > 500) throw new Error("号码超过 500 个，请核对本场人数。");
  if (new Set(tickets).size !== tickets.length) throw new Error("号码重复，请核对预录表后重新导入。");
  return tickets;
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
  const { pool, rounds } = state;
  const last = rounds.at(-1);
  const totalWon = rounds.reduce((sum, round) => sum + round.tickets.length, 0);
  const active = pool.length > 0 || totalWon > 0;
  byId("entry").hidden = active;
  byId("records").hidden = !active;
  byId("empty").hidden = !!last;
  byId("export").disabled = !last;
  byId("withdraw").hidden = controls.hidden = !pool.length;
  amount.max = Math.min(10, pool.length);
  amount.value = Math.min(Number(amount.max), Number(amount.value) || 1) || 1;
  byId("counts").textContent = active
    ? `本机场次　·　待抽 ${pool.length} 人　·　已中奖 ${totalWon} 人`
    : "本机独立场次 · 以现场主持人公布为准";
  byId("headline").textContent = last ? `第 ${rounds.length} 轮 · ${last.prize}` : active ? "准备开奖" : "现场抽奖";
  byId("winners").replaceChildren(...(last?.tickets ?? []).map(ticket => {
    const number = document.createElement("strong");
    number.textContent = ticket;
    return number;
  }));
  byId("history").replaceChildren(...rounds.map((round, i) => {
    const row = document.createElement("li");
    const title = document.createElement("b");
    title.textContent = `第 ${i + 1} 轮 · ${round.prize}`;
    const list = document.createElement("div");
    for (const ticket of round.tickets) {
      const number = document.createElement("span");
      number.textContent = ticket;
      list.append(number);
    }
    row.append(title, list);
    return row;
  }).reverse());
  byId("excluded").replaceChildren(...[...pool].sort().map(t => new Option(t, t)));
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

// Check the clipboard before any pasted text can appear on a projection screen.
input.addEventListener("paste", event => {
  event.preventDefault();
  try {
    const text = event.clipboardData.getData("text/plain");
    input.value = readTickets(text).join("\n");
    error.textContent = "";
  } catch (problem) {
    input.value = "";
    error.textContent = problem.message;
  }
});
input.addEventListener("drop", event => event.preventDefault());
input.addEventListener("input", () => {
  error.textContent = "";
  if (/[^fd0-9\s,，、;；-]|\d{5}/i.test(input.value)) {
    input.value = "";
    error.textContent = "仅接受抽奖号码，请勿填写个人资料。";
  }
});

byId("entry").addEventListener("submit", event => {
  event.preventDefault();
  try {
    const pool = readTickets(input.value);
    confirmAction(`导入 ${pool.length} 个号码？`, "请核对人数。仅限本人自愿参加且签到、资格均已核定的号码。", () => {
      commit({ pool, rounds: [] });
    });
  } catch (problem) {
    error.textContent = problem.message;
  }
});

controls.addEventListener("submit", event => {
  event.preventDefault();
  const count = amount.valueAsNumber;
  const label = prize.value;
  if (!Number.isInteger(count) || count < 1 || count > Math.min(10, state.pool.length)) return;
  confirmAction(`抽取${label} ${count} 人？`, "中奖号码将退出后续抽奖，本轮不可撤销。", () => {
    const pool = [...state.pool];
    const tickets = [];
    try {
      while (tickets.length < count) tickets.push(pool.splice(randomIndex(pool.length), 1)[0]);
    } catch {
      error.textContent = "随机数不可用，本轮未开奖。";
      return;
    }
    const round = { prize: label, tickets };
    commit({ pool, rounds: [...state.rounds, round] });
    stage.scrollIntoView();
  });
});

byId("remove").onclick = () => {
  const ticket = byId("excluded").value;
  if (!ticket) return;
  confirmAction(`移除 ${ticket}？`, "该号码不再参加本场抽奖。", () => {
    commit({ ...state, pool: state.pool.filter(t => t !== ticket) });
  });
};
byId("reset").onclick = () => {
  confirmAction("清空本场？", "当前标签页的号码和中奖记录将全部清除，无法恢复。请先导出所需记录。", () => {
    commit({ pool: [], rounds: [] });
  });
};
byId("export").onclick = () => {
  const lines = state.rounds.map((r, i) => `第 ${i + 1} 轮　${r.prize}　${r.tickets.join("　")}`);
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
    const { pool, rounds } = JSON.parse(saved);
    const all = [...pool, ...rounds.flatMap(r => r.tickets)];
    const labels = Array.from(prize.options, option => option.value);
    if (!Array.isArray(pool) || !Array.isArray(rounds) || all.length > 500 ||
        all.some(t => typeof t !== "string" || !ticketPattern.test(t)) || new Set(all).size !== all.length ||
        rounds.some(r => !labels.includes(r.prize) || !Array.isArray(r.tickets) || !r.tickets.length || r.tickets.length > 10)) {
      throw new Error("Invalid draw");
    }
    state = { pool, rounds };
  }
  render();
} catch {
  byId("entry").hidden = true;
  error.textContent = "无法读取本场记录，已暂停抽奖。请保留本页并核对已导出的记录。";
}
