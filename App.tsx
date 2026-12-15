import 'react-native-url-polyfill/auto';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { AppProvider, useApp } from './src/store/appStore';
import { AuthProvider } from './src/store/authStore';
import { MessagesProvider } from './src/store/messagesStore';
import { ToastProvider } from './src/components/ui/Toast';
import { RootNavigator } from './src/navigation/RootNavigator';
import { initMonitoring } from './src/lib/monitoring';

initMonitoring();

function ThemedStatusBar() {
  const { isDark } = useApp();
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <KeyboardProvider>
        <AppProvider>
          <AuthProvider>
            <MessagesProvider>
              <ToastProvider>
                <ThemedStatusBar />
                <RootNavigator />
              </ToastProvider>
            </MessagesProvider>
          </AuthProvider>
        </AppProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}
