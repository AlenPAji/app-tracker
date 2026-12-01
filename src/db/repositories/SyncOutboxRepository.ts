import { BaseRepository } from './BaseRepository';

export type SyncOperation = 'upsert' | 'delete';
export interface PendingSyncChange {
  id: string;
  tableName: string;
  rowId: string;
  operation: SyncOperation;
  createdAt: number;
  attemptCount: number;
}

const syncableTables = new Set([
  'transactions',
  'accounts',
  'categories',
  'merchant_rules',
  'budgets',
  'income_sources',
  'income_entries',
  'emis',
  'emi_installments',
  'notifications',
]);

export class SyncOutboxRepository extends BaseRepository {
  getPending(limit = 100): PendingSyncChange[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM sync_outbox ORDER BY created_at_ms ASC LIMIT ?`,
      [Math.min(Math.max(Math.trunc(limit), 1), 500)],
    ).map((row) => ({
      id: String(row.id),
      tableName: String(row.table_name),
      rowId: String(row.row_id),
      operation: row.operation as SyncOperation,
      createdAt: Number(row.created_at_ms),
      attemptCount: Number(row.attempt_count),
    }));
  }

  acknowledge(tableName: string, rowId: string): void {
    if (!syncableTables.has(tableName)) throw new Error(`Unsupported sync table: ${tableName}`);
    this.write((db) => {
      db.run(`UPDATE ${tableName} SET sync_status = 0 WHERE id = ?`, [rowId]);
      db.run(`DELETE FROM sync_outbox WHERE table_name = ? AND row_id = ?`, [tableName, rowId]);
    });
  }

  recordFailure(tableName: string, rowId: string, message: string): void {
    this.run(
      `UPDATE sync_outbox SET attempt_count = attempt_count + 1, last_error = ?
       WHERE table_name = ? AND row_id = ?`,
      [message.slice(0, 1000), tableName, rowId],
    );
  }
}
