import { useState } from "react";
import { api } from "./api.js";
import { go } from "./router.js";
import { useSession } from "./session.js";
import { query } from "./ui.jsx";

const DEMO = [
  ["asha", "Asha, a customer", "Has tickets for tomorrow"],
  ["ravi", "Ravi, a customer", "Starts with nothing"],
  ["usher", "Gate usher", "Scans tickets"],
  ["admin", "Admin", "Shows, films, refunds"],
];

export default function Auth() {
  const { login, config } = useSession();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const next = query().get("next") || "/";

  async function enter(path, body) {
    setBusy(true);
    setError("");
    try {
      const data = await api(path, { body });
      login(data);
      go(next.startsWith("/") ? next : "/");
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <div className="auth">
      <div className="auth-art curtain">
        <h1>Your seat is waiting.</h1>
        <p>Log in to hold seats, pay and get your QR ticket.</p>
      </div>
      <div className="auth-form">
        <div className="tabs" role="tablist" style={{ marginBottom: 0 }}>
          <button role="tab" aria-selected={mode === "login"} onClick={() => setMode("login")}>
            Log in
          </button>
          {!config.demo && (
            <button role="tab" aria-selected={mode === "signup"} onClick={() => setMode("signup")}>
              Sign up
            </button>
          )}
        </div>
        <form
          style={{ display: "grid", gap: 14 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === "login") enter("/auth/login", { email: form.email, password: form.password });
            else enter("/auth/register", form);
          }}
        >
          {mode === "signup" && (
            <label className="field">
              Your name
              <input className="input" value={form.name} onChange={set("name")} autoComplete="name" required minLength={2} />
            </label>
          )}
          <label className="field">
            Email
            <input className="input" type="email" value={form.email} onChange={set("email")} autoComplete="email" required />
          </label>
          <label className="field">
            Password
            <input
              className="input"
              type="password"
              value={form.password}
              onChange={set("password")}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "signup" ? 8 : 1}
            />
          </label>
          {mode === "signup" && <span className="faint" style={{ fontSize: 13 }}>At least 8 characters.</span>}
          {error && <div className="error" role="alert">{error}</div>}
          <button className="btn" disabled={busy}>
            {mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>
        {config.demo && (
          <div className="demo-box">
            <b>Public demo: sign in with one click</b>
            <div className="btns">
              {DEMO.map(([who, name, note]) => (
                <button key={who} className="btn ghost" style={{ display: "grid", gap: 2, textAlign: "left", justifyItems: "start", justifyContent: "stretch", fontSize: 18 }} disabled={busy} onClick={() => enter("/auth/demo", { who })}>
                  {name}
                  <small style={{ font: "500 13px var(--body)", color: "var(--dim)" }}>{note}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
