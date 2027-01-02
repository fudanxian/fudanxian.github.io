"use strict";

const el = id => document.getElementById(id);
const dialog = document.querySelector("dialog");
let current = { rows: [] }, selected;
let busy = false;
let ready = false;

async function request(path, body = {}) {
  const res = await fetch(path, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function openConfirmation(row) {
  selected = row;
  el("title").textContent = row.person;
  el("identity").textContent = row.hint;
  el("display").hidden = el("name").disabled = !!row.name;
  el("name").value = row.person === "待核对称呼" ? "" : row.person;
  el("question").textContent = row.name ? "撤销签到后，此人将不再参与后续抽奖。"
    : "本人已到场、符合资格，并同意参加抽奖和展示以上称呼？";
  el("save").textContent = row.name ? "确认撤销" : "确认签到";
  el("problem").textContent = "";
  dialog.showModal();
}

function render() {
  const query = el("query").value.trim().toLowerCase();
  const filter = el("filter").value;
  const present = current.rows.filter(row => row.name).length;
  el("stats").textContent = `报名 ${current.rows.length} 人　待签到 ${current.rows.length - present} 人　已签到 ${present} 人`;
  el("updated").textContent = current.updated ? `登记更新于 ${new Date(current.updated).toLocaleTimeString("zh-CN")}` : "";
  const rows = current.rows.filter(row => (!filter || (filter === "present") === !!row.name) &&
    [row.person, row.hint, row.name].some(text => text.toLowerCase().includes(query)));
  el("rows").replaceChildren(...rows.map(row => {
    const item = document.createElement("li");
    const info = document.createElement("div");
    const person = document.createElement("b");
    const hint = document.createElement("small");
    person.textContent = row.person;
    hint.textContent = row.hint;
    info.append(person, hint);
    const button = document.createElement("button");
    if (row.name) {
      const status = document.createElement("span");
      status.textContent = `已签到 · ${row.name}`;
      info.append(status);
      button.textContent = "撤销签到";
    } else {
      button.className = "primary";
      button.textContent = "签到";
    }
    button.onclick = () => openConfirmation(row);
    item.append(info, button);
    return item;
  }));
  el("none").hidden = !!rows.length;
  el("rows").inert = busy || !ready;
}

async function refresh(manual = false) {
  if (busy || dialog.open) return;
  busy = true;
  el("rows").inert = true;
  if (manual) el("refresh").textContent = "更新中…";
  try {
    const next = await request("/api/desk");
    if (dialog.open) return;
    current = next;
    ready = true;
    el("notice").textContent = "";
  } catch {
    ready = false;
    current = { rows: [] };
    el("notice").textContent = "未能同步登记，已暂停签到。请检查网络和登录状态后刷新。";
  } finally {
    busy = false;
    el("refresh").textContent = "刷新登记";
    render();
  }
}

el("query").oninput = el("filter").onchange = render;
el("refresh").onclick = () => refresh(true);
el("cancel").onclick = () => dialog.close();
dialog.oncancel = event => { if (busy) event.preventDefault(); };
el("check").onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  busy = el("save").disabled = el("cancel").disabled = true;
  try {
    current = await request("/api/confirm", { id: selected.id, version: selected.version, confirmed: true,
      name: selected.name ? null : el("name").value });
    dialog.close();
  } catch (problem) {
    if (["400", "409"].includes(problem.message)) {
      el("problem").textContent = "未确认。请检查称呼是否重复、含编号或联系方式。如他人已操作，请取消并刷新登记。";
    } else {
      dialog.close();
      ready = false;
      el("notice").textContent = "操作结果待核对，请刷新登记。";
    }
  } finally {
    busy = el("save").disabled = el("cancel").disabled = false;
    render();
  }
};
refresh(true);
setInterval(() => { if (!document.hidden) refresh(); }, 5000);
window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
