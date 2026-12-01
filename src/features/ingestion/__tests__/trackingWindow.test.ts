import { getSmsTrackingStartEpoch, isTransactionWithinTrackingWindow } from '../trackingWindow';

describe('SMS tracking window', () => {
  test('starts at local midnight on the first day of the current month', () => {
    const now = new Date(2026, 11, 2, 1, 9, 41, 720).getTime();

    expect(getSmsTrackingStartEpoch('current_month', now))
      .toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime());
  });

  test('starts exactly now when historical import is skipped', () => {
    const now = new Date(2026, 11, 2, 1, 9, 41, 720).getTime();

    expect(getSmsTrackingStartEpoch('from_now', now)).toBe(now);
  });

  test('excludes a delayed SMS whose parsed transaction date predates tracking', () => {
    const trackingSince = new Date(2026, 11, 1).getTime();
    const previousMonthTransaction = new Date(2026, 10, 30, 23, 59).getTime();

    expect(isTransactionWithinTrackingWindow(previousMonthTransaction, trackingSince)).toBe(false);
    expect(isTransactionWithinTrackingWindow(trackingSince, trackingSince)).toBe(true);
  });
});
