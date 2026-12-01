import type { SQLiteBindValue } from 'expo-sqlite';
import type { Transaction, UpsertTransactionInput, Category } from '../../types';
import { BaseRepository } from './BaseRepository';

type TransactionFilter = {
  type?: 'debit' | 'credit';
  category?: string;
  sender?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  needsCategory?: boolean;
  limit?: number;
  offset?: number;
};

const localDateOnly = (epoch: number): string => {
  const date = new Date(epoch);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export class TransactionRepository extends BaseRepository {
  readonly TABLE = 'transactions';

  private fromRow(row: Record<string, unknown> | null | undefined): Transaction | null {
    if (!row) return null;
    return {
      id: String(row.id),
      smsId: typeof row.sms_id === 'string' ? row.sms_id : null,
      amount: typeof row.amount_minor === 'number' ? row.amount_minor / 100 : Number(row.amount),
      currency: String(row.currency ?? 'INR'),
      type: row.type as Transaction['type'],
      category: row.category as Category,
      merchant: String(row.merchant ?? ''),
      payee: typeof row.payee === 'string' ? row.payee : undefined,
      description: typeof row.note === 'string' ? row.note : (typeof row.description === 'string' ? row.description : undefined),
      transactionRef: typeof row.external_ref === 'string' ? row.external_ref : (typeof row.transaction_ref === 'string' ? row.transaction_ref : undefined),
      accountLast4: typeof row.account_last4 === 'string' ? row.account_last4 : undefined,
      balanceAfter: typeof row.balance_after === 'number' ? row.balance_after : undefined,
      balanceBefore: typeof row.balance_before === 'number' ? row.balance_before : undefined,
      date: String(row.date),
      timestamp: Number(row.txn_at || row.timestamp),
      source: row.source as Transaction['source'],
      matchedSender: typeof row.matched_sender === 'string' ? row.matched_sender : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      categorySource: row.category_source as Transaction['categorySource'],
      promptState: row.prompt_state as Transaction['promptState'],
    };
  }

  create(input: UpsertTransactionInput): Transaction {
    return this.write((db) => {
      const id = input.id ?? this.uuid();
      const now = this.nowISO();
      const timestamp = input.timestamp;
      const date = input.date || new Date(timestamp).toISOString();
      const txnDate = localDateOnly(timestamp);
      const categoryId = this.getFirst<{ id: string }>(
        `SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL`,
        [input.category],
      )?.id ?? null;
      const accountId = input.accountLast4
        ? this.getFirst<{ id: string }>(
            `SELECT id FROM accounts WHERE last4 = ? AND deleted_at IS NULL LIMIT 1`,
            [input.accountLast4],
          )?.id ?? null
        : null;
      const needsCategorization = input.categorySource === 'pending'
        || input.promptState === 'not_asked'
        || input.promptState === 'asked';

      db.run(
        `INSERT INTO ${this.TABLE} (
          id, sms_id, amount, amount_minor, currency, type, direction, category, category_id,
          merchant, payee, description, note, transaction_ref, external_ref, account_last4,
          account_id, balance_after, balance_before, date, txn_date, timestamp, txn_at, source,
          matched_sender, category_source, prompt_state, needs_categorization, tags,
          created_at, updated_at, created_at_ms, updated_at_ms, sync_status
        ) VALUES (${new Array(34).fill('?').join(', ')})`,
        [
          id,
          input.smsId,
          input.amount,
          Math.round(input.amount * 100),
          input.currency,
          input.type,
          input.type === 'credit' ? 'income' : 'expense',
          input.category,
          categoryId,
          input.merchant,
          input.payee ?? null,
          input.description ?? null,
          input.description ?? null,
          input.transactionRef ?? null,
          input.transactionRef ?? null,
          input.accountLast4 ?? null,
          accountId,
          input.balanceAfter ?? null,
          input.balanceBefore ?? null,
          date,
          txnDate,
          timestamp,
          timestamp,
          input.source,
          input.matchedSender ?? null,
          input.categorySource ?? 'pending',
          input.promptState ?? 'not_asked',
          needsCategorization ? 1 : 0,
          '[]',
          now,
          now,
          Date.now(),
          Date.now(),
          1,
        ],
      );
      const saved = this.getById(id);
      if (!saved) throw new Error('Transaction was inserted but could not be read back');
      return saved;
    });
  }

  update(id: string, input: Partial<UpsertTransactionInput>): Transaction | null {
    const assignments: string[] = [];
    const values: SQLiteBindValue[] = [];
    const add = (column: string, value: SQLiteBindValue): void => {
      assignments.push(`${column} = ?`);
      values.push(value);
    };

    if (input.amount !== undefined) {
      add('amount', input.amount);
      add('amount_minor', Math.round(input.amount * 100));
    }
    if (input.type !== undefined) {
      add('type', input.type);
      add('direction', input.type === 'credit' ? 'income' : 'expense');
    }
    if (input.category !== undefined) {
      add('category', input.category);
      add('category_id', this.getFirst<{ id: string }>(
        `SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL`,
        [input.category],
      )?.id ?? null);
    }
    if (input.merchant !== undefined) add('merchant', input.merchant);
    if (input.description !== undefined) {
      add('description', input.description);
      add('note', input.description);
    }
    if (input.date !== undefined) {
      const timestamp = input.timestamp ?? new Date(input.date).getTime();
      add('date', input.date);
      add('timestamp', timestamp);
      add('txn_at', timestamp);
      add('txn_date', localDateOnly(timestamp));
    } else if (input.timestamp !== undefined) {
      add('date', new Date(input.timestamp).toISOString());
      add('timestamp', input.timestamp);
      add('txn_at', input.timestamp);
      add('txn_date', localDateOnly(input.timestamp));
    }
    if (input.accountLast4 !== undefined) {
      add('account_last4', input.accountLast4);
      add('account_id', input.accountLast4
        ? this.getFirst<{ id: string }>(
            `SELECT id FROM accounts WHERE last4 = ? AND deleted_at IS NULL LIMIT 1`,
            [input.accountLast4],
          )?.id ?? null
        : null);
    }
    if (input.categorySource !== undefined) add('category_source', input.categorySource);
    if (input.promptState !== undefined) {
      add('prompt_state', input.promptState);
      add('needs_categorization', ['not_asked', 'asked', 'snoozed'].includes(input.promptState) ? 1 : 0);
    }
    if (!assignments.length) return this.getById(id);

    const now = this.nowISO();
    add('updated_at', now);
    add('updated_at_ms', Date.now());
    values.push(id);
    this.run(
      `UPDATE ${this.TABLE} SET ${assignments.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
      values,
    );
    return this.getById(id);
  }

  updateAnnotation(id: string, annotation: { merchant: string; category: Category }): Transaction | null {
    return this.update(id, {
      merchant: annotation.merchant,
      category: annotation.category,
      categorySource: 'user',
      promptState: 'answered',
    });
  }

  delete(id: string): void {
    this.run(
      `UPDATE ${this.TABLE} SET deleted_at = ?, updated_at = ?, updated_at_ms = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [Date.now(), this.nowISO(), Date.now(), id],
    );
  }

  getById(id: string): Transaction | null {
    return this.fromRow(this.getFirst<Record<string, unknown>>(
      `SELECT * FROM ${this.TABLE} WHERE id = ? AND deleted_at IS NULL`,
      [id],
    ));
  }

  getAll(filter?: TransactionFilter): Transaction[] {
    const clauses = ['t.deleted_at IS NULL'];
    const params: SQLiteBindValue[] = [];
    if (filter?.type) {
      clauses.push('t.type = ?');
      params.push(filter.type);
    }
    if (filter?.category) {
      clauses.push('t.category = ?');
      params.push(filter.category);
    }
    if (filter?.sender) {
      clauses.push('t.matched_sender = ?');
      params.push(filter.sender);
    }
    if (filter?.dateFrom) {
      clauses.push('t.txn_date >= ?');
      params.push(filter.dateFrom);
    }
    if (filter?.dateTo) {
      clauses.push('t.txn_date <= ?');
      params.push(filter.dateTo);
    }
    if (filter?.needsCategory) clauses.push('t.needs_categorization = 1');
    if (filter?.search) {
      clauses.push("(t.merchant LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR t.payee LIKE ? ESCAPE '\\' OR t.category LIKE ? ESCAPE '\\' OR t.matched_sender LIKE ? ESCAPE '\\')");
      const escaped = filter.search.replace(/[\\%_]/g, '\\$&');
      params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
    }
    const limit = Number.isInteger(filter?.limit) && (filter?.limit ?? 0) > 0 ? `LIMIT ${filter?.limit}` : '';
    const offset = Number.isInteger(filter?.offset) && (filter?.offset ?? 0) > 0 ? `OFFSET ${filter?.offset}` : '';
    return this.read<Record<string, unknown>>(
      `SELECT t.* FROM ${this.TABLE} t WHERE ${clauses.join(' AND ')}
       ORDER BY t.txn_at DESC ${limit} ${offset}`,
      params,
    ).map((row) => this.fromRow(row)).filter((row): row is Transaction => row !== null);
  }

  getForDateRange(start: string, end: string): Transaction[] {
    return this.getAll({ dateFrom: start, dateTo: end });
  }

  getBySmsId(smsId: string): Transaction | null {
    return this.fromRow(this.getFirst<Record<string, unknown>>(
      `SELECT * FROM ${this.TABLE} WHERE sms_id = ? AND deleted_at IS NULL`,
      [smsId],
    ));
  }

  getByTransactionRef(transactionRef: string): Transaction | null {
    return this.fromRow(this.getFirst<Record<string, unknown>>(
      `SELECT * FROM ${this.TABLE} WHERE (transaction_ref = ? OR external_ref = ?) AND deleted_at IS NULL`,
      [transactionRef, transactionRef],
    ));
  }

  getNeedsCategorization(limit = 100): Transaction[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM ${this.TABLE}
       WHERE needs_categorization = 1 AND deleted_at IS NULL
       ORDER BY txn_at DESC LIMIT ?`,
      [limit],
    ).map((row) => this.fromRow(row)).filter((row): row is Transaction => row !== null);
  }

  getUnparsedCount(): number {
    return this.getFirst<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${this.TABLE} WHERE needs_categorization = 1 AND deleted_at IS NULL`,
    )?.count ?? 0;
  }

  getTotalByPeriod(periodStart: string, periodEnd: string, type?: 'debit' | 'credit' | null): number {
    const params: SQLiteBindValue[] = [periodStart, periodEnd];
    let sql = `SELECT COALESCE(SUM(amount_minor), 0) AS total FROM ${this.TABLE}
               WHERE txn_date >= ? AND txn_date <= ? AND deleted_at IS NULL`;
    if (type) {
      sql += ' AND type = ?';
      params.push(type);
    }
    return (this.getFirst<{ total: number }>(sql, params)?.total ?? 0) / 100;
  }

  getTotalsByCategory(periodStart: string, periodEnd: string): Array<{ category: string; total: number }> {
    return this.read<{ category: string; total: number }>(
      `SELECT category, SUM(amount_minor) / 100.0 AS total FROM ${this.TABLE}
       WHERE txn_date >= ? AND txn_date <= ? AND type = 'debit' AND deleted_at IS NULL
       GROUP BY category ORDER BY total DESC`,
      [periodStart, periodEnd],
    );
  }

  getTotalsByDay(periodStart: string, periodEnd: string): Array<{ date: string; spent: number; received: number }> {
    return this.read<{ date: string; spent: number; received: number }>(
      `SELECT txn_date AS date,
         COALESCE(SUM(CASE WHEN type = 'debit' THEN amount_minor ELSE 0 END), 0) / 100.0 AS spent,
         COALESCE(SUM(CASE WHEN type = 'credit' THEN amount_minor ELSE 0 END), 0) / 100.0 AS received
       FROM ${this.TABLE}
       WHERE txn_date >= ? AND txn_date <= ? AND deleted_at IS NULL
       GROUP BY txn_date ORDER BY txn_date ASC`,
      [periodStart, periodEnd],
    );
  }

  getRecentCount(days: number): number {
    const daysAgo = Date.now() - days * 24 * 60 * 60 * 1000;
    return this.getFirst<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${this.TABLE} WHERE txn_at >= ? AND deleted_at IS NULL`,
      [daysAgo],
    )?.count ?? 0;
  }
}
