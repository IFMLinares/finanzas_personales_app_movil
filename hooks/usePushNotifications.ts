import { useState, useEffect } from 'react';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import { systemService } from '../services/systemService';

export interface PushNotificationState {
  notification?: any;
  expoPushToken?: string;
  devicePushToken?: string;
}

export const usePushNotifications = () => {
  const [notificationState, setNotificationState] = useState<PushNotificationState>({});

  useEffect(() => {
    if (Platform.OS === 'web' || isRunningInExpoGo()) return;

    let active = true;
    const subscriptions: { remove: () => void }[] = [];
    const initialize = async () => {
      // Avoid loading unsupported push APIs at all in Expo Go and on web.
      const Notifications = await import('expo-notifications');
      if (!active) return;
      subscriptions.push(Notifications.addNotificationReceivedListener(notification => {
        if (active) setNotificationState(previous => ({ ...previous, notification }));
      }));
      if (!Device.isDevice) return;

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'default',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#FF231F7C',
        });
      }
      if (!active) return;
      let { status } = await Notifications.getPermissionsAsync();
      if (!active) return;
      if (status !== 'granted') {
        ({ status } = await Notifications.requestPermissionsAsync());
      }
      if (!active || status !== 'granted') return;

      const token = (await Notifications.getDevicePushTokenAsync()).data;
      if (!active) return;
      setNotificationState(previous => ({ ...previous, devicePushToken: token }));
      await systemService.registerDeviceToken(token, Platform.OS as 'android' | 'ios');
    };

    void initialize().catch(error => {
      if (active) console.error('[NOTIF] Error initializing push notifications:', error);
    });

    return () => {
      active = false;
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, []);

  return notificationState;
};
