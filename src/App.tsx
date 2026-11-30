import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { cloudSignOut, restoreCloudSession } from "./cloudClient";
import { isNativeApp } from "./platform";
import { Auth } from "./screens/Auth";
import { Dashboard } from "./screens/Dashboard";
import type { Theme, User } from "./types";

function resolveTheme(): Theme {
  try {
    const saved = localStorage.getItem("daily-habits:theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [theme, setTheme] = useState<Theme>(resolveTheme);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    // The installed app keeps its Supabase session on the phone; the website
    // asks its own server who is signed in.
    const session = isNativeApp()
      ? restoreCloudSession()
      : api.me().then((result) => result.user);

    session
      .then((next) => {
        if (!cancelled) setUser(next);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      try {
        localStorage.setItem("daily-habits:theme", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const notify = useCallback((message: string) => setToast(message), []);

  const signOut = useCallback(async () => {
    if (isNativeApp()) {
      cloudSignOut();
      setUser(null);
      return;
    }
    try {
      await api.logout();
    } catch {
      // The local session is cleared even if the request fails.
    }
    setUser(null);
  }, []);

  const signedIn = useCallback((next: User) => setUser(next), []);

  if (user === undefined) {
    return (
      <div className="boot">
        <span className="brand-mark" aria-hidden="true" />
        <span>Loading habits…</span>
      </div>
    );
  }

  return (
    <>
      {user ? (
        <Dashboard
          user={user}
          theme={theme}
          onToggleTheme={toggleTheme}
          onSignOut={signOut}
          notify={notify}
        />
      ) : (
        <Auth onSignedIn={signedIn} />
      )}
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </>
  );
}
