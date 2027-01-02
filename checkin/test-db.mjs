import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

// Run the production schema and queries without network access or credentials.
export function testDb(schema = "./schema.sql") {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL(schema, import.meta.url), "utf8"));
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let params = [];
      return {
        bind(...args) { params = args; return this; },
        all: () => ({ results: stmt.all(...params) }),
        first: () => stmt.get(...params) ?? null,
        run: () => ({ meta: stmt.run(...params) })
      };
    },
    batch(queries) {
      sqlite.exec("BEGIN");
      try {
        const results = queries.map(q => q.all());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  };
}
