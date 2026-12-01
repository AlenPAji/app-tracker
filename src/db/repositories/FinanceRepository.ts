import type { BudgetPeriod, Category } from '../../types';
import { BaseRepository } from './BaseRepository';

export type AccountType = 'bank' | 'credit_card' | 'wallet' | 'cash';
export interface LocalAccount {
  id: string;
  name: string;
  type: AccountType;
  last4: string | null;
  openingBalance: number;
  currency: string;
}
export interface LocalBudget {
  id: string;
  amount: number;
  period: BudgetPeriod;
  category: Category | null;
  label: string | null;
  notificationsEnabled: boolean;
  warningThreshold: number;
  thresholds: number[];
  hardLimit: boolean;
  excludeEmis: boolean;
  createdAt: number;
}
export interface LocalCategory {
  id: string;
  name: string;
  kind: 'expense' | 'income' | 'both';
  icon: string | null;
  color: string | null;
  isSystem: boolean;
}
export interface BudgetThresholdEvent {
  id: string;
  title: string;
  body: string;
  threshold: number;
}
export interface LocalNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  createdAt: number;
  readAt: number | null;
}
export interface IncomeSource {
  id: string;
  name: string;
  type: 'salary' | 'bonus' | 'freelance' | 'other';
  gross: number | null;
  deductions: number;
  net: number;
  creditDay: number | null;
  recurring: boolean;
}
export interface EmiPlan {
  id: string;
  name: string;
  lender: string | null;
  principal: number;
  interestRateBps: number;
  tenureMonths: number;
  monthlyAmount: number;
  outstanding: number;
  startDate: string;
  dueDay: number;
  status: 'active' | 'closed' | 'foreclosed';
  remainingInstallments: number;
}

export class AccountRepository extends BaseRepository {
  getAll(): LocalAccount[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM accounts WHERE deleted_at IS NULL AND is_active = 1 ORDER BY name`,
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      type: row.type as AccountType,
      last4: typeof row.last4 === 'string' ? row.last4 : null,
      openingBalance: Number(row.opening_balance_minor) / 100,
      currency: String(row.currency ?? 'INR'),
    }));
  }

  save(input: Omit<LocalAccount, 'id'> & { id?: string }): LocalAccount {
    return this.write((db) => {
      const id = input.id ?? this.uuid();
      const now = Date.now();
      db.run(
        `INSERT INTO accounts (
           id, name, type, last4, sender_ids, opening_balance_minor, currency,
           is_active, created_at_ms, updated_at_ms, deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, '[]', ?, ?, 1, ?, ?, NULL, 1)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, type = excluded.type, last4 = excluded.last4,
           opening_balance_minor = excluded.opening_balance_minor,
           currency = excluded.currency, is_active = 1, deleted_at = NULL,
           updated_at_ms = excluded.updated_at_ms`,
        [id, input.name.trim(), input.type, input.last4?.trim() || null, Math.round(input.openingBalance * 100), input.currency, now, now],
      );
      return { ...input, id, last4: input.last4?.trim() || null };
    });
  }

  archive(id: string): void {
    const now = Date.now();
    this.run(
      `UPDATE accounts SET is_active = 0, deleted_at = ?, updated_at_ms = ? WHERE id = ? AND deleted_at IS NULL`,
      [now, now, id],
    );
  }
}

export class CategoryRepository extends BaseRepository {
  getAll(): LocalCategory[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM categories WHERE deleted_at IS NULL ORDER BY sort_order, name`,
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      kind: row.kind as LocalCategory['kind'],
      icon: typeof row.icon === 'string' ? row.icon : null,
      color: typeof row.color === 'string' ? row.color : null,
      isSystem: Number(row.is_system) === 1,
    }));
  }

  create(name: string, kind: LocalCategory['kind'] = 'expense'): LocalCategory {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Category name is required');
    const id = this.uuid();
    const now = Date.now();
    this.run(
      `INSERT INTO categories (id, name, kind, is_system, sort_order, created_at_ms, updated_at_ms)
       VALUES (?, ?, ?, 0, 1000, ?, ?)`,
      [id, trimmed, kind, now, now],
    );
    return { id, name: trimmed, kind, icon: null, color: null, isSystem: false };
  }

  saveMerchantRule(pattern: string, category: Category): void {
    const normalized = pattern.trim();
    if (!normalized) throw new Error('Merchant name or pattern is required');
    const categoryId = this.getFirst<{ id: string }>(
      `SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL`,
      [category],
    )?.id;
    if (!categoryId) throw new Error(`Unknown category: ${category}`);
    const now = Date.now();
    const id = this.getFirst<{ id: string }>(
      `SELECT id FROM merchant_rules WHERE pattern = ? COLLATE NOCASE LIMIT 1`,
      [normalized],
    )?.id ?? this.uuid();
    this.run(
      `INSERT INTO merchant_rules (id, pattern, category_id, created_at_ms, updated_at_ms)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET category_id = excluded.category_id,
         deleted_at = NULL, updated_at_ms = excluded.updated_at_ms`,
      [id, normalized, categoryId, now, now],
    );
    this.run(
      `INSERT INTO category_rules (id, pattern, category, created_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET pattern = excluded.pattern, category = excluded.category`,
      [id, normalized, category],
    );
  }

  getMerchantRule(pattern: string): Category | null {
    return this.getFirst<{ category: Category }>(
      `SELECT c.name AS category FROM merchant_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.deleted_at IS NULL AND ? LIKE '%' || r.pattern || '%' COLLATE NOCASE
       ORDER BY length(r.pattern) DESC LIMIT 1`,
      [pattern],
    )?.category ?? null;
  }

  getMerchantRules(): Array<{ pattern: string; category: Category }> {
    return this.read<{ pattern: string; category: Category }>(
      `SELECT r.pattern, c.name AS category FROM merchant_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.deleted_at IS NULL ORDER BY r.pattern COLLATE NOCASE`,
    );
  }
}

