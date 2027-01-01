import { createPrivateKey, privateDecrypt, createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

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

// Operator-only reader. Read the encrypted asset from stdin, never write to disk.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.stdout.isTTY) throw new Error();
    const key = createPrivateKey({ key: readFileSync(process.argv[2]), passphrase: process.env.INBOX_PASSPHRASE });
    const record = openRecord(process.argv[3], JSON.parse(readFileSync(0, "utf8")), key);
    process.stdout.write(JSON.stringify(record, null, 2) + "\n");
  } catch {
    console.error("无法读取登记。请检查安全终端、密钥、附件名称和数据完整性。");
    process.exitCode = 1;
  }
}
