import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import type { Db, SqlValue } from './types';

const DB_NAME = 'safha';

class CapacitorDb implements Db {
  constructor(private readonly conn: SQLiteDBConnection) {}

  async exec(sql: string): Promise<void> {
    await this.conn.execute(sql, false);
  }

  async execScript(sql: string): Promise<void> {
    await this.conn.execute(sql, true);
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number; lastId: number }> {
    const res = await this.conn.run(sql, params, false, 'no');
    return { changes: res.changes?.changes ?? 0, lastId: res.changes?.lastId ?? 0 };
  }

  async all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    const res = await this.conn.query(sql, params);
    return (res.values ?? []) as T[];
  }
}

export async function openCapacitorDb(): Promise<Db> {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const consistent = (await sqlite.checkConnectionsConsistency()).result;
  const exists = (await sqlite.isConnection(DB_NAME, false)).result;
  const conn =
    consistent && exists
      ? await sqlite.retrieveConnection(DB_NAME, false)
      : await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
  await conn.open();
  return new CapacitorDb(conn);
}