export class BudgetRepository extends BaseRepository {
  getAll(): LocalBudget[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM budgets WHERE deleted_at IS NULL AND is_active = 1 ORDER BY period, category`,
    ).map((row) => ({
      id: String(row.id),
      amount: Number(row.amount_minor) / 100,
      period: row.period as BudgetPeriod,
      category: typeof row.category === 'string' ? row.category as Category : null,
      label: typeof row.label === 'string' ? row.label : null,
      notificationsEnabled: Number(row.notifications_enabled) === 1,
      warningThreshold: Number(row.warning_threshold),
      thresholds: JSON.parse(String(row.thresholds || '[50,80,100]')) as number[],
      hardLimit: Number(row.hard_limit) === 1,
      excludeEmis: Number(row.exclude_emis) === 1,
      createdAt: Number(row.created_at_ms),
    }));
  }

  save(input: {
    id?: string;
    amount: number;
    period: BudgetPeriod;
    category: Category | null;
    label?: string;
    thresholds?: number[];
    hardLimit?: boolean;
  }): LocalBudget {
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('Budget amount must be greater than zero');
    const categoryId = input.category
      ? this.getFirst<{ id: string }>(`SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL`, [input.category])?.id ?? null
      : null;
    const id = input.id ?? this.getFirst<{ id: string }>(
      `SELECT id FROM budgets WHERE period = ?
       AND ((category_id IS NULL AND ? IS NULL) OR category_id = ?)
       ORDER BY deleted_at IS NULL DESC, updated_at_ms DESC LIMIT 1`,
      [input.period, categoryId, categoryId],
    )?.id ?? this.uuid();
    const now = Date.now();
    this.run(
      `INSERT INTO budgets (
         id, amount, amount_minor, period, category, category_id, label, notifications_enabled,
         warning_threshold, thresholds, hard_limit, exclude_emis, week_starts_on, is_active,
         deleted_at, sync_status, created_at, updated_at, created_at_ms, updated_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0.8, ?, ?, 1, 1, 1, NULL, 1, datetime('now'), datetime('now'), ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         amount = excluded.amount, amount_minor = excluded.amount_minor, period = excluded.period,
         category = excluded.category, category_id = excluded.category_id, label = excluded.label,
         thresholds = excluded.thresholds, hard_limit = excluded.hard_limit,
         is_active = 1, deleted_at = NULL, updated_at = datetime('now'), updated_at_ms = excluded.updated_at_ms`,
      [
        id,
        input.amount,
        Math.round(input.amount * 100),
        input.period,
        input.category,
        categoryId,
        input.label?.trim() || null,
        JSON.stringify(input.thresholds ?? [50, 80, 100]),
        input.hardLimit ? 1 : 0,
        now,
        now,
      ],
    );
    const saved = this.getAll().find((budget) => budget.id === id);
    if (!saved) throw new Error('Budget was saved but could not be read back');
    return saved;
  }

  archive(id: string): void {
    const now = Date.now();
    this.run(
      `UPDATE budgets SET is_active = 0, deleted_at = ?, updated_at_ms = ? WHERE id = ? AND deleted_at IS NULL`,
      [now, now, id],
    );
  }

  getSpent(input: { period: BudgetPeriod; category: Category | null; excludeEmis?: boolean; now?: Date }): number {
    const now = input.now ?? new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (input.period === 'weekly') {
      const dayOffset = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - dayOffset);
    } else if (input.period === 'monthly') {
      start.setDate(1);
    }
    const startDate = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    const endDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const row = this.getFirst<{ spent_minor: number }>(
      `SELECT COALESCE(SUM(amount_minor), 0) AS spent_minor FROM transactions
       WHERE type = 'debit' AND deleted_at IS NULL AND txn_date >= ? AND txn_date <= ?
         AND (? IS NULL OR category = ?)
         AND (? = 0 OR is_emi_payment = 0)`,
      [startDate, endDate, input.category, input.category, input.excludeEmis ? 1 : 0],
    );
    return Number(row?.spent_minor ?? 0) / 100;
  }

  recordCrossedThresholds(now = new Date()): BudgetThresholdEvent[] {
    const enabled = this.getFirst<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'budget_alerts_enabled'`,
    )?.value;
    if (enabled === '0') return [];
    const hardLimitEnabled = this.getFirst<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'hard_limit_enabled'`,
    )?.value === '1';
    const events: BudgetThresholdEvent[] = [];
    for (const budget of this.getAll()) {
      if (!budget.notificationsEnabled) continue;
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      if (budget.period === 'weekly') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
      if (budget.period === 'monthly') start.setDate(1);
      const periodStart = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
      const periodEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const spentMinor = Math.round(this.getSpent({ period: budget.period, category: budget.category, excludeEmis: budget.excludeEmis, now }) * 100);
      const ratio = spentMinor / Math.max(1, Math.round(budget.amount * 100));
      for (const threshold of budget.thresholds) {
        if (ratio < threshold / 100) continue;
        const id = this.uuid();
        const inserted = this.run(
          `INSERT OR IGNORE INTO budget_alerts (id, budget_id, period_start, threshold_pct, spent_minor, fired_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, budget.id, periodStart, threshold, spentMinor, now.getTime()],
        );
        if (!inserted.changes) continue;
        const title = threshold >= 100 && hardLimitEnabled
          ? `${budget.category ?? 'Overall'} ${budget.period} budget limit reached`
          : `${budget.category ?? 'Overall'} ${budget.period} budget at ${threshold}%`;
        const body = `${formatMoney(spentMinor / 100)} spent of ${formatMoney(budget.amount)}.`;
        this.run(
          `INSERT INTO notifications (id, type, title, body, ref_table, ref_id, created_at_ms, read_at_ms)
           VALUES (?, 'budget_alert', ?, ?, 'budgets', ?, ?, NULL)`,
          [this.uuid(), title, body, budget.id, now.getTime()],
        );
        events.push({ id: budget.id, title, body, threshold });
      }
    }
    return events;
  }
}

