import { getAccountRepository, getBudgetRepository, getCategoryRepository, getEmiRepository, getIncomeRepository, getSyncOutboxRepository, getTransactionRepository } from './index';
import type { EmiPlan, IncomeSource, LocalAccount, LocalBudget, LocalCategory } from './repositories/FinanceRepository';
import type { PendingSyncChange } from './repositories/SyncOutboxRepository';
import type { Transaction, UpsertTransactionInput } from '../types';

export interface ExpenseDataSource {
  listTransactions(filter?: {
    type?: 'debit' | 'credit';
    category?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    needsCategory?: boolean;
    limit?: number;
  }): Promise<Transaction[]>;
  saveTransaction(input: UpsertTransactionInput): Promise<Transaction>;
  updateTransaction(id: string, input: Partial<UpsertTransactionInput>): Promise<Transaction | null>;
  deleteTransaction(id: string): Promise<void>;
  listCategories(): Promise<LocalCategory[]>;
  listBudgets(): Promise<LocalBudget[]>;
  saveBudget(input: Parameters<ReturnType<typeof getBudgetRepository>['save']>[0]): Promise<LocalBudget>;
  listAccounts(): Promise<LocalAccount[]>;
  saveAccount(input: Parameters<ReturnType<typeof getAccountRepository>['save']>[0]): Promise<LocalAccount>;
  listIncomeSources(): Promise<IncomeSource[]>;
  saveIncomeSource(input: Parameters<ReturnType<typeof getIncomeRepository>['save']>[0]): Promise<IncomeSource>;
  listEmis(): Promise<EmiPlan[]>;
  saveEmi(input: Parameters<ReturnType<typeof getEmiRepository>['save']>[0]): Promise<EmiPlan>;
  listPendingChanges(): Promise<PendingSyncChange[]>;
  acknowledgeChange(tableName: string, rowId: string): Promise<void>;
  recordSyncFailure(tableName: string, rowId: string, message: string): Promise<void>;
}

export class LocalExpenseDataSource implements ExpenseDataSource {
  async listTransactions(filter?: Parameters<ExpenseDataSource['listTransactions']>[0]): Promise<Transaction[]> {
    return getTransactionRepository().getAll(filter);
  }

  async saveTransaction(input: UpsertTransactionInput): Promise<Transaction> {
    return getTransactionRepository().create(input);
  }

  async updateTransaction(id: string, input: Partial<UpsertTransactionInput>): Promise<Transaction | null> {
    return getTransactionRepository().update(id, input);
  }

  async deleteTransaction(id: string): Promise<void> {
    getTransactionRepository().delete(id);
  }

  async listCategories(): Promise<LocalCategory[]> {
    return getCategoryRepository().getAll();
  }

  async listBudgets(): Promise<LocalBudget[]> {
    return getBudgetRepository().getAll();
  }

  async saveBudget(input: Parameters<ReturnType<typeof getBudgetRepository>['save']>[0]): Promise<LocalBudget> {
    return getBudgetRepository().save(input);
  }

  async listAccounts(): Promise<LocalAccount[]> {
    return getAccountRepository().getAll();
  }

  async saveAccount(input: Parameters<ReturnType<typeof getAccountRepository>['save']>[0]): Promise<LocalAccount> {
    return getAccountRepository().save(input);
  }

  async listIncomeSources(): Promise<IncomeSource[]> {
    return getIncomeRepository().getAll();
  }

  async saveIncomeSource(input: Parameters<ReturnType<typeof getIncomeRepository>['save']>[0]): Promise<IncomeSource> {
    return getIncomeRepository().save(input);
  }

  async listEmis(): Promise<EmiPlan[]> {
    return getEmiRepository().getAll();
  }

  async saveEmi(input: Parameters<ReturnType<typeof getEmiRepository>['save']>[0]): Promise<EmiPlan> {
    return getEmiRepository().save(input);
  }

  async listPendingChanges(): Promise<PendingSyncChange[]> {
    return getSyncOutboxRepository().getPending();
  }

  async acknowledgeChange(tableName: string, rowId: string): Promise<void> {
    getSyncOutboxRepository().acknowledge(tableName, rowId);
  }

  async recordSyncFailure(tableName: string, rowId: string, message: string): Promise<void> {
    getSyncOutboxRepository().recordFailure(tableName, rowId, message);
  }
}

let localDataSource: LocalExpenseDataSource | undefined;

export const getExpenseDataSource = (): ExpenseDataSource => {
  localDataSource ??= new LocalExpenseDataSource();
  return localDataSource;
};
