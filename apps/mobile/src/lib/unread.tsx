import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api } from './api';
import { useSession } from './session';

const UnreadContext = createContext<{ unread: number; refresh(): void }>({
  unread: 0,
  refresh: () => undefined,
});

/** The unread alert count for the Alerts tab badge: checked every 15 seconds and when the app comes back. */
export function UnreadProvider({ children }: { children: ReactNode }) {
  const { signedIn } = useSession();
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => {
    if (!signedIn) return;
    api<{ unread: number }>('GET', '/v1/inbox/unread-count').then(
      (r) => setUnread(r.unread),
      () => undefined,
    );
  }, [signedIn]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15_000);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && refresh());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [refresh]);
  return <UnreadContext.Provider value={{ unread, refresh }}>{children}</UnreadContext.Provider>;
}

export const useUnread = () => useContext(UnreadContext);
