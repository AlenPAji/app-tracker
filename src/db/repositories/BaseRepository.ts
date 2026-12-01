/**
 * Base repository providing common operations through the Expo SQLite sync adapter.
 */

import type { SQLiteBindValue } from 'expo-sqlite';
import { runMigrations } from '../migrations';
import type { SyncDatabaseAdapter } from '../SyncDatabaseAdapter';

export abstract class BaseRepository {
  protected db: SyncDatabaseAdapter;

  constructor(db: SyncDatabaseAdapter) {
    this.db = db;
    runMigrations(db);
  }

  // --------------------------------------------------------------------------
  // Core wrappers
  // --------------------------------------------------------------------------

  protected write<T>(fn: (db: SyncDatabaseAdapter) => T): T {
    return this.db.write(fn);
  }

  protected read<T>(sql: string, params?: SQLiteBindValue[]): T[] {
    return this.db.read(sql, params ?? []) as T[];
  }

  protected getFirst<T>(sql: string, params?: SQLiteBindValue[]): T | undefined {
    return this.db.getFirst(sql, params ?? []) as T | undefined;
  }

  protected run(sql: string, params?: SQLiteBindValue[]): { changes: number; lastId: number } {
    return this.db.run(sql, params ?? []);
  }

  protected exec(sql: string): void {
    this.db.exec(sql);
  }

  // --------------------------------------------------------------------------
  // Generic helpers
  // --------------------------------------------------------------------------

  protected uuid(): string {
    // Simple UUIDv4 generator
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  protected nowISO(): string {
    return new Date().toISOString();
  }

  protected dateOnly(isoOrTimestamp: string | number): string {
    const d = new Date(isoOrTimestamp);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Returns ISO 8601 date string in the local device timezone (YYYY-MM-DDTHH:mm:ss).
   */
  protected localDateTime(epochMs: number): string {
    return new Date(epochMs).toISOString().slice(0, 19);
  }

  protected epochFromISO(iso: string): number {
    return new Date(iso).getTime();
  }

  protected epochFromDateOnly(dateOnlyStr: string): number {
    return new Date(dateOnlyStr + 'T00:00:00').getTime();
  }

}