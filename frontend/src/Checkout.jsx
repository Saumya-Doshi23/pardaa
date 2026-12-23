import { useEffect, useRef, useState } from "react";
import { clock, longDate, rupees } from "./format.js";
import { go, link } from "./router.js";
import { useLoad, useSession } from "./session.js";
import { Leader, Loading, Poster, Problem } from "./ui.jsx";

export default function Checkout({ refCode }) {
  const { call } = useSession();
  const { data: booking, error, reload } = useLoad(`/bookings/${refCode}`);
  const [endsAt, setEndsAt] = useState(0);
  const [outcome, setOutcome] = useState("success");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [declined, setDeclined] = useState("");
  const key = useRef(crypto.randomUUID());

  // The server says how long is left; the clock on this phone is only used to count down.
  useEffect(() => {
    if (booking?.status === "paid") go(`/ticket/${refCode}`);
    if (booking?.status === "pending") setEndsAt(Date.now() + booking.seconds_left * 1000);
  }, [booking, refCode]);
  useEffect(() => {
    if (!endsAt) return undefined;
    const t = setTimeout(reload, Math.max(endsAt - Date.now(), 0) + 400);
    return () => clearTimeout(t);
  }, [endsAt, reload]);

  async function pay() {
    setBusy(true);
    setProblem("");
    setDeclined("");
    try {
      const result = await call(`/bookings/${refCode}/pay`, { body: { outcome }, key: key.current });
      if (result.paid) {
        go(`/ticket/${refCode}`);
        return;
      }
      setDeclined(result.reason);
      key.current = crypto.randomUUID(); // the next try is a new payment attempt
    } catch (err) {
      setProblem(err.message);
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function giveUp() {
    setBusy(true);
    try {
      await call(`/bookings/${refCode}/hold`, { method: "DELETE" });
    } catch {
      /* the hold ends by itself anyway */
    }
    go(`/show/${booking.show.id}`);
  }

  if (error) return <Problem error={error} />;
  if (!booking) return <Loading />;
  const { show } = booking;

  if (booking.status !== "pending") {
    return (
      <div className="wrap empty">
        <h2>{booking.status === "cancelled" ? "This booking was cancelled" : "Your hold ended"}</h2>
        <p>The seats went back on sale and no money was taken. You can choose again.</p>
        <a className="btn" href={link(`/show/${show.id}`)}>
          Choose seats again
        </a>
      </div>
    );
  }

  return (
    <div className="wrap checkout">
      <div className="panel">
        <div className="summary-film">
          <div className="art">
            <Poster movie={show.movie} />
          </div>
          <div>
            <h2>{show.movie.title}</h2>
            <p className="muted">
              {longDate(show.starts_at)} · {clock(show.starts_at)}
            </p>
            <p className="muted">{show.screen}</p>
          </div>
        </div>
        <div>
          {booking.seats.map((s) => (
            <div className="line" key={s.seat}>
              <span>
                <b className="num" style={{ fontSize: 22, color: "var(--lamp)" }}>{s.seat}</b> <span className="muted">{s.tier}</span>
              </span>
              <span>{rupees(s.price)}</span>
            </div>
          ))}
          <div className="total">
            <span>You pay</span>
            <b>{rupees(booking.amount)}</b>
          </div>
        </div>
        <a className="muted" href={link(`/show/${show.id}`)} style={{ fontSize: 14 }}>
          Change seats
        </a>
      </div>

      <div className="panel">
        <h3>Pay within</h3>
        {endsAt > 0 && <Leader endsAt={endsAt} total={booking.seconds_left > 300 ? booking.seconds_left : 300} />}
        <div className="notice">
          Payment sandbox: no real money moves and no card is needed. Choose what the pretend bank should answer.
        </div>
        <label className="choice">
          <input type="radio" name="o" checked={outcome === "success"} onChange={() => setOutcome("success")} />
          <span>
            <b>The bank approves</b>
            <br />
            <span className="muted" style={{ fontSize: 14 }}>You get your tickets straight away.</span>
          </span>
        </label>
        <label className="choice">
          <input type="radio" name="o" checked={outcome === "decline"} onChange={() => setOutcome("decline")} />
          <span>
            <b>The bank declines</b>
            <br />
            <span className="muted" style={{ fontSize: 14 }}>Your seats stay held so you can try again.</span>
          </span>
        </label>
        {declined && <div className="error" role="alert">{declined}. Your seats are still held.</div>}
        {problem && <div className="error" role="alert">{problem}</div>}
        <button className="btn block" onClick={pay} disabled={busy}>
          {busy ? "Talking to the bank" : `Pay ${rupees(booking.amount)}`}
        </button>
        <button className="btn ghost small block" onClick={giveUp} disabled={busy}>
          Release the seats
        </button>
      </div>
    </div>
  );
}
