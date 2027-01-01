const form = document.querySelector("form");
const fields = form.elements;
const dialog = document.querySelector("dialog");
const summary = dialog.querySelector("dl");
const profile = document.getElementById("profile");
const activity = document.getElementById("event");
const relationship = document.getElementById("relationship");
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
  else if (contact.validity.typeMismatch) message = "请填写有效的电子邮箱。";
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

function saveSheet() {
  const lines = ["复旦大学西安（陕西）校友会", "个人登记单（未提交）", ""];
  for (const term of summary.querySelectorAll("dt")) {
    lines.push(`${term.textContent}：${term.nextElementSibling.textContent}`);
  }
  const status = document.getElementById("save-status");
  try {
    downloadText("校友与来宾登记单.txt", lines);
    status.textContent = "已请求下载，请在本机确认文件。未提交给校友会。如未下载，可直接出示本页。";
  } catch {
    status.textContent = "未能下载，资料未提交。可直接出示本页。";
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const data = new FormData(form);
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
  document.getElementById("save-status").textContent = "仅供本人核对，未提交给校友会。";
  dialog.showModal();
  if (event.submitter?.value === "save") saveSheet();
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
document.getElementById("back").addEventListener("click", () => dialog.close());
document.getElementById("save").addEventListener("click", saveSheet);
dialog.addEventListener("close", () => summary.replaceChildren());
window.addEventListener("pagehide", () => {
  dialog.close();
  form.reset();
});
updateView();
