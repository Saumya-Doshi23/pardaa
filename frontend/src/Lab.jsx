import { useState } from "react";
import { useSession } from "./session.js";

const SCENARIOS = [
  ["same-seat", "Everyone taps one seat", "Visitors all press Hold on seat B5 at the same instant."],
  ["groups", "Groups fight over rows", "Groups of three ask for overlapping seats, some in opposite order."],
  ["double-pay", "Ten taps on Pay", "One booking, ten payment requests at once, half sharing a request id."],
  ["expiry", "A hold runs out", "A seat held for 3 seconds is refused, then taken once the hold ends."],
];

export default function Lab() {
  const { call } = useSession();
  const [pick, setPick] = useState("same-seat");
  const [people, setPeople] = useState(20);
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const crowd = pick === "same-seat" || pick === "groups";

  async function go() {
    setBusy(true);
    setError("");
    setRun(null);
    try {
      setRun(await call("/lab/race", { body: { scenario: pick, people } }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const won = run?.results.filter((r) => r.ok).length;

  return (
    <div className="wrap section">
      <h1 style={{ fontSize: "clamp(40px,6vw,64px)", marginBottom: 10 }}>Break it</h1>
      <p className="muted" style={{ maxWidth: "62ch", marginBottom: 32, fontSize: 18 }}>
        Booking systems fail when many people act at once. Pick an experiment and the server runs it for real, in a hall
        that is kept for this page, with each visitor on their own database connection.
      </p>
      <div className="lab-grid">
        <div className="scenarios" role="group" aria-label="Experiments">
          {SCENARIOS.map(([id, name, text]) => (
            <button key={id} className="scenario" aria-pressed={pick === id} onClick={() => { setPick(id); setRun(null); }}>
              <b>{name}</b>
              <span>{text}</span>
            </button>
          ))}
          {crowd && (
            <label className="field" style={{ marginTop: 6 }}>
              People: {people}
              <input type="range" min="2" max="24" value={people} onChange={(e) => setPeople(+e.target.value)} />
            </label>
          )}
          <button className="btn" onClick={go} disabled={busy}>
            {busy ? "Running…" : "Run it"}
          </button>
          {error && <div className="error">{error}</div>}
        </div>
        <div style={{ display: "grid", gap: 18 }}>
          {!run && !busy && <div className="notice">Choose an experiment and press Run it.</div>}
          {busy && <div className="notice" role="status">Sending everyone in at once…</div>}
          {run && (
            <>
              <h2 style={{ fontSize: 30 }}>{run.title}</h2>
              <div className="chips">
                {run.results.map((r, i) => (
                  <div key={i} className={`chipbox ${r.ok ? "ok" : "no"}`} style={{ animationDelay: `${i * 45}ms` }}>
                    <b>{r.who}</b>
                    {r.message}
                    {r.detail && <span className="faint"> ({r.detail})</span>}
                    {r.ms > 0 && <span className="faint"> · {r.ms} ms</span>}
                  </div>
                ))}
              </div>
              <div className="proof">
                <span className="muted">{run.proof.label}</span>
                <span className="value" style={{ color: run.proof.good ? "var(--ok)" : "var(--bad)" }}>
                  {String(run.proof.value)} {run.proof.good ? "✓" : "✗"}
                </span>
                <code>{run.proof.sql}</code>
                <span className="faint" style={{ fontSize: 13 }}>{won} of {run.results.length} requests succeeded.</span>
              </div>
            </>
          )}
          <section className="panel">
            <h3>How the database stops it</h3>
            <p className="muted">
              Every held or sold seat is a row in seat_claims with a unique pair of show and seat, so a second row for the
              same seat cannot exist. A hold is a single statement that takes all the seats of a group together; if even
              one of them belongs to someone else, the whole attempt is undone. A hold that ran out counts as free in the
              same statement, so no cleanup job is needed. Paying locks the booking first, so repeated taps are answered
              one after the other.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
