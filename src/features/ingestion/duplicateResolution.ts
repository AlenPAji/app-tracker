import { getRawSmsRepository, getTransactionRepository } from '../../db';

export const markIncomingSmsAlreadyAdded = (input: {
  sender: string;
  body: string;
  epoch: number;
}): void => {
  const rawRepository = getRawSmsRepository();
  const raw = rawRepository.getExact(input.sender, input.body, input.epoch) ??
    rawRepository.create({
      sender: input.sender,
      body: input.body,
      timestamp: new Date(input.epoch).toISOString(),
      epoch: input.epoch,
    });

  const linkedTransaction = raw.parsedTransactionId
    ? getTransactionRepository().getById(raw.parsedTransactionId)
    : getTransactionRepository().getBySmsId(raw.id);
  if (linkedTransaction?.source === 'sms' && linkedTransaction.smsId === raw.id) {
    getTransactionRepository().delete(linkedTransaction.id);
  }
  rawRepository.updateStatus(raw.id, 'ignored');
};

export const markTransactionAlreadyAdded = (transactionId: string): void => {
  const transactionRepository = getTransactionRepository();
  const transaction = transactionRepository.getById(transactionId);
  if (!transaction) return;

  if (transaction.smsId) {
    getRawSmsRepository().updateStatus(transaction.smsId, 'ignored');
  }
  if (transaction.source === 'sms') {
    transactionRepository.delete(transaction.id);
  }
};
