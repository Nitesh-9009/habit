import { useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "../api";
import { cloudSignIn, cloudSignUp } from "../cloudClient";
import type { User } from "../types";

type Props = {
  onSignedIn: (user: User) => void;
  /** No Node API to talk to, so Supabase Auth is used directly. */
  cloud: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function Auth({ onSignedIn, cloud }: Props) {
  // The installed app and the static build talk to Supabase directly; a site
  // with its Node server uses that instead.
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  function switchMode(next: "in" | "up") {
    setMode(next);
    setError("");
    setNotice("");
    setConfirm("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();

    if (!address || !password) {
      setError("Enter your email and password.");
      return;
    }
    if (mode === "up") {
      if (!EMAIL_RE.test(address)) {
        setError("Enter a valid email address.");
        return;
      }
      if (password.length < 6) {
        setError("Use a password with at least 6 characters.");
        return;
      }
      if (password !== confirm) {
        setError("The two passwords do not match.");
        return;
      }
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await authenticate(address, password);
      if (mode === "up") {
        if (result.pending) {
          setPassword("");
          setConfirm("");
          setMode("in");
          setNotice(result.message || "Check your email to confirm your account.");
          return;
        }
        if (!result.user) throw new ApiError(500, "Could not create the account. Try again.");
        onSignedIn(result.user);
      } else {
        if (!result.user) throw new ApiError(500, "Could not sign in. Try again.");
        onSignedIn(result.user);
      }
      setPassword("");
      setConfirm("");
    } catch (requestError) {
      setError(
        requestError instanceof ApiError
          ? requestError.message
          : requestError instanceof Error && requestError.message
            ? requestError.message
            : "Could not reach the server. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  /**
   * Sign in with the Node API when the site has one. A static host answers
   * /api with 404 (or with its app shell), so a 404 falls back to Supabase
   * instead of stranding the user on an error.
   */
  async function authenticate(
    address: string,
    password: string,
  ): Promise<{ user?: User; pending?: boolean; message?: string }> {
    const viaSupabase = () =>
      mode === "up" ? cloudSignUp(address, password) : cloudSignIn(address, password);

    if (cloud) return viaSupabase();

    try {
      return mode === "up"
        ? await api.register(address, password)
        : await api.login(address, password);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return viaSupabase();
      throw error;
    }
  }

  const label = mode === "up" ? "Create account" : "Sign in";

  return (
    <main className="auth">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>Habits</span>
        </div>

        <h1>Build habits that stick.</h1>
        <p className="auth-sub">
          {mode === "up"
            ? "Create an account to start tracking your habits."
            : "Sign in to see today’s habits and your streaks."}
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
            <label htmlFor="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              placeholder={mode === "up" ? "At least 6 characters" : undefined}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          {mode === "up" ? (
            <div className="field">
              <label htmlFor="confirm">Confirm password</label>
              <input
                id="confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            </div>
          ) : null}

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          {notice ? (
            <p className="form-notice" role="status">
              {notice}
            </p>
          ) : null}

          <button className="btn primary block" type="submit" disabled={busy}>
            {busy ? "One moment…" : label}
          </button>
        </form>

        <p className="note">
          Accounts are stored in Supabase. Your habits sync across every device you
          sign in from.
        </p>
      </div>
    </main>
  );
}
