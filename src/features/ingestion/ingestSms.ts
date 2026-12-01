import { getCategoryRepository, getPromptRepository, getRawSmsRepository, getTransactionRepository } from '../../db';
import { parseSms } from '../../parser';
import type { Category, Transaction } from '../../types';
import { publishNewTransaction } from './transactionEvents';
import { showCategorizePrompt } from './promptNotifications';
import { notifyCrossedBudgetThresholds } from '../budgets/budgetAlerts';
import { markIncomingSmsAlreadyAdded } from './duplicateResolution';
import { isTransactionWithinTrackingWindow } from './trackingWindow';
import {
  acknowledgeNativeSms,
  getPendingNativeSms,
  scanNativeInbox,
  type NativeSmsQueueItem,
} from '../../native/smsInbox';

export interface IncomingSms {
  sender: string;
  body: string;
  epoch: number;
  category?: Category;
  skipped?: boolean;
  notificationShown?: boolean;
  openCategorize?: boolean;
  alreadyAdded?: boolean;
  inAppPrompt?: boolean;
  ignoreBeforeEpoch?: number;
}

/**
 * Persists the raw message before parsing so an unsupported bank format can
 * be repaired later without losing the original SMS.
 */
export const ingestSmsMessage = (message: IncomingSms): Transaction | null => {
  if (message.alreadyAdded) {
    markIncomingSmsAlreadyAdded(message);
    return null;
  }

  const rawRepository = getRawSmsRepository();
  const raw = rawRepository.getExact(message.sender, message.body, message.epoch) ??
    rawRepository.create({
      sender: message.sender,
      body: message.body,
      timestamp: new Date(message.epoch).toISOString(),
      epoch: message.epoch,
    });

  const transactionRepository = getTransactionRepository();
  if (raw.status === 'parsed' && raw.parsedTransactionId) {
    const existing = transactionRepository.getById(raw.parsedTransactionId);
    if (existing) {
      applyNativeDecision(existing, message);
      if (message.openCategorize && existing.promptState !== 'answered') {
        publishNewTransaction(transactionRepository.getById(existing.id) ?? existing);
      }
      return existing;
    }
  }

  const existingForRaw = transactionRepository.getBySmsId(raw.id);
  if (existingForRaw) {
    rawRepository.updateStatus(raw.id, 'parsed', existingForRaw.id);
    applyNativeDecision(existingForRaw, message);
    if (message.openCategorize && existingForRaw.promptState !== 'answered') {
      publishNewTransaction(transactionRepository.getById(existingForRaw.id) ?? existingForRaw);
    }
    return existingForRaw;
  }

  const parsed = parseSms(message.body, {
    sender: message.sender,
    receivedAt: message.epoch,
  });

  if (!parsed) {
    rawRepository.updateStatus(raw.id, 'unparsed');
    return null;
  }
  if (
    message.ignoreBeforeEpoch !== undefined &&
    !isTransactionWithinTrackingWindow(parsed.timestamp ?? message.epoch, message.ignoreBeforeEpoch)
  ) {
    rawRepository.updateStatus(raw.id, 'ignored');
    return null;
  }

  const merchantCategory = getCategoryRepository().getMerchantRule(parsed.merchant);
  const initialCategory = merchantCategory ?? parsed.category;
  const duplicate = parsed.transactionRef
    ? transactionRepository.getByTransactionRef(parsed.transactionRef)
    : null;
  if (duplicate) {
    rawRepository.updateStatus(raw.id, 'parsed', duplicate.id);
    applyNativeDecision(duplicate, message);
    if (message.openCategorize && duplicate.promptState !== 'answered') {
      publishNewTransaction(transactionRepository.getById(duplicate.id) ?? duplicate);
    }
    return duplicate;
  }

  const transaction = transactionRepository.create({
    smsId: raw.id,
    amount: parsed.amount,
    currency: 'INR',
    type: parsed.type,
    category: initialCategory,
    merchant: parsed.merchant,
    transactionRef: parsed.transactionRef,
    accountLast4: parsed.accountLast4,
    balanceAfter: parsed.balanceAfter,
    date: new Date(parsed.timestamp ?? message.epoch).toISOString(),
    timestamp: parsed.timestamp ?? message.epoch,
    source: 'sms',
    matchedSender: parsed.bankId,
    categorySource: merchantCategory ? 'rule' : 'pending',
    promptState: merchantCategory ? 'answered' : 'not_asked',
  });
  if (transaction.type === 'debit') {
    void notifyCrossedBudgetThresholds().catch((error: unknown) => {
      console.error('[Budget] Could not notify crossed budget thresholds', error);
    });
  }
  rawRepository.updateStatus(raw.id, 'parsed', transaction.id);
  applyNativeDecision(transaction, message);
  const updated = transactionRepository.getById(transaction.id) ?? transaction;
  const shouldPrompt = !merchantCategory && getPromptRepository().shouldPrompt(transaction);
  if (shouldPrompt && !message.category && !message.skipped) {
    getPromptRepository().markAsked(transaction.id);
    if (message.openCategorize || message.inAppPrompt || !message.notificationShown) {
      publishNewTransaction(updated);
    }
    if (!message.notificationShown && !message.inAppPrompt) {
      void showCategorizePrompt(updated).catch((error: unknown) => {
        console.error('[SMS] Could not show categorization notification', error);
      });
    }
  }
  return updated;
};

const applyNativeDecision = (transaction: Transaction, message: IncomingSms): void => {
  const prompts = getPromptRepository();
  if (message.category) {
    if (transaction.category !== message.category || transaction.promptState !== 'answered') {
      prompts.recordCategory(transaction, message.category);
    }
    return;
  }
  if (message.skipped) {
    prompts.markSnoozed(transaction.id);
    return;
  }
};

const toIncomingSms = (
  item: NativeSmsQueueItem,
  notificationShown = item.notificationShown,
  inAppPrompt = false,
  ignoreBeforeEpoch?: number,
): IncomingSms => ({
  sender: item.sender,
  body: item.body,
  epoch: item.timestamp,
  category: item.category,
  skipped: item.skipped,
  notificationShown,
  openCategorize: item.openCategorize,
  alreadyAdded: item.alreadyAdded,
  inAppPrompt,
  ignoreBeforeEpoch,
});

export const drainNativeSmsQueue = async (sinceEpoch: number): Promise<void> => {
  const items = await getPendingNativeSms();
  for (const item of items) {
    if (item.timestamp >= sinceEpoch) {
      ingestSmsMessage(toIncomingSms(item, item.notificationShown, false, sinceEpoch));
    }
    await acknowledgeNativeSms(item.id);
  }
};

export const scanAndIngestSmsInbox = async (
  sinceEpoch: number,
  transactionNotBeforeEpoch = sinceEpoch,
): Promise<number> => {
  const items = await scanNativeInbox(sinceEpoch);
  for (const item of items) {
    ingestSmsMessage(toIncomingSms(item, false, true, transactionNotBeforeEpoch));
  }
  getRawSmsRepository().setLastProcessedEpoch(Date.now());
  return items.length;
};
