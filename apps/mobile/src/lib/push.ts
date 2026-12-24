import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export type PushState =
  | { status: 'on'; token: string }
  | {
      status: 'off';
      reason: 'no_project' | 'expo_go_android' | 'denied' | 'simulator' | 'error';
      message?: string;
    };

const projectId = (): string | undefined =>
  process.env.EXPO_PUBLIC_EAS_PROJECT_ID ||
  (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId;

/**
 * Ask for permission, get this device's Expo push token and register it with MERA. Free: Expo's
 * push service needs only a (free) Expo project id. Never throws; says why push is off instead.
 */
export async function enablePush(ask = true): Promise<PushState> {
  try {
    if (!Device.isDevice) return { status: 'off', reason: 'simulator' };
    if (Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient)
      return { status: 'off', reason: 'expo_go_android' };
    const id = projectId();
    if (!id) return { status: 'off', reason: 'no_project' };
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('recalls', {
        name: 'Recalls',
        importance: Notifications.AndroidImportance.MAX,
      });
      await Notifications.setNotificationChannelAsync('reminders', {
        name: 'Reminders',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return { status: 'off', reason: 'denied' };
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
    await api('POST', '/v1/push-tokens', {
      token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      app_version: Constants.expoConfig?.version,
    });
    return { status: 'on', token };
  } catch (e) {
    return { status: 'off', reason: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}

/** Tapping a push opens the item it is about (or the inbox). */
export function onNotificationTap(go: (path: string) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const data = r.notification.request.content.data as { item_id?: string; import_id?: string } | undefined;
    go(
      data?.item_id
        ? `/item/${data.item_id}`
        : data?.import_id
          ? `/add/receipt?id=${encodeURIComponent(data.import_id)}`
          : '/inbox',
    );
  });
  return () => sub.remove();
}
