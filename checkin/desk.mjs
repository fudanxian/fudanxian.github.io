import { nameKey, validName } from "../host/site/roster.js";

export class Desk {
  #rows = new Map();
  #ready = false;
  #busy = false;
  #revision = 0;
  #updated;

  constructor(read) {
    this.read = read;
  }

  async refresh() {
    if (this.#busy) throw new Error("Busy");
    this.#busy = true;
    this.#ready = false;
    try {
      const next = new Map();
      for (const { id, version, person, hint } of await this.read()) {
        if (next.has(id)) throw new Error("Duplicate registration");
        const old = this.#rows.get(id);
        const name = old?.version === version ? old.name : "";
        next.set(id, { version, person, hint, name });
      }
      this.#rows = next;
      this.#updated = Date.now();
      this.#revision++;
      this.#ready = true;
      return this.view();
    } finally {
      this.#busy = false;
    }
  }

  view() {
    const rows = Array.from(this.#rows, ([id, { person, hint, name }]) => ({ id, person, hint, name }));
    return { rows, revision: this.#revision, updated: this.#updated, ready: this.#ready };
  }

  confirm({ id, revision, name, confirmed }) {
    const row = this.#rows.get(id);
    if (!this.#ready || !row || revision !== this.#revision || confirmed !== true) throw new Error("Stale confirmation");
    if (name === null && row.name) {
      row.name = "";
    } else {
      if (row.name || typeof name !== "string") throw new Error("Invalid confirmation");
      const label = name.trim().normalize("NFC").replace(/ +/g, " ");
      const present = this.roster();
      if (!validName(label) || present.length >= 500 ||
          present.some(entry => nameKey(entry.name) === nameKey(label))) throw new Error("Invalid display name");
      row.name = label;
    }
    this.#revision++;
    return this.view();
  }

  roster() {
    if (!this.#ready) throw new Error("Not ready");
    return Array.from(this.#rows, ([id, { name }]) => ({ id, name })).filter(row => row.name);
  }
}
