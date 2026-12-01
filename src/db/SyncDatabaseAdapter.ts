import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

export interface SyncDatabaseAdapter {
  readonly changes: number;
  write<T>(callback: (database: SyncDatabaseAdapter) => T): T;
  read<T>(sql: string, params?: SQLiteBindValue[]): T[];
  getAll<T>(sql: string, params?: SQLiteBindValue[]): T[];
  getFirst<T>(sql: string, params?: SQLiteBindValue[]): T | undefined;
  run(sql: string, params?: SQLiteBindValue[]): { changes: number; lastId: number };
  exec(sql: string): void;
  closeSync(): void;
}

export const adaptSyncDatabase = (database: SQLiteDatabase): SyncDatabaseAdapter => {
  let transactionDepth = 0;
  let lastChanges = 0;

  const adapter: SyncDatabaseAdapter = {
    get changes() {
      return lastChanges;
    },
    write<T>(callback: (database: SyncDatabaseAdapter) => T): T {
      if (transactionDepth > 0) return callback(adapter);
      let result!: T;
      database.withTransactionSync(() => {
        transactionDepth += 1;
        try {
          result = callback(adapter);
        } finally {
          transactionDepth -= 1;
        }
      });
      return result;
    },
    read<T>(sql: string, params: SQLiteBindValue[] = []): T[] {
      return database.getAllSync<T>(sql, params);
    },
    getAll<T>(sql: string, params: SQLiteBindValue[] = []): T[] {
      return database.getAllSync<T>(sql, params);
    },
    getFirst<T>(sql: string, params: SQLiteBindValue[] = []): T | undefined {
      return database.getFirstSync<T>(sql, params) ?? undefined;
    },
    run(sql: string, params: SQLiteBindValue[] = []): { changes: number; lastId: number } {
      const result = database.runSync(sql, params);
      lastChanges = result.changes;
      return { changes: result.changes, lastId: result.lastInsertRowId };
    },
    exec(sql: string): void {
      database.execSync(sql);
    },
    closeSync(): void {
      database.closeSync();
    },
  };

  return adapter;
};
