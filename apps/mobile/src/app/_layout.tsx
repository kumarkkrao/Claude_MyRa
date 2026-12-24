import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ConfigProvider } from '../lib/config';
import { SessionProvider } from '../lib/session';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <ConfigProvider>
          <StatusBar style="auto" />
          <Stack screenOptions={{ headerBackTitle: 'Back' }}>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="sign-in" options={{ title: 'Sign in', headerShown: false }} />
            <Stack.Screen name="home" options={{ title: 'MERA', headerBackVisible: false }} />
            <Stack.Screen name="add/index" options={{ title: 'Choose a category' }} />
            <Stack.Screen name="add/[categoryId]" options={{ title: 'Add item' }} />
            <Stack.Screen name="add/recall" options={{ title: 'Add from a recall link' }} />
            <Stack.Screen name="add/scan" options={{ title: 'Scan a barcode' }} />
            <Stack.Screen name="add/receipt" options={{ title: 'Add from a receipt' }} />
            <Stack.Screen name="add/email" options={{ title: 'Add from an order email' }} />
            <Stack.Screen name="item/[id]" options={{ title: '' }} />
            <Stack.Screen name="inbox" options={{ title: 'Alerts' }} />
            <Stack.Screen name="debug" options={{ title: 'Debug' }} />
          </Stack>
        </ConfigProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
