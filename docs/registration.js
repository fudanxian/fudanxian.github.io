const form = document.querySelector("form");
const fields = form.elements;
const dialog = document.querySelector("dialog");
const summary = dialog.querySelector("dl");
const profile = document.getElementById("profile");
const activity = document.getElementById("event");
const relationship = document.getElementById("relationship");
const endpoint = location.origin === "https://fudanxian.github.io"
  ? document.querySelector('meta[name="registration-endpoint"]').content
  : "";
const submit = form.querySelector('[value="save"]');
const save = document.getElementById("save");
const back = document.getElementById("back");
const notice = document.getElementById("save-status");
const title = document.getElementById("summary-title");
const receiptContact = document.getElementById("receipt-contact");
receiptContact.textContent = `更正或撤回请私信微信公众号「西安复旦大学校友会」（${document.getElementById("account-id").textContent}）。`;
let pending;
if (endpoint) {
  submit.disabled = save.disabled = false;
  document.getElementById("availability").textContent = "同一联系方式只需登记一次";
}
const channels = { 手机: ["tel", "手机号码"], 微信: ["text", "微信号"], 邮箱: ["email", "电子邮箱"] };
const drawMessages = {
  pending: "确认参加前不进入抽奖名单。",
  yes: "签到时请确认抽奖资格和现场展示的姓名或称呼。",
  no: "不参加抽奖，不影响本次活动登记。"
};

function validateContact() {
  const contact = fields.contact;
  const value = contact.value.trim();
  let message = "";
  if (!value) message = `请填写${contact.placeholder}。`;
  else if (fields.channel.value === "手机" && !/^\+?[\d ()-]+$/.test(value)) message = "请填写有效的手机号码。";
  else if (fields.channel.value === "手机" && !/^\d{7,15}$/.test(value.replace(/\D/g, ""))) message = "手机号码应包含 7 至 15 位数字。";
  else if (fields.channel.value === "微信" && /\s/.test(value)) message = "微信号不能包含空格。";
  else if (fields.channel.value === "邮箱" &&
           (contact.validity.typeMismatch || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) message = "请填写有效的电子邮箱。";
  contact.setCustomValidity(message);
}

fields.contact.addEventListener("input", validateContact);

function updateView() {
  const isAlumnus = fields.affiliation.value === "yes";
  if (profile.hidden === isAlumnus) profile.querySelector("details").open = isAlumnus;
  profile.hidden = profile.disabled = !isAlumnus;
  fields.attend.required = !isAlumnus;
  fields.attend.setCustomValidity(fields.attend.validity.valueMissing ? "请确认复旦校友身份或选择参加嘉年华。" : "");
  activity.hidden = activity.disabled = !fields.attend.checked;
  fields.role.querySelector('[value="校友"]').disabled = !isAlumnus;
  if (!isAlumnus && fields.role.value === "校友") fields.role.value = "待确认";
  const isRelative = !isAlumnus && fields.attend.checked && fields.role.value === "校友亲属";
  relationship.hidden = fields.remarks.disabled = !isRelative;
  if (!isRelative) fields.remarks.value = "";
  if (activity.disabled) fields.draw.value = "pending";
  document.getElementById("draw-status").textContent = drawMessages[fields.draw.value];
  [fields.contact.type, fields.contact.placeholder] = channels[fields.channel.value];
  validateContact();
}

function addRow(label, value) {
  if (!value) return;
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  detail.textContent = value;
  summary.append(term, detail);
}

async function submitRegistration() {
  if (!endpoint || pending || !dialog.open || save.hidden) return;
  const request = new AbortController();
  pending = request;
  const timer = setTimeout(() => request.abort(), 20000);
  submit.disabled = back.disabled = save.disabled = true;
  notice.textContent = "正在提交，请稍候…";
  dialog.scrollTop = 0;
  try {
    const response = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
      credentials: "omit", redirect: "error", cache: "no-store", signal: request.signal
    });
    if (response.status === 400) {
      notice.textContent = "未提交，请返回核对姓名、联系方式和活动信息。";
      return;
    }
    if (response.status === 429) {
      notice.textContent = "提交较频繁，请稍后再试。";
      return;
    }
    if (response.status !== 200 || (await response.json()).status !== "received") throw new Error();
    if (pending !== request) return;
    form.reset();
    summary.replaceChildren();
    title.textContent = "已收到登记";
    notice.textContent = "同一联系方式只保留首次登记，不会重复录入或覆盖。参加活动和抽奖资格以现场核对为准。";
    receiptContact.hidden = false;
    save.hidden = true;
    back.textContent = "完成";
  } catch {
    if (pending === request) notice.textContent = "暂时无法确认收件，请稍后重试。使用相同联系方式不会重复登记。";
  } finally {
    clearTimeout(timer);
    if (pending === request) {
      pending = null;
      submit.disabled = back.disabled = save.disabled = false;
      if (save.hidden) back.focus();
    }
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (pending || dialog.open) return;
  const data = new FormData(form);
  receiptContact.hidden = true;
  summary.replaceChildren();
  addRow("姓名或称呼", data.get("person").trim());
  addRow("复旦校友", fields.affiliation.selectedOptions[0].textContent);
  addRow(data.get("channel"), data.get("contact").trim());
  if (data.get("affiliation") === "yes") {
    for (const input of profile.querySelectorAll("details input, details select")) {
      addRow(input.labels[0].firstChild.textContent.trim(), data.get(input.name).trim());
    }
  }
  if (data.has("attend")) {
    addRow("嘉年华", "参加 2027 年 1 月 10 日活动");
    addRow("本场身份", data.get("role"));
    addRow("同行人序号", data.get("companion"));
    if (data.has("remarks")) addRow("与校友的关系", data.get("remarks").trim());
    addRow("抽奖意愿", fields.draw.value === "yes" ? "参加，资格待确认" : fields.draw.value === "no" ? "不参加" : "待确认");
  }
  const retention = data.get("affiliation") === "yes" ? "alumni-retention" : "guest-retention";
  addRow("资料保留", document.getElementById(retention).textContent);
  title.textContent = "核对登记单";
  notice.textContent = endpoint ? "请核对资料，尚未提交。" : "目前仅可预览，暂未开放提交。";
  back.textContent = "返回修改";
  save.hidden = false;
  dialog.showModal();
  if (event.submitter?.value === "save") submitRegistration();
  dialog.scrollTop = 0;
});

form.addEventListener("change", event => {
  if (event.target === fields.channel) fields.contact.value = "";
  if (event.target === fields.affiliation && fields.affiliation.value === "yes" && fields.role.value === "待确认") {
    fields.role.value = "校友";
  }
  updateView();
});
form.addEventListener("reset", () => {
  profile.querySelector("details").open = false;
  setTimeout(updateView, 0);
});
back.addEventListener("click", () => dialog.close());
save.addEventListener("click", submitRegistration);
dialog.addEventListener("cancel", event => {
  if (pending) event.preventDefault();
});
dialog.addEventListener("close", () => summary.replaceChildren());
window.addEventListener("pagehide", () => {
  pending?.abort();
  pending = null;
  submit.disabled = save.disabled = !endpoint;
  back.disabled = false;
  dialog.close();
  form.reset();
});
updateView();
