import { api, setAuthToken, setUnauthorizedHandler } from '../api/client.js';
import type { SessionUser, User } from '../api/types.js';

const STORAGE_KEY = 'emby-guide.session';

interface StoredSession {
  token: string;
  user: SessionUser;
}

function readStored(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

export const auth = $state<{ session: StoredSession | null; users: User[]; usersError: boolean }>({
  session: readStored(),
  users: [],
  usersError: false,
});

if (auth.session) {
  setAuthToken(auth.session.token);
  // Sessions persisted before admin-aware UI was introduced have no
  // `isAdmin` property. Refresh it from the authenticated server session.
  void api<{ user: Pick<SessionUser, 'id' | 'name' | 'isAdmin'> }>('/api/auth/session')
    .then(({ user }) => {
      if (!auth.session || auth.session.user.id !== user.id) return;
      auth.session = {
        ...auth.session,
        user: { ...auth.session.user, name: user.name, isAdmin: user.isAdmin },
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(auth.session));
    })
    .catch(() => {
      // The global unauthorized handler handles expired sessions; transient
      // failures leave the existing session usable as a regular user.
    });
}

setUnauthorizedHandler(() => {
  clearSession();
});

function clearSession(): void {
  auth.session = null;
  setAuthToken(null);
  localStorage.removeItem(STORAGE_KEY);
}

export async function loadUsers(): Promise<void> {
  auth.usersError = false;
  try {
    auth.users = await api<User[]>('/api/users');
  } catch {
    auth.usersError = true;
  }
}

export async function login(
  username: string,
  password?: string,
  beforeCommit?: () => void | Promise<void>,
): Promise<void> {
  const res = await api<{ token: string; user: SessionUser }>('/api/auth/login', {
    method: 'POST',
    body: { username, password },
  });
  await beforeCommit?.();
  auth.session = { token: res.token, user: res.user };
  setAuthToken(res.token);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(auth.session));
}

export async function logout(): Promise<void> {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // best effort
  }
  clearSession();
}
