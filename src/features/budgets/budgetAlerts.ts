import notifee, { AndroidImportance } from '@notifee/react-native';
import { getBudgetRepository } from '../../db';

export const notifyCrossedBudgetThresholds = async (): Promise<void> => {
  const events = getBudgetRepository().recordCrossedThresholds();
  if (!events.length) return;
  const channelId = await notifee.createChannel({
    id: 'budget-alerts',
    name: 'Budget alerts',
    importance: AndroidImportance.DEFAULT,
  });
  for (const event of events) {
    await notifee.displayNotification({
      title: event.title,
      body: event.body,
      data: { budgetId: event.id, threshold: String(event.threshold) },
      android: { channelId, pressAction: { id: 'default' } },
    });
  }
};
