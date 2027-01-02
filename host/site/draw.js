const dialog = document.querySelector("dialog");
let state;
let busy = false;
let connected = false;
let needsReview = false;

function render() {
  const { pool, rounds, names, withdrawn, rehearsal } = state;
  const last = rounds.at(-1);
  const won = rounds.reduce((sum, round) => sum + round.tickets.length, 0);
  byId("records").hidden = !pool.length && !last && !withdrawn.length;
  byId("empty").hidden = !!last;
  byId("export").disabled = !last;
  byId("withdraw").hidden = controls.hidden = !pool.length;
  byId("reset").hidden = !rehearsal;
  amount.max = Math.min(10, pool.length);
  amount.value = Math.min(Number(amount.max), Number(amount.value) || 1) || 1;
  byId("counts").textContent = `${rehearsal ? "彩排" : "本场"}　·　待抽 ${pool.length} 人　·　已中奖 ${won} 人`;
  byId("headline").textContent = last ? `第 ${rounds.length} 轮 · ${last.prize}` : pool.length ? "准备开奖" : "现场抽奖";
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

function updateControls() {
  byId("connection").textContent = connected
    ? `已同步　·　待抽 ${state.pool.length} 人　·　已移出 ${state.withdrawn.length} 人`
    : busy ? "正在同步" : "同步中断，已暂停开奖";
  byId("start").disabled = !connected || busy;
  byId("sync").disabled = busy;
  byId("checkin").inert = !reveal.hidden;
  byId("records").inert = !reveal.hidden || busy || !connected;
}

async function request(action, data) {
  const response = await fetch(`/api/${action}`, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function sync(action = "roster", data = {}) {
  if (busy || !reveal.hidden || dialog.open) return;
  busy = true;
  updateControls();
  try {
    const next = await request(action, data);
    const changed = next.revision !== state?.revision;
    state = next;
    connected = true;
    needsReview = false;
    error.textContent = "";
    if (action === "roster") byId("open-desk").hidden = !state.canCheckIn;
    const last = state.rounds.at(-1);
    if (action === "draw" && last?.requestId === data.requestId) {
      playDraw(`第 ${state.rounds.length} 轮 · ${last.prize}`, last.tickets.map(id => state.names[id]), () => {
        render();
        updateControls();
      });
    } else if (changed) {
      render();
    }
  } catch (problem) {
    connected = false;
    needsReview = action !== "roster";
    error.textContent = problem.message === "409" ? "本场名单或轮次已变动，请刷新签到名单并重新核对。"
      : needsReview ? "操作结果待核对，请刷新签到名单并检查中奖记录，勿重复开奖。"
      : "暂时无法同步，请检查网络和登录状态。";
  } finally {
    busy = false;
    updateControls();
  }
}

function confirmAction(question, detail, action, data) {
  if (!connected || busy || !reveal.hidden) return;
  byId("question").textContent = question;
  byId("detail").textContent = detail;
  const revision = state.revision;
  byId("confirm").onclick = () => {
    dialog.close();
    sync(action, { ...data, revision });
  };
  dialog.showModal();
}

byId("open-desk").onclick = () => window.open("/checkin", "_blank", "noopener,noreferrer");
byId("sync").onclick = () => sync();
byId("cancel").onclick = () => dialog.close();
controls.addEventListener("submit", event => {
  event.preventDefault();
  const count = amount.valueAsNumber;
  const label = prize.value;
  if (!Number.isInteger(count) || count < 1 || count > Math.min(10, state.pool.length)) return;
  confirmAction(`抽取${label} ${count} 人？`, "中奖者将不再参加后续抽奖，本轮不可撤销。",
    "draw", { count, prize: label, requestId: crypto.randomUUID() });
});
byId("excluded").onchange = event => { byId("remove").disabled = !event.target.value; };
byId("remove").onclick = () => {
  const id = byId("excluded").value;
  if (state.pool.includes(id)) confirmAction(`移除${state.names[id]}？`, "此人不再参加本场抽奖。", "withdraw", { id });
};
byId("reset").onclick = () => confirmAction("重置彩排？", "所有设备的彩排中奖和移出记录将清除，签到保留。",
  "reset", { confirmed: true });
byId("export").onclick = () => {
  const lines = state.rounds.map((r, i) => `第 ${i + 1} 轮　${r.prize}　${r.tickets.map(id => state.names[id]).join("　")}`);
  downloadText("2027-01-10嘉年华中奖记录.txt", [`2027 年度嘉年华 · ${state.rehearsal ? "彩排" : "中奖记录"}`, ...lines]);
};

function poll() {
  if (!needsReview && !document.hidden) sync();
}
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
document.addEventListener("visibilitychange", poll);
setInterval(poll, 3000);
sync();
