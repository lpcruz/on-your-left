import { createContext, useContext, useEffect, useState } from 'react';

const AuthContext = createContext(null);

const API = import.meta.env.VITE_API_BASE ?? '';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = loading, null = logged out

  useEffect(() => {
    fetch(`${API}/auth/me`, { credentials: 'include' })
      .then((r) => r.json())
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

export function useAuth() {
  return useContext(AuthContext);
}
