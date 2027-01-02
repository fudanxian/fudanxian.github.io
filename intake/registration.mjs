const profile = {
  department: 60, major: 60, stage: 10, class: 40, startYear: 4, endYear: 4,
  city: 40, industry: 60, employer: 80, position: 60, interests: 100
};
const choices = ["yes", "no", "pending"];
const roles = ["待确认", "校友", "校友亲属", "校友朋友", "特邀嘉宾", "兄弟院校代表", "工作人员", "其他"];

function canonicalContact(channel, value) {
  const contact = value.normalize("NFKC").trim();
  if (channel === "手机") {
    const number = contact.replace(/[ ()-]/g, "");
    if (!/^\+?\d{7,15}$/.test(number)) return;
    return number.replace(/^(\+|00)/, "").replace(/^86(?=1\d{10}$)/, "");
  }
  if (channel === "微信" && /^\S{1,100}$/.test(contact)) return contact.toLowerCase();
  if (channel === "邮箱" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return contact.toLowerCase();
}

export function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const { affiliation, attend, role, draw } = input;
  const alumnus = affiliation === "yes";
  if (!choices.includes(affiliation) || (!alumnus && !attend)) return;
  const limits = { person: 40, affiliation: 7, channel: 2, contact: 100 };
  if (alumnus) {
    Object.assign(limits, profile);
    if (input.stage && !["本科", "硕士", "博士", "进修或访学", "其他"].includes(input.stage)) return;
  }
  const relative = !alumnus && role === "校友亲属";
  if (attend !== undefined) {
    if (attend !== "on" || !choices.includes(draw) || !roles.includes(role)) return;
    if (!alumnus && role === "校友") return;
    Object.assign(limits, { attend: 2, role: 10, companion: 4, draw: 7 });
    if (relative) limits.remarks = 40;
    if (input.companion && !/^(?!0+$)\d{1,4}$/.test(input.companion)) return;
  }
  const record = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(limits, key) || typeof value !== "string" ||
        value.length > limits[key] || /[\p{Cc}\p{Cf}]/u.test(value)) return;
    if (value.trim()) record[key] = value.trim();
  }
  if (!record.person || !record.contact || (relative && !record.remarks)) return;
  const contact = canonicalContact(record.channel, record.contact);
  if (contact) return { record, identity: `${record.channel}:${contact}` };
}

const bytes = new TextEncoder();
export const base64 = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)));
export const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));

export async function seal({ record, identity }, env) {
  const secret = decode(env.INDEX_KEY);
  if (secret.length !== 32) throw new Error("Invalid index key");
  const hmac = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", hmac, bytes.encode(`registration-2027:${identity}`));
  const id = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");

  // Only the offline custodian has the private key. Bind the archive to its row.
  const recipient = await crypto.subtle.importKey("spki", decode(env.RECIPIENT_SPKI),
    { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
  if (recipient.algorithm.modulusLength < 3072) throw new Error("Invalid recipient key");
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("raw", key, recipient, "RSA-OAEP");
  const receivedAt = new Date().toISOString();
  const data = bytes.encode(JSON.stringify({ receivedAt, record }));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes.encode(id) }, key, data);
  const envelope = JSON.stringify({
    version: 1, wrapped: base64(wrapped), iv: base64(iv), ciphertext: base64(ciphertext)
  });
  return { id, envelope, receivedAt };
}
