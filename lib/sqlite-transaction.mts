import type { DatabaseSync } from "node:sqlite";

// All writes on a shared connection are synchronous. COMMIT can itself
// fail on deferred foreign keys. Only publish cache changes after it returns.
export function writeTransaction<T>(
  db: DatabaseSync, write: () => T extends PromiseLike<unknown> ? never : T,
): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    // SQLite can already have rolled the transaction back on error.
    if (db.isTransaction) {
      try {
        db.exec("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "Dictionary write and rollback failed", { cause: error });
      }
    }
    throw error;
  }
}
