import { createPrivateKey, privateDecrypt, createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { validate } from "./registration.mjs";

export function openRecord(name, envelope, privateKey) {
  if (!/^[0-9a-f]{64}\.bin$/.test(name) || envelope.version !== 1) throw new Error("Unknown format");
  const key = privateDecrypt({ key: privateKey, oaepHash: "sha256" }, Buffer.from(envelope.wrapped, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
  const data = Buffer.from(envelope.ciphertext, "base64");
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(data.subarray(-16));
  const message = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
  return JSON.parse(message.toString("utf8"));
}

// Only the decrypted affiliation can distinguish a guest from an alumnus attending as a guest.
export function retentionAdvice(record) {
  if (!validate(record)) throw new Error("Review invalid registration");
  if (record.affiliation === "yes") return "校友：核对身份及撤回状态后，长期保留校友资料。";
  if (record.affiliation === "pending") return "待确认：先核对身份；未确认时按来宾处理，活动结束后删除。";
  return "来宾：活动结束后核对并删除。";
}

// Operator-only reader. Read the encrypted asset from stdin, never write to disk.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const review = process.argv.length === 5 && process.argv[4] === "--retention";
    if (!process.stdout.isTTY || (!review && process.argv.length !== 4)) throw new Error();
    const key = createPrivateKey({ key: readFileSync(process.argv[2]), passphrase: process.env.INBOX_PASSPHRASE });
    const record = openRecord(process.argv[3], JSON.parse(readFileSync(0, "utf8")), key);
    const output = review ? retentionAdvice(record.record) : JSON.stringify(record, null, 2);
    process.stdout.write(output + "\n");
  } catch {
    console.error("无法读取登记。请检查安全终端、密钥、附件名称和数据完整性。");
    process.exitCode = 1;
  }
}
