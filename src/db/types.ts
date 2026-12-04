export type SqlValue = string | number | null;

/** Minimal async SQL interface. Production = @capacitor-community/sqlite, tests = node:sqlite. */
export interface Db {
  /** Run raw statements (no atomicity guarantee). */
  exec(sql: string): Promise<void>;
  /** Run several statements atomically (all or nothing). */
  execScript(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number; lastId: number }>;
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
}
