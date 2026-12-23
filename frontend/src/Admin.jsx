import { useState } from "react";
import { cinemaTimeToIso, clock, dayLabel, dayMonth, rupees } from "./format.js";
import { useLoad, useSession } from "./session.js";
import { Confirm, Loading, Problem } from "./ui.jsx";

function Overview() {
  const { data, error } = useLoad("/admin/stats", { every: 10000 });
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const top = Math.max(1, ...data.by_movie.map((m) => m.revenue));
  return (
    <div style={{ display: "grid", gap: 28 }}>
      <div className="stats">
        <div>
          <span className="muted">Sales</span>
          <b>{rupees(data.revenue)}</b>
        </div>
        <div>
          <span className="muted">Tickets sold</span>
          <b>{data.tickets}</b>
        </div>
        <div>
          <span className="muted">Scanned at the gate</span>
          <b>{data.checked_in}</b>
        </div>
        <div>
          <span className="muted">Refunded</span>
          <b>{rupees(data.refunded)}</b>
        </div>
      </div>
      <section>
        <h3 style={{ marginBottom: 14 }}>Sales by match</h3>
        <div className="bars">
          {data.by_movie.map((m) => (
            <div className="bar-row" key={m.title}>
              <span>{m.title}</span>
              <i style={{ width: `${(m.revenue / top) * 100}%` }} />
              <span className="num">{rupees(m.revenue)}</span>
            </div>
          ))}
          {data.by_movie.length === 0 && <p className="muted">No sales yet.</p>}
        </div>
      </section>
    </div>
  );
}

