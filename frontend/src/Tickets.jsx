import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { clock, dayLabel, dayMonth, longDate, rupees, until } from "./format.js";
import { go, link } from "./router.js";
import { useLoad, useSession } from "./session.js";
import { Confirm, Loading, Poster, Problem } from "./ui.jsx";

function Code({ text }) {
  const ref = useRef(null);
  useEffect(() => {
    QRCode.toCanvas(ref.current, text, { margin: 0, width: 160, errorCorrectionLevel: "M" });
  }, [text]);
  return <canvas ref={ref} role="img" aria-label="QR code for the gate" />;
}

function calendar(booking) {
  const { show } = booking;
  const start = new Date(show.starts_at);
  const end = new Date(start.getTime() + show.movie.runtime_min * 60000);
  const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Pardaa//EN",
    "BEGIN:VEVENT",
    `UID:${booking.ref}@pardaa`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${show.movie.title} at Pardaa`,
    `DESCRIPTION:Seats ${booking.seats.map((s) => s.seat).join(" ")}. Booking ${booking.ref}.`,
    `LOCATION:Pardaa, ${show.screen}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  Object.assign(document.createElement("a"), { href: url, download: `${show.movie.title}.ics` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TicketPage({ refCode }) {
  const { call } = useSession();
  const { data: b, error, reload } = useLoad(`/bookings/${refCode}`);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (b?.status === "pending") go(`/checkout/${refCode}`);
  }, [b, refCode]);

  async function cancel() {
    setBusy(true);
    try {
      await call(`/bookings/${refCode}/cancel`, { body: {} });
      setAsking(false);
      reload();
    } catch (err) {
      setProblem(err.message);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Problem error={error} retry={reload} />;
  if (!b) return <Loading />;
  const { show } = b;
  const cancelled = b.status === "cancelled";
  return (
    <div className="wrap section">
      <div className="section-head">
        <div>
          <h1 style={{ fontSize: "clamp(40px,6vw,64px)" }}>{cancelled ? "Booking cancelled" : "You are in."}</h1>
          <p className="muted" style={{ marginTop: 8 }}>
            Booking {b.ref} · {show.movie.title}, {longDate(show.starts_at)} at {clock(show.starts_at)}
          </p>
        </div>
      </div>
      {cancelled && (
        <div className="notice" style={{ marginBottom: 20 }}>
          Refunded {rupees(b.refund)} to the original payment method (sandbox). The seats are back on sale.
        </div>
      )}
      {show.cancelled && !cancelled && <div className="error">This show was cancelled.</div>}
      {problem && <div className="error" style={{ marginBottom: 16 }}>{problem}</div>}
      <div className="tickets-row">
        {b.seats.map((s) => (
          <article className={`ticket${s.status === "void" || s.checked_in_at ? " used" : ""}`} key={s.seat} aria-label={`Ticket for seat ${s.seat}`}>
            <div className="main">
              <span className="stamp">ADMIT ONE</span>
              <div>
                <small style={{ fontWeight: 700, opacity: 0.7 }}>Pardaa · {show.screen}</small>
                <h2>{show.movie.title}</h2>
              </div>
              <div className="where">
                <div>
                  <small>Seat</small>
                  <b>{s.seat}</b>
                </div>
                <div>
                  <small>When</small>
                  <b>
                    {dayLabel(show.starts_at)}, {clock(show.starts_at)}
                  </b>
                </div>
                <div>
                  <small>Class</small>
                  <b>{s.tier}</b>
                </div>
              </div>
              <small style={{ opacity: 0.75 }}>
                {dayMonth(show.starts_at)} · {rupees(s.price)} · Booking {b.ref}
              </small>
            </div>
            <div className="stub">
              {s.code && !cancelled ? <Code text={s.code} /> : <b className="num" style={{ fontSize: 24 }}>VOID</b>}
              {s.code && <code>{s.code}</code>}
              <small style={{ fontWeight: 700 }}>Show this at the gate</small>
            </div>
            {s.checked_in_at && <div className="inside">Scanned at the gate</div>}
          </article>
        ))}
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
        {!cancelled && (
          <button className="btn ghost" onClick={() => calendar(b)}>
            Add to calendar
          </button>
        )}
        {b.can_cancel && (
          <button className="btn danger" onClick={() => setAsking(true)}>
            Cancel and refund
          </button>
        )}
        <a className="btn ghost" href={link("/tickets")}>
          All my tickets
        </a>
      </div>
      {b.status === "paid" && !b.can_cancel && <p className="faint" style={{ marginTop: 14, fontSize: 14 }}>Tickets can be cancelled up to 2 hours before the show.</p>}
      {asking && (
        <Confirm title="Cancel these tickets?" yes="Cancel and refund" danger busy={busy} onYes={cancel} onNo={() => setAsking(false)}>
          You get {rupees(b.amount)} back and the seats go on sale again. This cannot be undone.
        </Confirm>
      )}
    </div>
  );
}

export function Tickets() {
  const { data, error, reload } = useLoad("/bookings", { every: 10000 });
  if (error) return <Problem error={error} retry={reload} />;
  if (!data) return <Loading />;
  const now = Date.now();
  const holding = data.filter((b) => b.status === "pending");
  const upcoming = data.filter((b) => b.status === "paid" && new Date(b.show.starts_at) > now - 3 * 3600000);
  const past = data.filter((b) => b.status === "paid" && !upcoming.includes(b));
  const cancelled = data.filter((b) => b.status === "cancelled");
  const Group = ({ title, list, hint }) =>
    list.length > 0 && (
      <section style={{ marginBottom: 36 }}>
        <h2 style={{ marginBottom: 14 }}>{title}</h2>
        <div className="rows">
          {list.map((b) => (
            <a className="row" key={b.ref} href={link(b.status === "pending" ? `/checkout/${b.ref}` : `/ticket/${b.ref}`)}>
              <div className="art">
                <Poster movie={b.show.movie} />
              </div>
              <div>
                <h3>{b.show.movie.title}</h3>
                <p className="muted">
                  {dayLabel(b.show.starts_at)}, {dayMonth(b.show.starts_at)} · {clock(b.show.starts_at)} · {b.show.screen}
                </p>
                <p>
                  Seats <b>{b.seats.map((s) => s.seat).join(", ")}</b> · {rupees(b.amount)}
                </p>
              </div>
              <div style={{ textAlign: "right", display: "grid", gap: 6, justifyItems: "end" }}>
                {b.status === "pending" && <span className="chip warn">Pay now</span>}
                {b.status === "paid" && <span className="chip ok">{until(b.show.starts_at)}</span>}
                {b.status === "cancelled" && <span className="chip bad">Refunded {rupees(b.refund)}</span>}
                <span className="faint" style={{ fontSize: 12 }}>{hint}</span>
              </div>
            </a>
          ))}
        </div>
      </section>
    );
  return (
    <div className="wrap section">
      <h1 style={{ fontSize: "clamp(40px,6vw,64px)", marginBottom: 28 }}>My tickets</h1>
      {data.length === 0 && (
        <div className="empty">
          <p>You have no bookings yet.</p>
          <a className="btn" href={link("/movies")}>Find a film</a>
        </div>
      )}
      <Group title="Holding seats" list={holding} />
      <Group title="Upcoming" list={upcoming} />
      <Group title="Past" list={past} />
      <Group title="Cancelled" list={cancelled} />
    </div>
  );
}
