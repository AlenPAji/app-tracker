export type SmsTrackingStart = 'current_month' | 'from_now';

export const getSmsTrackingStartEpoch = (
  start: SmsTrackingStart,
  nowEpoch = Date.now(),
): number => {
  if (start === 'from_now') return nowEpoch;

  const monthStart = new Date(nowEpoch);
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  return monthStart.getTime();
};

export const isTransactionWithinTrackingWindow = (
  transactionEpoch: number,
  trackingSinceEpoch: number,
): boolean => transactionEpoch >= trackingSinceEpoch;
