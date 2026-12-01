import type { Category, Transaction } from '../../types';
import { BaseRepository } from './BaseRepository';

export type PromptDecision = 'save' | 'prompt' | 'defer';

export class PromptRepository extends BaseRepository {
  getSetting(key: string, fallback: string): string {
    return this.getFirst<{ value: string }>(
      `SELECT value FROM prompt_settings WHERE key = ?`,
      [key],
    )?.value ?? fallback;
  }

  shouldPrompt(transaction: Transaction): boolean {
    if (transaction.type === 'credit' && this.getSetting('prompt_credits', '0') !== '1') return false;
    if (transaction.amount < Number(this.getSetting('minimum_amount', '50'))) return false;
    const merchant = transaction.merchant.trim();
    const stat = this.getFirst<{ times_confirmed: number; never_ask: number }>(
      `SELECT times_confirmed, never_ask FROM merchant_stats WHERE merchant = ? COLLATE NOCASE`,
      [merchant],
    );
    return !stat?.never_ask && (stat?.times_confirmed ?? 0) < 2;
  }

  markAsked(transactionId: string): void {
    this.run(
      `UPDATE transactions SET prompt_state = 'asked', needs_categorization = 1,
       updated_at = datetime('now'), updated_at_ms = ? WHERE id = ? AND deleted_at IS NULL`,
      [Date.now(), transactionId],
    );
  }

  recordCategory(transaction: Transaction, category: Category, merchant = transaction.merchant): void {
    this.write((db) => {
      db.run(
        `INSERT INTO merchant_stats (merchant, category, times_confirmed, never_ask, updated_at)
         VALUES (?, ?, 1, 0, datetime('now'))
         ON CONFLICT(merchant) DO UPDATE SET category = excluded.category,
           times_confirmed = merchant_stats.times_confirmed + 1,
           updated_at = excluded.updated_at`,
        [merchant, category],
      );
      db.run(
        `UPDATE transactions SET category = ?, category_source = 'user',
         category_id = (SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL),
         note = COALESCE(note, description), prompt_state = 'answered',
         needs_categorization = 0, updated_at = datetime('now'), updated_at_ms = ?
         WHERE id = ? AND deleted_at IS NULL`,
        [category, category, Date.now(), transaction.id],
      );
    });
  }

  markSkipped(transactionId: string): void {
    this.run(
      `UPDATE transactions SET prompt_state = 'snoozed', needs_categorization = 1,
       updated_at = datetime('now'), updated_at_ms = ? WHERE id = ? AND deleted_at IS NULL`,
      [Date.now(), transactionId],
    );
  }

  markSnoozed(transactionId: string): void {
    this.markSkipped(transactionId);
  }

  neverAskForMerchant(transaction: Transaction): void {
    this.write((db) => {
      const merchant = transaction.merchant.trim();
      const categoryId = db.getFirst<{ id: string }>(
        `SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL`,
        [transaction.category],
      )?.id;
      const existingRule = db.getFirst<{ id: string }>(
        `SELECT id FROM merchant_rules WHERE pattern = ? COLLATE NOCASE LIMIT 1`,
        [merchant],
      );
      if (merchant && categoryId) {
        const ruleId = existingRule?.id ?? this.uuid();
        const now = Date.now();
        db.run(
          `INSERT INTO merchant_rules (id, pattern, category_id, created_at_ms, updated_at_ms, deleted_at, sync_status)
           VALUES (?, ?, ?, ?, ?, NULL, 1)
           ON CONFLICT(id) DO UPDATE SET category_id = excluded.category_id,
             deleted_at = NULL, updated_at_ms = excluded.updated_at_ms`,
          [ruleId, merchant, categoryId, now, now],
        );
        db.run(
          `INSERT INTO category_rules (id, pattern, category, created_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET pattern = excluded.pattern, category = excluded.category`,
          [ruleId, merchant, transaction.category],
        );
      }
      db.run(
        `INSERT INTO merchant_stats (merchant, category, times_confirmed, never_ask, updated_at)
         VALUES (?, ?, 0, 1, datetime('now'))
         ON CONFLICT(merchant) DO UPDATE SET category = excluded.category, never_ask = 1, updated_at = excluded.updated_at`,
        [merchant, transaction.category],
      );
      db.run(
        `UPDATE transactions SET prompt_state = 'skipped', needs_categorization = 0,
         category_source = 'rule', updated_at = datetime('now'), updated_at_ms = ?
         WHERE id = ? AND deleted_at IS NULL`,
        [Date.now(), transaction.id],
      );
    });
  }
}
