"use strict";

const el = id => document.getElementById(id);
const dialog = document.querySelector("dialog");
let code, hostOrigin, current, selected;
let busy = false;

async function request(path, body = {}) {
  const res = await fetch(path, {
    method: "POST", redirect: "error", credentials: "omit", cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${code}` },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error();
  return res.json();
}

// Only the authenticated host window that opened this desk can ask for
// a snapshot. The local login, search results and contact hints stay here.
function notify() {
  if (!hostOrigin || !window.opener || window.opener.closed) return;
  window.opener.postMessage({ type: "checkin-status", revision: current.revision,
    ready: !busy && current.ready }, hostOrigin);
}
window.addEventListener("message", async event => {
  if (!hostOrigin || event.origin !== hostOrigin || event.source !== window.opener ||
      event.data?.type !== "checkin-read" || !event.ports[0]) return;
  const port = event.ports[0];
  try {
    if (busy || !current.ready) throw new Error();
    const rows = await request("/roster");
    port.postMessage(rows);
  } catch {
    port.postMessage(null);
  } finally {
    port.close();
  }
});
setInterval(notify, 2500);

function openConfirmation(row) {
  selected = row;
  el("title").textContent = row.person;
  el("identity").textContent = row.hint;
  el("display").hidden = el("name").disabled = !!row.name;
  el("name").value = row.person;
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
  el("rows").inert = busy || !current.ready;
}

async function refresh() {
  if (busy) return;
  busy = el("refresh").disabled = el("rows").inert = true;
  el("refresh").textContent = "更新中…";
  el("notice").textContent = "";
  notify();
  try {
    current = await request("/refresh");
  } catch {
    current.ready = false;
    el("notice").textContent = "登记未更新，已暂停签到和开奖。请检查连接和收件配置后重试。";
  } finally {
    busy = el("refresh").disabled = false;
    el("refresh").textContent = "刷新登记";
    render();
    notify();
  }
}

el("login").onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  code = el("code").value.trim();
  el("code").value = "";
  try {
    current = await request("/view");
    hostOrigin = current.hostOrigin;
  } catch {
    el("notice").textContent = "无法进入签到台，请核对口令和本机服务。";
    return;
  } finally {
    busy = false;
  }
  el("login").hidden = true;
  el("notice").textContent = "";
  el("desk").hidden = el("refresh").hidden = false;
  if (!current.ready) return refresh();
  render();
  notify();
};
el("query").oninput = el("filter").onchange = render;
el("refresh").onclick = refresh;
el("cancel").onclick = () => dialog.close();
dialog.oncancel = event => { if (busy) event.preventDefault(); };
el("check").onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  busy = el("save").disabled = el("cancel").disabled = true;
  try {
    current = await request("/confirm", { id: selected.id, revision: current.revision, confirmed: true,
      name: selected.name ? null : el("name").value });
    dialog.close();
  } catch {
    el("problem").textContent = "未确认。请核对称呼是否重复、含编号或联系方式，必要时刷新登记。";
  } finally {
    busy = el("save").disabled = el("cancel").disabled = false;
    render();
    notify();
  }
};