function Shows() {
  const { call } = useSession();
  const { data, error, reload } = useLoad("/admin/shows");
  const { data: movies } = useLoad("/movies");
  const { data: screens } = useLoad("/admin/screens");
  const [form, setForm] = useState({ movie_id: "", screen_id: "", at: "" });
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    setMessage("");
    try {
      await call("/admin/shows", {
        body: { movie_id: +form.movie_id, screen_id: +form.screen_id, starts_at: cinemaTimeToIso(form.at) },
      });
      setForm({ ...form, at: "" });
      reload();
    } catch (err) {
      setMessage(err.message);
    }
  }
  async function cancel() {
    setBusy(true);
    try {
      const r = await call(`/admin/shows/${asking.id}/cancel`, { body: {} });
      setMessage(`Show cancelled. ${r.refunded_bookings} paid ${r.refunded_bookings === 1 ? "booking was" : "bookings were"} refunded.`);
      setAsking(null);
      reload();
    } catch (err) {
      setMessage(err.message);
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }
  if (error) return <Problem error={error} />;
  if (!data || !movies || !screens) return <Loading />;
  return (
    <div style={{ display: "grid", gap: 28 }}>
      <form className="panel" onSubmit={add}>
        <h3>Add a show</h3>
        <div className="form-grid">
          <label className="field">
            Film
            <select className="input" required value={form.movie_id} onChange={(e) => setForm({ ...form, movie_id: e.target.value })}>
              <option value="">Choose a match</option>
              {movies.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          </label>
          <label className="field">
            Hall
            <select className="input" required value={form.screen_id} onChange={(e) => setForm({ ...form, screen_id: e.target.value })}>
              <option value="">Choose a hall</option>
              {screens.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.seats} seats)</option>)}
            </select>
          </label>
          <label className="field wide">
            Starts at (India time)
            <input className="input" type="datetime-local" required value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} />
          </label>
        </div>
        {message && <div className={message.startsWith("Show cancelled") ? "notice" : "error"} role="status">{message}</div>}
        <button className="btn" style={{ justifySelf: "start" }}>Add show</button>
      </form>
      <div className="scroll-x">
        <table>
          <thead>
            <tr><th>When</th><th>Match</th><th>Venue</th><th>Sold</th><th>Sales</th><th /></tr>
          </thead>
          <tbody>
            {data.map((s) => (
              <tr key={s.id}>
                <td>{dayLabel(s.starts_at)} {dayMonth(s.starts_at)}, {clock(s.starts_at)}</td>
                <td>{s.movie.title}</td>
                <td>{s.screen}</td>
                <td>{s.sold}/{s.total}</td>
                <td>{rupees(s.revenue)}</td>
                <td>{s.cancelled ? <span className="chip bad">Cancelled</span> : <button className="btn danger small" onClick={() => setAsking(s)}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {asking && (
        <Confirm title="Cancel this show?" yes="Cancel and refund everyone" danger busy={busy} onYes={cancel} onNo={() => setAsking(null)}>
          {asking.movie.title} at {clock(asking.starts_at)} has {asking.sold} seats sold. Every paid booking is refunded in full and all holds are dropped.
        </Confirm>
      )}
    </div>
  );
}

function Films() {
  const { call } = useSession();
  const [form, setForm] = useState({ title: "", year: new Date().getFullYear(), runtime_min: 90, genre: "", blurb: "" });
  const [message, setMessage] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  async function add(e) {
    e.preventDefault();
    setMessage("");
    try {
      await call("/admin/movies", { body: { ...form, year: +form.year, runtime_min: +form.runtime_min } });
      setMessage("Match added. Add a date for it to make it appear on the site.");
      setForm({ ...form, title: "", blurb: "", genre: "" });
    } catch (err) {
      setMessage(err.message);
    }
  }
  return (
    <form className="panel" onSubmit={add} style={{ maxWidth: 720 }}>
      <h3>Add a match</h3>
      <div className="form-grid">
        <label className="field wide">Title<input className="input" required value={form.title} onChange={set("title")} maxLength={80} /></label>
        <label className="field">Year<input className="input" type="number" required value={form.year} onChange={set("year")} /></label>
        <label className="field">Runtime in minutes<input className="input" type="number" required min="1" value={form.runtime_min} onChange={set("runtime_min")} /></label>
        <label className="field wide">Genre<input className="input" required value={form.genre} onChange={set("genre")} maxLength={40} /></label>
        <label className="field wide">
          Short description
          <textarea className="input" required minLength={10} maxLength={600} rows={3} value={form.blurb} onChange={set("blurb")} />
        </label>
      </div>
      {message && <div className={message.startsWith("Film added") ? "notice" : "error"} role="status">{message}</div>}
      <button className="btn" style={{ justifySelf: "start" }}>Add film</button>
    </form>
  );
}

function Bookings() {
  const { data, error } = useLoad("/admin/bookings", { every: 10000 });
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="scroll-x">
      <table>
        <thead>
          <tr><th>Booking</th><th>Customer</th><th>Match</th><th>Seats</th><th>Amount</th><th>Status</th></tr>
        </thead>
        <tbody>
          {data.map((b) => (
            <tr key={b.ref}>
              <td>{b.ref}</td>
              <td>{b.customer}</td>
              <td>{b.movie}<br /><span className="faint" style={{ fontSize: 13 }}>{dayMonth(b.starts_at)}, {clock(b.starts_at)}</span></td>
              <td>{b.seats.join(", ")}</td>
              <td>{rupees(b.amount)}</td>
              <td>{b.status === "paid" ? <span className="chip ok">Paid</span> : <span className="chip bad">Refunded {rupees(b.refund)}</span>}</td>
            </tr>
          ))}
          {data.length === 0 && <tr><td colSpan="6" className="muted">No bookings yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

const TABS = [["overview", "Overview", Overview], ["shows", "Shows", Shows], ["films", "Films", Films], ["bookings", "Bookings", Bookings]];

export default function Admin() {
  const { user } = useSession();
  const [tab, setTab] = useState("overview");
  if (user.role !== "admin") return <Problem error="This page is for the admin." />;
  const Page = TABS.find(([id]) => id === tab)[2];
  return (
    <div className="wrap section">
      <h1 style={{ fontSize: "clamp(40px,6vw,64px)", marginBottom: 24 }}>Admin</h1>
      <div className="tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      <Page />
    </div>
  );
}
