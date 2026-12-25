import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AccountMenuProvider } from '../components/AccountMenu';
import { colors } from '../components/theme';
import { strings } from '../i18n';
import { ConfigProvider } from '../lib/config';
import { SessionProvider } from '../lib/session';
import { UnreadProvider } from '../lib/unread';

/** Screens opened from a tab slide in above the tab bar, with a back button. */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <ConfigProvider>
          <UnreadProvider>
            <AccountMenuProvider>
              <StatusBar style="dark" />
              <Stack
                screenOptions={{
                  headerBackTitle: 'Back',
                  headerTintColor: colors.accent,
                  headerTitleStyle: { color: colors.fg, fontWeight: '700' },
                  headerStyle: { backgroundColor: colors.surface },
                  headerShadowVisible: false,
                  contentStyle: { backgroundColor: colors.bg },
                }}
              >
                <Stack.Screen name="index" options={{ headerShown: false }} />
                <Stack.Screen name="sign-in" options={{ headerShown: false }} />
                <Stack.Screen name="sign-up" options={{ headerShown: false }} />
                <Stack.Screen name="forgot-password" options={{ headerShown: false }} />
                <Stack.Screen name="reset-password" options={{ headerShown: false }} />
                <Stack.Screen name="(tabs)" options={{ headerShown: false, title: strings.appName }} />
                <Stack.Screen name="inbox" options={{ title: strings.inbox.title }} />
                <Stack.Screen name="add/index" options={{ title: 'Choose a category' }} />
                <Stack.Screen name="add/[categoryId]" options={{ title: 'Add item' }} />
                <Stack.Screen name="add/recall" options={{ title: 'Add from a recall' }} />
                <Stack.Screen name="add/scan" options={{ title: 'Scan a barcode' }} />
                <Stack.Screen name="add/receipt" options={{ title: 'Add from a receipt' }} />
                <Stack.Screen name="add/email" options={{ title: 'Add from an order email' }} />
                <Stack.Screen name="item/[id]" options={{ title: '' }} />
                <Stack.Screen name="account/profile" options={{ title: strings.profile.title }} />
                <Stack.Screen name="account/notifications" options={{ title: strings.notifications.title }} />
                <Stack.Screen name="account/help" options={{ title: strings.help.title }} />
                <Stack.Screen name="account/privacy" options={{ title: strings.privacy.title }} />
                <Stack.Screen name="account/about" options={{ title: strings.about.title }} />
                <Stack.Screen name="account/coupons" options={{ title: strings.account.coupons }} />
                <Stack.Screen name="account/feedback" options={{ title: strings.feedback.title }} />
                <Stack.Screen name="account/feedback-thread" options={{ title: strings.feedback.title }} />
                <Stack.Screen name="coupon/[id]" options={{ title: '' }} />
                <Stack.Screen name="products/[slug]" options={{ title: '' }} />
                <Stack.Screen name="debug" options={{ title: strings.debug.title }} />
              </Stack>
            </AccountMenuProvider>
          </UnreadProvider>
        </ConfigProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
