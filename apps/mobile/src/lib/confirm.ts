import { Alert, Platform } from 'react-native';

/** Ask before something that cannot be undone. On the web, Alert has no buttons, so the browser asks. */
export function confirm(
  title: string,
  message: string | undefined,
  yes: string,
  no: string,
): Promise<boolean> {
  if (Platform.OS === 'web')
    return Promise.resolve(globalThis.confirm?.(message ? `${title}\n\n${message}` : title) ?? false);
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: no, style: 'cancel', onPress: () => resolve(false) },
      { text: yes, style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}
