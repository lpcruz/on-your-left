import { createContext, useContext, useEffect, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { User } from '../types';

interface Auth {
  user: User | null | undefined;
  setUser: Dispatch<SetStateAction<User | null | undefined>>;
  logout: () => Promise<void>;
  disconnect: () => Promise<boolean>;
  loading: boolean;
}

const AuthContext = createContext<Auth | null>(null);

const API = import.meta.env.VITE_API_BASE ?? '';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = loading, null = logged out

  useEffect(() => {
    fetch(`${API}/auth/me`, { credentials: 'include' })
      .then((r) => r.json() as Promise<{ user?: User | null }>)
      .then(({ user }) => setUser(user ?? null))
      .catch(() => setUser(null));
  }, []);

  async function logout() {
    await fetch(`${API}/auth/logout`, { method: 'POST', credentials: 'include' });
    setUser(null);
  }

  /** Revoke Strava access and delete our copy of the user's data. Returns true on success. */
  async function disconnect() {
    const res = await fetch(`${API}/auth/disconnect`, { method: 'POST', credentials: 'include' });
    if (res.ok) setUser(null);
    return res.ok;
  }

  return (
    <AuthContext.Provider value={{ user, setUser, logout, disconnect, loading: user === undefined }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): Auth {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
