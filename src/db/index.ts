/**
 * Database initialization — single shared SQLite instance.
 */

import * as SQLite from 'expo-sqlite';
import { getDatabasePath, SCHEMA_VERSION, runMigrations } from './migrations';
import { adaptSyncDatabase, type SyncDatabaseAdapter } from './SyncDatabaseAdapter';
import { TransactionRepository } from './repositories/TransactionRepository';
import { RawSmsRepository } from './repositories/RawSmsRepository';
import { SyncOutboxRepository } from './repositories/SyncOutboxRepository';
import { PromptRepository } from './repositories/PromptRepository';
import { BankSenderRepository } from './repositories/BankSenderRepository';
import { AccountRepository, BudgetRepository, CategoryRepository, EmiRepository, IncomeRepository, NotificationRepository } from './repositories/FinanceRepository';

let instance: SyncDatabaseAdapter | null = null;

export const openDatabase = (): SyncDatabaseAdapter => {
  if (instance) {
    return instance;
  }
  instance = adaptSyncDatabase(SQLite.openDatabaseSync(getDatabasePath(), { enableChangeListener: true }));
  runMigrations(instance);
  console.log(`[DB] Opened database: ${getDatabasePath()}`);
  return instance;
};

export const getTransactionRepository = () => new TransactionRepository(openDatabase());
export const getRawSmsRepository = () => new RawSmsRepository(openDatabase());
export const getPromptRepository = () => new PromptRepository(openDatabase());
export const getBankSenderRepository = () => new BankSenderRepository(openDatabase());
export const getAccountRepository = () => new AccountRepository(openDatabase());
export const getBudgetRepository = () => new BudgetRepository(openDatabase());
export const getCategoryRepository = () => new CategoryRepository(openDatabase());
export const getNotificationRepository = () => new NotificationRepository(openDatabase());
export const getIncomeRepository = () => new IncomeRepository(openDatabase());
export const getEmiRepository = () => new EmiRepository(openDatabase());
export const getSyncOutboxRepository = () => new SyncOutboxRepository(openDatabase());

export const closeDatabase = (): void => {
  if (instance) {
    instance.closeSync();
    instance = null;
    console.log('[DB] Database closed');
  }
};

export { SCHEMA_VERSION };