import { useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "../api";
import type { User } from "../types";

type Props = { onSignedIn: (user: User) => void };

export function Auth({ onSignedIn }: Props) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [username, setUsername] = useState("");
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function switchMode(next: "in" | "up") {
    setMode(next);
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = username.trim().toLowerCase();
    if (!name || !passcode) {
      setError("Enter a username and a passcode.");
      return;
    }
    if (passcode.length < 4) {
      setError("Use a passcode with at least 4 characters.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result =
        mode === "up"
          ? await api.register(name, passcode)
          : await api.login(name, passcode);
      setPasscode("");
      onSignedIn(result.user);
    } catch (requestError) {
      setError(
        requestError instanceof ApiError
          ? requestError.message
          : "Could not reach the server. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>Habits</span>
        </div>

        <h1>Build habits that stick.</h1>
        <p className="auth-sub">
          Sign in to see today&rsquo;s habits and your streaks.
        </p>

        <div className="tabs" role="tablist" aria-label="Account">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "in"}
            onClick={() => switchMode("in")}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "up"}
            onClick={() => switchMode("up")}
          >
            Create account
          </button>
        </div>

        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="passcode">Passcode</label>
            <input
              id="passcode"
              name="passcode"
              type="password"
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
            />
          </div>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="btn primary block" type="submit" disabled={busy}>
            {busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
          </button>
        </form>

        <p className="note">
          Your habits are stored in a SQLite database on your own server and sync
          across every device you sign in from.
        </p>
      </div>
    </main>
  );
}
