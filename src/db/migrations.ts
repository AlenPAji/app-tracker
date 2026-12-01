import { Platform } from 'react-native';
import { registeredBanks } from '../data/banks';
import type { SyncDatabaseAdapter } from './SyncDatabaseAdapter';

export const getDatabasePath = (): string => Platform.OS === 'ios'
  ? 'Documents/expense-tracker.db'
  : 'expense-tracker.db';

export const SCHEMA_VERSION = 4;

export const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  sms_id TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  type TEXT NOT NULL CHECK (type IN ('debit', 'credit')),
  category TEXT NOT NULL,
  merchant TEXT NOT NULL,
  payee TEXT,
  description TEXT,
  transaction_ref TEXT UNIQUE,
  account_last4 TEXT,
  balance_after REAL,
  balance_before REAL,
  date TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('sms', 'manual')),
  matched_sender TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (sms_id) REFERENCES raw_sms (id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS raw_sms (
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('parsed', 'unparsed', 'ignored')),
  parsed_transaction_id TEXT,
  normalized_sender TEXT,
  bank_id TEXT,
  body_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bank_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  sender_pattern TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_selected INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS category_rules (
  id TEXT PRIMARY KEY,
  pattern TEXT NOT NULL,
  category TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  amount REAL NOT NULL,
  period TEXT NOT NULL,
  category TEXT,
  label TEXT,
  notifications_enabled INTEGER NOT NULL DEFAULT 1,
  warning_threshold REAL NOT NULL DEFAULT 0.8,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget_snapshots (
  id TEXT PRIMARY KEY,
  budget_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  spent REAL NOT NULL DEFAULT 0,
  notified INTEGER NOT NULL DEFAULT 0,
  warning_notified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (budget_id) REFERENCES budgets (id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transactions_timestamp ON transactions(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_raw_sms_epoch ON raw_sms(epoch DESC);
CREATE INDEX IF NOT EXISTS idx_raw_sms_dedupe ON raw_sms(sender, epoch);
`;

export type Migration = { toVersion: number; up: (db: SyncDatabaseAdapter) => void };

const defaultBanks = [
  ['hdfc', 'HDFC Bank', 'HDFC Bank', 'HDFCBK'],
  ['sbi', 'State Bank of India', 'SBI', 'SBIINB|SBINB'],
  ['icici', 'ICICI Bank', 'ICICI Bank', 'ICICIB'],
  ['axis', 'Axis Bank', 'Axis Bank', 'AXISBK'],
  ['kotak', 'Kotak Mahindra Bank', 'Kotak Mahindra Bank', 'KOTAK|KMBK'],
  ['yes', 'Yes Bank', 'Yes Bank', 'YESBK'],
  ['pnb', 'Punjab National Bank', 'PNB', 'PNB'],
  ['upi-generic', 'UPI', 'Any UPI payment', 'UPI'],
];

export const migrations: Migration[] = [
  {
    toVersion: 1,
    up: (db) => {
      db.exec(CREATE_TABLES_SQL);
      db.run(`INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`, ['app_version', '1']);
    },
  },
  {
    toVersion: 2,
    up: (db) => {
      const columns = (table: string): string[] =>
        (db.getAll(`PRAGMA table_info(${table})`) as Array<{ name: string }>).map((column) => column.name);
      if (!columns('raw_sms').includes('body_hash')) db.run(`ALTER TABLE raw_sms ADD COLUMN body_hash TEXT`);
      if (!columns('bank_configs').includes('sender_pattern')) db.run(`ALTER TABLE bank_configs ADD COLUMN sender_pattern TEXT`);
      if (!columns('bank_configs').includes('is_selected')) db.run(`ALTER TABLE bank_configs ADD COLUMN is_selected INTEGER NOT NULL DEFAULT 0`);
      db.run(`UPDATE settings SET value = ?, updated_at = datetime('now') WHERE key = 'app_version'`, ['2']);
    },
  },
  {
    toVersion: 3,
    up: (db) => {
      const columns = (table: string): string[] =>
        (db.getAll(`PRAGMA table_info(${table})`) as Array<{ name: string }>).map((column) => column.name);
      const addColumn = (table: string, name: string, definition: string): void => {
        if (!columns(table).includes(name)) db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
      };

      addColumn('transactions', 'category_source', `TEXT NOT NULL DEFAULT 'pending'`);
      addColumn('transactions', 'prompt_state', `TEXT NOT NULL DEFAULT 'not_asked'`);
      db.exec(`
        CREATE TABLE IF NOT EXISTS bank_senders (
          header TEXT PRIMARY KEY,
          bank TEXT NOT NULL,
          category TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS merchant_stats (
          merchant TEXT PRIMARY KEY,
          category TEXT NOT NULL,
          times_confirmed INTEGER NOT NULL DEFAULT 0,
          never_ask INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS prompt_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS prompt_log (
          id TEXT PRIMARY KEY,
          transaction_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
        );
      `);
      const defaults: Array<[string, string]> = [
        ['minimum_amount', '50'],
        ['quiet_start', '23:00'],
        ['quiet_end', '07:00'],
        ['daily_cap', '20'],
        ['prompt_credits', '0'],
        ['digest_time', '09:00'],
      ];
      for (const [key, value] of defaults) {
        db.run(
          `INSERT OR IGNORE INTO prompt_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`,
          [key, value],
        );
      }
      db.run(`UPDATE settings SET value = ?, updated_at = datetime('now') WHERE key = 'app_version'`, ['3']);
    },
  },
  {
    toVersion: 4,
    up: (db) => {
      const columns = (table: string): string[] =>
        db.getAll<{ name: string }>(`PRAGMA table_info(${table})`).map((column) => column.name);
      const addColumn = (table: string, name: string, definition: string): void => {
        if (!columns(table).includes(name)) db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
      };

      db.exec(`
        CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('bank','credit_card','wallet','cash')),
          last4 TEXT,
          sender_ids TEXT NOT NULL DEFAULT '[]',
          opening_balance_minor INTEGER NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'INR',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          deleted_at INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS categories (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          icon TEXT,
          color TEXT,
          kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income','both')),
          is_system INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          deleted_at INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ux_categories_name
          ON categories(name) WHERE deleted_at IS NULL;
        CREATE TABLE IF NOT EXISTS merchant_rules (
          id TEXT PRIMARY KEY,
          pattern TEXT NOT NULL,
          category_id TEXT NOT NULL REFERENCES categories(id),
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          deleted_at INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ux_merchant_rules_pattern
          ON merchant_rules(pattern) WHERE deleted_at IS NULL;

        CREATE TABLE IF NOT EXISTS sync_outbox (
          id TEXT PRIMARY KEY,
          table_name TEXT NOT NULL,
          row_id TEXT NOT NULL,
          operation TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
          created_at_ms INTEGER NOT NULL,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          UNIQUE(table_name, row_id)
        );
        CREATE TABLE IF NOT EXISTS sync_metadata (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS income_sources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type TEXT NOT NULL DEFAULT 'salary' CHECK (type IN ('salary','bonus','freelance','other')),
          gross_minor INTEGER,
          deductions_minor INTEGER NOT NULL DEFAULT 0,
          net_minor INTEGER NOT NULL,
          credit_day INTEGER CHECK (credit_day BETWEEN 1 AND 31),
          account_id TEXT REFERENCES accounts(id),
          is_recurring INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          deleted_at INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS emis (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          lender TEXT,
          principal_minor INTEGER NOT NULL,
          interest_rate_bps INTEGER NOT NULL DEFAULT 0,
          tenure_months INTEGER NOT NULL,
          emi_amount_minor INTEGER NOT NULL,
          start_date TEXT NOT NULL,
          due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
          account_id TEXT REFERENCES accounts(id),
          reminder_days TEXT NOT NULL DEFAULT '[3,1,0]',
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','foreclosed')),
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          deleted_at INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS income_entries (
          id TEXT PRIMARY KEY,
          income_source_id TEXT NOT NULL REFERENCES income_sources(id),
          period TEXT NOT NULL,
          expected_date TEXT NOT NULL,
          expected_minor INTEGER NOT NULL,
          received_date TEXT,
          received_minor INTEGER,
          status TEXT NOT NULL DEFAULT 'expected' CHECK (status IN ('expected','received','late','skipped')),
          transaction_id TEXT REFERENCES transactions(id),
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          deleted_at INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ux_income_entries_period
          ON income_entries(income_source_id, period) WHERE deleted_at IS NULL;
        CREATE TABLE IF NOT EXISTS emi_installments (
          id TEXT PRIMARY KEY,
          emi_id TEXT NOT NULL REFERENCES emis(id) ON DELETE CASCADE,
          installment_no INTEGER NOT NULL,
          due_date TEXT NOT NULL,
          amount_minor INTEGER NOT NULL,
          principal_minor INTEGER NOT NULL DEFAULT 0,
          interest_minor INTEGER NOT NULL DEFAULT 0,
          balance_after_minor INTEGER NOT NULL DEFAULT 0,
          paid_date TEXT,
          status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','paid','overdue','skipped')),
          transaction_id TEXT REFERENCES transactions(id),
          updated_at_ms INTEGER NOT NULL,
          sync_status INTEGER NOT NULL DEFAULT 1,
          UNIQUE(emi_id, installment_no)
        );
        CREATE INDEX IF NOT EXISTS ix_emi_installments_due ON emi_installments(due_date, status);
        CREATE TABLE IF NOT EXISTS transaction_splits (
          id TEXT PRIMARY KEY,
          transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          category_id TEXT NOT NULL REFERENCES categories(id),
          amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
          note TEXT
        );
        CREATE INDEX IF NOT EXISTS ix_splits_txn ON transaction_splits(transaction_id);
        CREATE TABLE IF NOT EXISTS budget_alerts (
          id TEXT PRIMARY KEY,
          budget_id TEXT NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
          period_start TEXT NOT NULL,
          threshold_pct INTEGER NOT NULL,
          spent_minor INTEGER NOT NULL,
          fired_at INTEGER NOT NULL,
          UNIQUE(budget_id, period_start, threshold_pct)
        );
        CREATE TABLE IF NOT EXISTS budget_history (
          id TEXT PRIMARY KEY,
          budget_id TEXT NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
          period_start TEXT NOT NULL,
          period_end TEXT NOT NULL,
          limit_minor INTEGER NOT NULL,
          spent_minor INTEGER NOT NULL,
          UNIQUE(budget_id, period_start)
        );
        CREATE TABLE IF NOT EXISTS notifications (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL CHECK (type IN ('budget_alert','emi_due','categorize','salary','system')),
          title TEXT NOT NULL,
          body TEXT,
          ref_table TEXT,
          ref_id TEXT,
          created_at_ms INTEGER NOT NULL,
          read_at_ms INTEGER,
          sync_status INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS ix_notifications_created ON notifications(created_at_ms DESC);
      `);

      for (const [name, kind, sortOrder] of [
        ['Food', 'expense', 1], ['Travel', 'expense', 2], ['Shopping', 'expense', 3],
        ['Bills', 'expense', 4], ['Groceries', 'expense', 5], ['Entertainment', 'expense', 6],
        ['Health', 'expense', 7], ['Education', 'expense', 8], ['Transport', 'expense', 9],
        ['Utilities', 'expense', 10], ['SMS (UPI)', 'expense', 11], ['Other', 'both', 99],
        ['Salary', 'income', 100], ['Freelance', 'income', 101],
      ] as const) {
        const id = `cat_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
        db.run(
          `INSERT OR IGNORE INTO categories (id, name, kind, is_system, sort_order, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, 1, ?, ?, ?)`,
          [id, name, kind, sortOrder, Date.now(), Date.now()],
        );
      }

      const transactionColumns: Array<[string, string]> = [
        ['amount_minor', 'INTEGER NOT NULL DEFAULT 0'],
        ['direction', `TEXT NOT NULL DEFAULT 'expense'`],
        ['txn_at', 'INTEGER NOT NULL DEFAULT 0'],
        ['txn_date', `TEXT NOT NULL DEFAULT ''`],
        ['account_id', 'TEXT REFERENCES accounts(id)'],
        ['category_id', 'TEXT REFERENCES categories(id)'],
        ['note', 'TEXT'],
        ['tags', `TEXT NOT NULL DEFAULT '[]'`],
        ['receipt_uri', 'TEXT'],
        ['external_ref', 'TEXT'],
        ['raw_text', 'TEXT'],
        ['needs_categorization', 'INTEGER NOT NULL DEFAULT 0'],
        ['is_emi_payment', 'INTEGER NOT NULL DEFAULT 0'],
        ['emi_id', 'TEXT REFERENCES emis(id)'],
        ['deleted_at', 'INTEGER'],
        ['sync_status', 'INTEGER NOT NULL DEFAULT 1'],
        ['created_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
        ['updated_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ];
      transactionColumns.forEach(([name, definition]) => addColumn('transactions', name, definition));
      db.run(
        `UPDATE transactions
         SET amount_minor = CAST(ROUND(amount * 100) AS INTEGER),
             direction = CASE WHEN type = 'credit' THEN 'income' ELSE 'expense' END,
             txn_at = timestamp,
             txn_date = substr(date, 1, 10),
             external_ref = transaction_ref,
             note = description,
             needs_categorization = CASE WHEN prompt_state IN ('not_asked','asked') THEN 1 ELSE 0 END,
             created_at_ms = COALESCE(CAST(strftime('%s', created_at) AS INTEGER) * 1000, timestamp),
             updated_at_ms = COALESCE(CAST(strftime('%s', updated_at) AS INTEGER) * 1000, timestamp)`,
      );
      db.run(
        `UPDATE transactions
         SET category_id = (
           SELECT id FROM categories WHERE categories.name = transactions.category
         )
         WHERE category_id IS NULL`,
      );
      db.exec(`
        CREATE INDEX IF NOT EXISTS ix_txn_date_live ON transactions(txn_date) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS ix_txn_category_date ON transactions(category_id, txn_date) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS ix_txn_account_date ON transactions(account_id, txn_date) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS ix_txn_pending_category
          ON transactions(needs_categorization) WHERE needs_categorization = 1 AND deleted_at IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS ux_txn_external_ref
          ON transactions(account_id, external_ref) WHERE external_ref IS NOT NULL AND deleted_at IS NULL;
      `);

      const budgetColumns: Array<[string, string]> = [
        ['amount_minor', 'INTEGER NOT NULL DEFAULT 0'],
        ['category_id', 'TEXT REFERENCES categories(id)'],
        ['thresholds', `TEXT NOT NULL DEFAULT '[50,80,100]'`],
        ['hard_limit', 'INTEGER NOT NULL DEFAULT 0'],
        ['exclude_emis', 'INTEGER NOT NULL DEFAULT 1'],
        ['week_starts_on', 'INTEGER NOT NULL DEFAULT 1'],
        ['is_active', 'INTEGER NOT NULL DEFAULT 1'],
        ['deleted_at', 'INTEGER'],
        ['sync_status', 'INTEGER NOT NULL DEFAULT 1'],
        ['created_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
        ['updated_at_ms', 'INTEGER NOT NULL DEFAULT 0'],
      ];
      budgetColumns.forEach(([name, definition]) => addColumn('budgets', name, definition));
      db.run(`UPDATE budgets SET amount_minor = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount_minor = 0`);
      db.run(
        `UPDATE budgets SET category_id = (
           SELECT id FROM categories WHERE categories.name = budgets.category
         ) WHERE category IS NOT NULL AND category_id IS NULL`,
      );
      db.run(
        `UPDATE budgets SET
           created_at_ms = COALESCE(CAST(strftime('%s', created_at) AS INTEGER) * 1000, ?),
           updated_at_ms = COALESCE(CAST(strftime('%s', updated_at) AS INTEGER) * 1000, ?)
         WHERE created_at_ms = 0 OR updated_at_ms = 0`,
        [Date.now(), Date.now()],
      );
      db.run(
         `UPDATE budgets AS old SET deleted_at = ?
          WHERE old.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM budgets AS newer
              WHERE newer.deleted_at IS NULL
                AND newer.period = old.period
                AND COALESCE(newer.category_id, '') = COALESCE(old.category_id, '')
                AND (newer.updated_at_ms > old.updated_at_ms
                  OR (newer.updated_at_ms = old.updated_at_ms AND newer.id > old.id))
            )`,
         [Date.now()],
      );
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS ux_budgets_scope
          ON budgets(period, COALESCE(category_id, '')) WHERE deleted_at IS NULL;
        CREATE TRIGGER IF NOT EXISTS trg_transactions_sync_insert AFTER INSERT ON transactions
        WHEN NEW.sync_status = 1 BEGIN
          INSERT OR REPLACE INTO sync_outbox(id, table_name, row_id, operation, created_at_ms)
          VALUES (lower(hex(randomblob(16))), 'transactions', NEW.id, 'upsert', CAST(strftime('%s','now') AS INTEGER)*1000);
        END;
        CREATE TRIGGER IF NOT EXISTS trg_transactions_sync_update AFTER UPDATE ON transactions
        WHEN NEW.sync_status = 1 BEGIN
          INSERT OR REPLACE INTO sync_outbox(id, table_name, row_id, operation, created_at_ms)
          VALUES (lower(hex(randomblob(16))), 'transactions', NEW.id,
            CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
            CAST(strftime('%s','now') AS INTEGER)*1000);
        END;
      `);
      for (const table of [
        'accounts', 'categories', 'merchant_rules', 'budgets', 'income_sources',
        'income_entries', 'emis', 'emi_installments', 'notifications',
      ]) {
        const softDelete = !['emi_installments', 'notifications'].includes(table);
        const updateOperation = softDelete
          ? "CASE WHEN NEW.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END"
          : "'upsert'";
        db.exec(`
          CREATE TRIGGER IF NOT EXISTS trg_${table}_sync_insert AFTER INSERT ON ${table}
          WHEN NEW.sync_status = 1 BEGIN
            INSERT OR REPLACE INTO sync_outbox(id, table_name, row_id, operation, created_at_ms)
            VALUES (lower(hex(randomblob(16))), '${table}', NEW.id, 'upsert', CAST(strftime('%s','now') AS INTEGER)*1000);
          END;
          CREATE TRIGGER IF NOT EXISTS trg_${table}_sync_update AFTER UPDATE ON ${table}
          WHEN NEW.sync_status = 1 BEGIN
            INSERT OR REPLACE INTO sync_outbox(id, table_name, row_id, operation, created_at_ms)
            VALUES (lower(hex(randomblob(16))), '${table}', NEW.id, ${updateOperation},
              CAST(strftime('%s','now') AS INTEGER)*1000);
          END;
        `);
      }
      db.run(
        `INSERT INTO sync_metadata(key, value, updated_at_ms) VALUES ('schema_version', '4', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at_ms = excluded.updated_at_ms`,
        [Date.now()],
      );
      db.exec('PRAGMA user_version = 4;');
      db.run(`UPDATE settings SET value = ?, updated_at = datetime('now') WHERE key = 'app_version'`, ['4']);
    },
  },
];

export const runMigrations = (db: SyncDatabaseAdapter, currentVersionKey = 'app_version'): void => {
  let currentVersion = 0;
  try {
    const row = db.getFirst('SELECT value FROM settings WHERE key = ?', [currentVersionKey]) as { value: string } | undefined;
    currentVersion = Number(row?.value ?? 0);
  } catch {
    currentVersion = 0;
  }

  for (const migration of migrations) {
    if (migration.toVersion <= currentVersion) continue;
    migration.up(db);
    db.run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [currentVersionKey, String(migration.toVersion)]
    );
  }

  for (const [id, name, displayName, senderPattern] of defaultBanks) {
    db.run(
      `INSERT OR IGNORE INTO bank_configs (id, name, display_name, sender_pattern, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      [id, name, displayName, senderPattern, id === 'upi-generic' ? 1 : 0]
    );
  }
  for (const bank of registeredBanks) {
    for (const header of bank.headers) {
      db.run(
        `INSERT OR IGNORE INTO bank_senders (header, bank, category, enabled, created_at)
         VALUES (?, ?, ?, 0, datetime('now'))`,
        [header, bank.bank, bank.category],
      );
    }
  }
  const categoryRules: Array<[string, string, string]> = [
    ['food', 'zomato|swiggy|domino|pizza|kfc|restaurant|cafe', 'Food'],
    ['travel', 'uber|ola|rapido|irctc|makemytrip|ixigo|redbus|flight|metro', 'Travel'],
    ['bills', 'recharge|airtel|jio|vodafone|bsnl|broadband|bill', 'Bills'],
    ['shopping', 'amazon|flipkart|myntra|ajio|croma|reliance', 'Shopping'],
    ['groceries', 'bigbasket|blinkit|zepto|dmart|grocery|instamart', 'Groceries'],
    ['entertainment', 'netflix|spotify|hotstar|prime video|bookmyshow|pvr', 'Entertainment'],
  ];
  for (const [id, pattern, category] of categoryRules) {
    db.run(
      `INSERT OR IGNORE INTO category_rules (id, pattern, category, created_at) VALUES (?, ?, ?, datetime('now'))`,
      [`rule-${id}`, pattern, category]
    );
  }
};