export class NotificationRepository extends BaseRepository {
  getAll(limit = 50): LocalNotification[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM notifications ORDER BY created_at_ms DESC LIMIT ?`,
      [limit],
    ).map((row) => ({
      id: String(row.id),
      type: String(row.type),
      title: String(row.title),
      body: typeof row.body === 'string' ? row.body : null,
      createdAt: Number(row.created_at_ms),
      readAt: typeof row.read_at_ms === 'number' ? row.read_at_ms : null,
    }));
  }

  markRead(id: string): void {
    this.run(`UPDATE notifications SET read_at_ms = ? WHERE id = ? AND read_at_ms IS NULL`, [Date.now(), id]);
  }

  getSetting(key: string, fallback: boolean): boolean {
    const value = this.getFirst<{ value: string }>(
      `SELECT value FROM settings WHERE key = ?`,
      [key],
    )?.value;
    return value === undefined ? fallback : value === '1';
  }

  setSetting(key: string, enabled: boolean): void {
    this.run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, enabled ? '1' : '0'],
    );
  }
}

export class IncomeRepository extends BaseRepository {
  getAll(): IncomeSource[] {
    return this.read<Record<string, unknown>>(
      `SELECT * FROM income_sources WHERE deleted_at IS NULL AND is_active = 1 ORDER BY name`,
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      type: row.type as IncomeSource['type'],
      gross: row.gross_minor === null ? null : Number(row.gross_minor) / 100,
      deductions: Number(row.deductions_minor) / 100,
      net: Number(row.net_minor) / 100,
      creditDay: row.credit_day === null ? null : Number(row.credit_day),
      recurring: Number(row.is_recurring) === 1,
    }));
  }

  save(input: Omit<IncomeSource, 'id'> & { id?: string; accountId?: string | null }): IncomeSource {
    const name = input.name.trim();
    if (!name) throw new Error('Income source name is required');
    if (!Number.isFinite(input.net) || input.net <= 0) throw new Error('Expected income must be greater than zero');
    if (!Number.isFinite(input.deductions) || input.deductions < 0) throw new Error('Deductions cannot be negative');
    if (input.gross !== null && (!Number.isFinite(input.gross) || input.gross < input.net)) {
      throw new Error('Gross income must be at least the take-home amount');
    }
    if (input.creditDay !== null && (!Number.isInteger(input.creditDay) || input.creditDay < 1 || input.creditDay > 31)) {
      throw new Error('Credit day must be between 1 and 31');
    }
    const id = input.id ?? this.uuid();
    const now = Date.now();
    this.write((db) => {
      db.run(
        `INSERT INTO income_sources (
           id, name, type, gross_minor, deductions_minor, net_minor, credit_day, account_id,
           is_recurring, is_active, created_at_ms, updated_at_ms, deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, 1)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, type = excluded.type, gross_minor = excluded.gross_minor,
           deductions_minor = excluded.deductions_minor, net_minor = excluded.net_minor,
           credit_day = excluded.credit_day, account_id = excluded.account_id,
           is_recurring = excluded.is_recurring, is_active = 1, deleted_at = NULL,
           updated_at_ms = excluded.updated_at_ms`,
        [
          id, name, input.type, input.gross === null ? null : Math.round(input.gross * 100),
          Math.round(input.deductions * 100), Math.round(input.net * 100), input.creditDay,
          input.accountId ?? null, input.recurring ? 1 : 0, now, now,
        ],
      );
      if (input.recurring && input.creditDay) {
        const current = new Date();
        for (let offset = 0; offset < 12; offset += 1) {
          const month = new Date(current.getFullYear(), current.getMonth() + offset, 1);
          const period = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
          const expectedDate = dateForDay(month.getFullYear(), month.getMonth(), input.creditDay);
          const existing = db.getFirst<{ id: string; status: string }>(
            `SELECT id, status FROM income_entries WHERE income_source_id = ? AND period = ? AND deleted_at IS NULL`,
            [id, period],
          );
          if (existing?.status === 'received' || existing?.status === 'skipped') continue;
          if (existing) {
            db.run(
              `UPDATE income_entries SET expected_date = ?, expected_minor = ?, updated_at_ms = ?
               WHERE id = ? AND status IN ('expected','late')`,
              [expectedDate, Math.round(input.net * 100), now, existing.id],
            );
          } else {
            db.run(
              `INSERT INTO income_entries (
                 id, income_source_id, period, expected_date, expected_minor, status,
                 created_at_ms, updated_at_ms, deleted_at, sync_status
               ) VALUES (?, ?, ?, ?, ?, 'expected', ?, ?, NULL, 1)`,
              [this.uuid(), id, period, expectedDate, Math.round(input.net * 100), now, now],
            );
          }
        }
      }
    });
    return { ...input, id, name };
  }

  archive(id: string): void {
    const now = Date.now();
    this.run(
      `UPDATE income_sources SET is_active = 0, deleted_at = ?, updated_at_ms = ? WHERE id = ? AND deleted_at IS NULL`,
      [now, now, id],
    );
  }
}

export class EmiRepository extends BaseRepository {
  getAll(): EmiPlan[] {
    return this.read<Record<string, unknown>>(
      `SELECT e.*,
         (SELECT COUNT(*) FROM emi_installments i WHERE i.emi_id = e.id AND i.status = 'upcoming') AS remaining,
         (SELECT i.balance_after_minor FROM emi_installments i WHERE i.emi_id = e.id
          AND i.status IN ('upcoming','paid') ORDER BY i.installment_no DESC LIMIT 1) AS outstanding_minor
       FROM emis e WHERE e.deleted_at IS NULL AND e.status = 'active' ORDER BY e.due_day, e.name`,
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      lender: typeof row.lender === 'string' ? row.lender : null,
      principal: Number(row.principal_minor) / 100,
      interestRateBps: Number(row.interest_rate_bps),
      tenureMonths: Number(row.tenure_months),
      monthlyAmount: Number(row.emi_amount_minor) / 100,
      outstanding: Number(row.outstanding_minor ?? row.principal_minor) / 100,
      startDate: String(row.start_date),
      dueDay: Number(row.due_day),
      status: row.status as EmiPlan['status'],
      remainingInstallments: Number(row.remaining),
    }));
  }

  save(input: Omit<EmiPlan, 'id' | 'status' | 'remainingInstallments' | 'outstanding'> & { id?: string; accountId?: string | null }): EmiPlan {
    const name = input.name.trim();
    if (!name) throw new Error('EMI name is required');
    if (![input.principal, input.monthlyAmount].every((value) => Number.isFinite(value) && value > 0)) {
      throw new Error('Principal and monthly payment must be greater than zero');
    }
    if (!Number.isInteger(input.tenureMonths) || input.tenureMonths < 1 || input.tenureMonths > 600) {
      throw new Error('Tenure must be between 1 and 600 months');
    }
    if (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 31) {
      throw new Error('Due day must be between 1 and 31');
    }
    if (!Number.isInteger(input.interestRateBps) || input.interestRateBps < 0 || input.interestRateBps > 100_000) {
      throw new Error('Annual interest must be between 0% and 1000%');
    }
    const startDate = new Date(`${input.startDate}T00:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) || Number.isNaN(startDate.getTime())
      || `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-${String(startDate.getDate()).padStart(2, '0')}` !== input.startDate) {
      throw new Error('Start date must be a valid YYYY-MM-DD date');
    }
    const id = input.id ?? this.uuid();
    const now = Date.now();
    const principalMinor = Math.round(input.principal * 100);
    const paymentMinor = Math.round(input.monthlyAmount * 100);
    let balanceMinor = principalMinor;
    this.write((db) => {
      db.run(
        `INSERT INTO emis (
           id, name, lender, principal_minor, interest_rate_bps, tenure_months, emi_amount_minor,
           start_date, due_day, account_id, reminder_days, status, created_at_ms, updated_at_ms,
           deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[3,1,0]', 'active', ?, ?, NULL, 1)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, lender = excluded.lender, principal_minor = excluded.principal_minor,
           interest_rate_bps = excluded.interest_rate_bps, tenure_months = excluded.tenure_months,
           emi_amount_minor = excluded.emi_amount_minor, start_date = excluded.start_date,
           due_day = excluded.due_day, account_id = excluded.account_id, status = 'active',
           deleted_at = NULL, updated_at_ms = excluded.updated_at_ms`,
        [
          id, name, input.lender?.trim() || null, principalMinor, input.interestRateBps,
          input.tenureMonths, paymentMinor, input.startDate, input.dueDay, input.accountId ?? null, now, now,
        ],
      );
      let generatedInstallments = 0;
      for (let installment = 1; installment <= input.tenureMonths && balanceMinor > 0; installment += 1) {
        const interestMinor = Math.round(balanceMinor * input.interestRateBps / 1_200_000);
        if (paymentMinor <= interestMinor) throw new Error('Monthly payment must exceed the monthly interest charge.');
        const principalPart = Math.min(balanceMinor, paymentMinor - interestMinor);
        balanceMinor = Math.max(0, balanceMinor - principalPart);
        if (installment === input.tenureMonths && balanceMinor > 0) {
          throw new Error('The monthly payment and tenure do not repay the principal. Increase the payment or tenure.');
        }
        const dueDate = dueDateForInstallment(input.startDate, input.dueDay, installment - 1);
        generatedInstallments = installment;
        db.run(
          `INSERT INTO emi_installments (
             id, emi_id, installment_no, due_date, amount_minor, principal_minor, interest_minor,
             balance_after_minor, status, updated_at_ms, sync_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, 1)
           ON CONFLICT(emi_id, installment_no) DO UPDATE SET
             due_date = excluded.due_date, amount_minor = excluded.amount_minor,
             principal_minor = excluded.principal_minor, interest_minor = excluded.interest_minor,
             balance_after_minor = excluded.balance_after_minor, updated_at_ms = excluded.updated_at_ms
           WHERE emi_installments.status = 'upcoming'`,
          [
            this.uuid(), id, installment, dueDate, Math.min(paymentMinor, principalPart + interestMinor),
            principalPart, interestMinor, balanceMinor, now,
          ],
        );
      }
      db.run(
        `UPDATE emi_installments SET status = 'skipped', updated_at_ms = ?
         WHERE emi_id = ? AND installment_no > ? AND status = 'upcoming'`,
        [now, id, generatedInstallments],
      );
    });
    const saved = this.getAll().find((emi) => emi.id === id);
    if (!saved) throw new Error('EMI was saved but could not be read back');
    return saved;
  }

  archive(id: string, status: 'closed' | 'foreclosed' = 'closed'): void {
    const now = Date.now();
    this.run(
      `UPDATE emis SET status = ?, deleted_at = ?, updated_at_ms = ? WHERE id = ? AND deleted_at IS NULL`,
      [status, now, now, id],
    );
  }
}

const formatMoney = (amount: number): string => `₹${amount.toLocaleString('en-IN')}`;

const dateForDay = (year: number, month: number, day: number): string => {
  const clampedDay = Math.min(day, new Date(year, month + 1, 0).getDate());
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
};

const dueDateForInstallment = (startDate: string, dueDay: number, monthOffset: number): string => {
  const [year, month] = startDate.split('-').map(Number);
  const dueMonth = new Date(year, month - 1 + monthOffset, 1);
  return dateForDay(dueMonth.getFullYear(), dueMonth.getMonth(), dueDay);
};
