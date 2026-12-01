import { DeviceEventEmitter, NativeModules, Platform, type EmitterSubscription, type NativeModule } from 'react-native';
import type { Category } from '../types';

export interface NativeSmsQueueItem {
  id: string;
  sender: string;
  body: string;
  timestamp: number;
  category?: Category;
  skipped: boolean;
  notificationShown: boolean;
  openCategorize: boolean;
  alreadyAdded: boolean;
}

interface SmsInboxNativeModule extends NativeModule {
  getPendingMessages(): Promise<NativeSmsQueueItem[]>;
  acknowledgeMessage(id: string): Promise<void>;
  scanInbox(sinceEpoch: number): Promise<NativeSmsQueueItem[]>;
  setEnabledSenders(headers: string[]): Promise<void>;
  setInboxScanSince(sinceEpoch: number): Promise<void>;
  startBackgroundSync(): Promise<void>;
}

const getModule = (): SmsInboxNativeModule => {
  if (Platform.OS !== 'android') {
    throw new Error('Bank SMS capture is available on Android only.');
  }
  const module = NativeModules.SmsInboxBridge as SmsInboxNativeModule | undefined;
  if (!module) {
    throw new Error('SMS inbox bridge is missing. Rebuild the Android development app after native changes.');
  }
  return module;
};

export const getPendingNativeSms = (): Promise<NativeSmsQueueItem[]> =>
  getModule().getPendingMessages();

export const acknowledgeNativeSms = (id: string): Promise<void> =>
  getModule().acknowledgeMessage(id);

export const scanNativeInbox = (sinceEpoch: number): Promise<NativeSmsQueueItem[]> =>
  getModule().scanInbox(sinceEpoch);

export const setEnabledSmsSenders = (headers: string[]): Promise<void> =>
  getModule().setEnabledSenders(headers);

export const setSmsInboxScanSince = (sinceEpoch: number): Promise<void> =>
  getModule().setInboxScanSince(sinceEpoch);

export const startSmsBackgroundSync = (): Promise<void> =>
  getModule().startBackgroundSync();

export const subscribeToSmsInbox = (listener: () => void): EmitterSubscription =>
  DeviceEventEmitter.addListener('smsInboxChanged', listener);
