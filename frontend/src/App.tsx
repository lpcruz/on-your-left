import { createContext, useContext } from 'react';
import type { Theme } from './hooks/useTheme';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { useTheme } from './hooks/useTheme';
import { AuthProvider } from './context/AuthContext';
import Home from './pages/Home';
import ProfilePage from './pages/ProfilePage';
import AdminPage from './pages/AdminPage';

export const ThemeContext = createContext<Theme>({ theme: 'dark', toggle: () => {}, isDark: true });
export const useThemeContext = () => useContext(ThemeContext);

export default function App() {
  const themeValue = useTheme();

  return (
    <ThemeContext.Provider value={themeValue}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/admin" element={<AdminPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeContext.Provider>
  );
}
