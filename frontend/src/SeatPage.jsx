import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hall3D from "./Hall3D.jsx";
import { clock, dayLabel, dayMonth, rupees } from "./format.js";
import { go, link } from "./router.js";
import { useLoad, useSession } from "./session.js";
import { Leader, Loading, Problem } from "./ui.jsx";

const MAX = 6;
const pendingKey = (id) => `pardaa-pending:${id}`;

// A plan of the stadium from above, for browsers that cannot draw the 3D one.
function StadiumPlan({ layout, seatState, selected, best, onPick }) {
  const colour = (s) =>
    selected.includes(s.id) || seatState.mine.includes(s.id) ? "#f0c36a"
    : seatState.minePaid.includes(s.id) ? "#2fb59b"
    : seatState.sold.includes(s.id) ? "#262a36"
    : seatState.held.includes(s.id) ? "#c9705a"
    : best && s.best ? "#5fd6b4" : "#4a5fd0";
  const taken = (s) => seatState.sold.includes(s.id) || seatState.held.includes(s.id) || seatState.minePaid.includes(s.id);
  return (
    <svg viewBox="-100 -100 200 200" className="plan" role="group" aria-label="Stadium plan">
      <ellipse cx="0" cy="0" rx="62" ry="70" fill="#1f5a2a" />
      <rect x="-2" y="-10" width="4" height="20" fill="#c9b27a" rx="0.8" />
      <text x="0" y="22" textAnchor="middle" fontSize="4" fill="#d8f0d8" fontWeight="700">PITCH</text>
      {layout.seats.map((s) => (
        <circle
          key={s.id}
          cx={s.x}
          cy={s.z}
          r="0.62"
          fill={colour(s)}
          tabIndex={taken(s) ? -1 : 0}
          role="button"
          aria-label={`Seat ${s.id}, ${s.tier}${taken(s) ? ", not available" : ""}`}
          onClick={() => !taken(s) && onPick(s)}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !taken(s) && onPick(s)}
          style={{ cursor: taken(s) ? "default" : "pointer" }}
        />
      ))}
    </svg>
  );
}

function SeatGrid({ layout, seatState, selected, best, onPick }) {
  if (layout.kind === "stadium") return <StadiumPlan layout={layout} seatState={seatState} selected={selected} best={best} onPick={onPick} />;
  const byRow = useMemo(() => {
    const map = new Map();
    for (const s of layout.seats) {
      if (!map.has(s.row)) map.set(s.row, []);
      map.get(s.row).push(s);
    }
    return [...map.entries()];
  }, [layout]);
  const stateOf = (s) =>
    selected.includes(s.id) ? "on" : seatState.minePaid.includes(s.id) ? "paid" : seatState.mine.includes(s.id) ? "mine" : seatState.sold.includes(s.id) ? "sold" : seatState.held.includes(s.id) ? "held" : best && s.best ? "best" : "";
  return (
    <div className="grid2d">
      <div className="screenbar" />
      <span className="faint" style={{ fontSize: 13 }}>Screen</span>
      {byRow.map(([row, seats]) => (
        <div className="seatrow" key={row} role="group" aria-label={`Row ${row}`}>
          <span className="letter">{row}</span>
          {seats.map((s) => {
            const st = stateOf(s);
            return (
              <span key={s.id} style={{ display: "contents" }}>
                {layout.aisle_after && s.number === layout.aisle_after + 1 && <span className="aisle" />}
                <button
                  className={`s2d ${st}`}
                  disabled={["sold", "held", "paid"].includes(st)}
                  aria-pressed={st === "on" || st === "mine"}
                  aria-label={`Seat ${s.id}, ${s.tier}, ${rupees(s.price)}${["sold", "held", "paid"].includes(st) ? ", not available" : ""}`}
                  onClick={() => onPick(s)}
                >
                  {s.number}
                </button>
              </span>
            );
          })}
          <span className="letter">{row}</span>
        </div>
      ))}
    </div>
  );
}

// The payment step lives inside the hall: it slides up over the 3D scene instead of opening a new page.
function PaySheet({ refCode, onPaid, onBack, onReleased }) {
  const { call } = useSession();
  const { data: booking, error, reload } = useLoad(`/bookings/${refCode}`);
  const [endsAt, setEndsAt] = useState(0);
  const [outcome, setOutcome] = useState("success");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [declined, setDeclined] = useState("");
  const key = useRef(crypto.randomUUID());

  useEffect(() => {
    if (booking?.status === "pending") setEndsAt(Date.now() + booking.seconds_left * 1000);
    if (booking?.status === "paid") onPaid(booking);
  }, [booking]); // eslint-disable-line react-hooks/exhaustive-deps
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
        onPaid(result.booking);
        return;
      }
      setDeclined(result.reason);
      key.current = crypto.randomUUID();
    } catch (err) {
      setProblem(err.message);
      reload();
    } finally {
      setBusy(false);
    }
  }
  async function release() {
    setBusy(true);
    try {
      await call(`/bookings/${refCode}/hold`, { method: "DELETE" });
    } catch {
      /* the hold ends by itself anyway */
    }
    setBusy(false);
    onReleased();
  }

  if (error) return <div className="dock pay"><div className="error">{error}</div><button className="btn ghost small" onClick={onReleased}>Back to the hall</button></div>;
  if (!booking) return <div className="dock pay"><p className="muted">Getting your seats ready</p></div>;
  if (booking.status !== "pending" && booking.status !== "paid")
    return (
      <div className="dock pay">
        <b className="dock-title">Your hold ended</b>
        <p className="muted">The seats went back on sale and no money was taken.</p>
        <button className="btn" onClick={onReleased}>Choose seats again</button>
      </div>
    );
  return (
    <div className="dock pay" role="dialog" aria-label="Payment">
      <div className="pay-left">
        {endsAt > 0 && (
          <div className="mini-timer">
            <Leader endsAt={endsAt} total={booking.seconds_left > 300 ? booking.seconds_left : 300} />
          </div>
        )}
      </div>
      <div className="pay-mid">
        <b className="dock-title">Pay {rupees(booking.amount)}</b>
        <span className="muted">
          Seats {booking.seats.map((s) => s.seat).join(", ")} · sandbox, no real money moves
        </span>
        <div className="choices">
          <label className={outcome === "success" ? "on" : ""}>
            <input type="radio" name="o" checked={outcome === "success"} onChange={() => setOutcome("success")} />
            Bank approves
          </label>
          <label className={outcome === "decline" ? "on" : ""}>
            <input type="radio" name="o" checked={outcome === "decline"} onChange={() => setOutcome("decline")} />
            Bank declines
          </label>
        </div>
        {declined && <div className="error" role="alert">{declined}. Your seats are still held.</div>}
        {problem && <div className="error" role="alert">{problem}</div>}
      </div>
      <div className="pay-right">
        <button className="btn" onClick={pay} disabled={busy}>
          {busy ? "Talking to the bank" : `Pay ${rupees(booking.amount)}`}
        </button>
        <button className="btn ghost small" onClick={onBack} disabled={busy}>Change seats</button>
        <button className="linkish" onClick={release} disabled={busy}>Release the seats</button>
      </div>
    </div>
  );
}

export default function SeatPage({ id }) {
  const { call, loggedIn } = useSession();
  const { data: show, error, reload } = useLoad(`/shows/${id}`);
  const { data: seats, reload: reloadSeats } = useLoad(`/shows/${id}/seats`, { every: 3000 });
  const [selected, setSelected] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(pendingKey(id))) ?? [];
    } catch {
      return [];
    }
  });
  const [flat, setFlat] = useState(false);
  const [best, setBest] = useState(false);
  const [mode, setMode] = useState("map");
  const [viewing, setViewing] = useState(null);
  const [tip, setTip] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("pick"); // pick -> pay -> done
  const [payRef, setPayRef] = useState(null);
  const [done, setDone] = useState(null); // the paid booking
  const [which, setWhich] = useState(0); // which of the paid tickets is on the screen
  const hall = useRef(null);

  const seatState = useMemo(
    () => ({ sold: seats?.sold ?? [], held: seats?.held ?? [], mine: seats?.mine ?? [], minePaid: seats?.mine_paid ?? [] }),
    [seats],
  );
  const hold = seats?.hold_ref ? { ref: seats.hold_ref, until: new Date(seats.hold_until).getTime() } : null;
  const byId = useMemo(() => new Map((show?.layout.seats ?? []).map((s) => [s.id, s])), [show]);

  // Seats that went to someone else drop out of the selection.
  useEffect(() => {
    if (!seats || phase === "done") return;
    const gone = selected.filter((s) => seats.sold.includes(s) || seats.held.includes(s) || seats.mine_paid.includes(s));
    if (gone.length) {
      setSelected((cur) => cur.filter((s) => !gone.includes(s)));
      setMessage(`${gone.join(", ")} ${gone.length === 1 ? "was" : "were"} just taken by someone else.`);
    }
  }, [seats]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (seats?.mine.length && selected.length === 0 && phase === "pick") setSelected(seats.mine);
  }, [seats?.hold_ref]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase !== "done") sessionStorage.setItem(pendingKey(id), JSON.stringify(selected));
  }, [selected, id, phase]);

  const toggle = useCallback(
    (seat) => {
      if (!seat || phase !== "pick") return;
      if (seatState.sold.includes(seat.id) || seatState.held.includes(seat.id) || seatState.minePaid.includes(seat.id)) return;
      setMessage("");
      setSelected((cur) => {
        if (cur.includes(seat.id)) return cur.filter((s) => s !== seat.id);
        if (cur.length >= MAX) {
          setMessage(`You can pick up to ${MAX} seats in one booking.`);
          return cur;
        }
        return [...cur, seat.id];
      });
    },
    [seatState, phase],
  );

  const sitIn = (seatId) => {
    setTip(null);
    hall.current?.viewFrom(seatId);
  };
  const hop = (dx, dz) => {
    const next = hall.current?.neighbour(viewing, dx, dz);
    if (next) {
      setViewing(next);
      hall.current.viewFrom(next);
    }
  };
  useEffect(() => {
    if (mode !== "seat" || phase !== "pick") return undefined;
    const key = (e) => {
      if (e.key === "Escape") hall.current?.overview();
      if (e.key === "ArrowLeft") hop(-1, 0);
      if (e.key === "ArrowRight") hop(1, 0);
      if (e.key === "ArrowUp") hop(0, -1);
      if (e.key === "ArrowDown") hop(0, 1);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const sameAsHold = hold && seats && selected.length === seats.mine.length && selected.every((s) => seats.mine.includes(s));
  const total = selected.reduce((sum, s) => sum + (byId.get(s)?.price ?? 0), 0);

  async function holdSeats() {
    if (!loggedIn) {
      go(`/login?next=${encodeURIComponent(`/show/${id}`)}`);
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const booking = await call(`/shows/${id}/hold`, { body: { seats: selected } });
      sessionStorage.removeItem(pendingKey(id));
      startPay(booking.ref, selected[0]);
      reloadSeats();
    } catch (err) {
      setMessage(err.message);
      if (err.data?.taken) setSelected((cur) => cur.filter((s) => !err.data.taken.includes(s)));
      reloadSeats();
    } finally {
      setBusy(false);
    }
  }

  function startPay(ref, seatId) {
    setPayRef(ref);
    setPhase("pay");
    if (!flat && seatId) sitIn(seatId); // the camera dives into the first seat while you pay
  }

  function backToPicking() {
    setPhase("pick");
    setPayRef(null);
    hall.current?.overview();
    reloadSeats();
  }

  async function letGo() {
    setBusy(true);
    try {
      await call(`/bookings/${hold.ref}/hold`, { method: "DELETE" });
      setSelected([]);
      reloadSeats();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  function paid(booking) {
    sessionStorage.removeItem(pendingKey(id));
    setDone(booking);
    setSelected([]);
    setWhich(0);
    setPhase("done");
    reloadSeats();
    if (flat) go(`/ticket/${booking.ref}`);
  }

  // Put the chosen ticket on the big screen, and sit in its seat to watch it appear.
  useEffect(() => {
    if (phase !== "done" || !done || flat || !show) return undefined;
    const t = done.seats[which];
    if (!t) return undefined;
    let dead = false;
    const canvas = document.createElement("canvas");
    QRCode.toCanvas(canvas, t.code ?? t.seat, { margin: 1, width: 320, errorCorrectionLevel: "M" }).then(() => {
      if (dead) return;
      const apply = () =>
        hall.current?.setTicket({
          title: show.movie.title,
          when: `${dayLabel(show.starts_at)}, ${dayMonth(show.starts_at)} · ${clock(show.starts_at)}`,
          screen: show.screen,
          seats: t.seat,
          qr: canvas,
        });
      apply();
      hall.current?.viewFrom(t.seat);
    });
    return () => {
      dead = true;
    };
  }, [phase, done, which, flat, show]);

  function another() {
    hall.current?.setTicket(null);
    setPhase("pick");
    setDone(null);
    setPayRef(null);
    hall.current?.overview();
  }

  if (error) return <Problem error={error} retry={reload} />;
  if (!show || !seats) return <Loading text="Opening the stadium" />;
  const started = new Date(show.starts_at) < new Date();
  const viewSeat = viewing ? byId.get(viewing) : null;
  const viewTaken = viewing && (seatState.sold.includes(viewing) || seatState.held.includes(viewing));
  const picking = phase === "pick";
  const stadium = show.layout.kind === "stadium";

  return (
    <div className={`cinema phase-${phase} mode-${mode}`}>
      <div className="stage">
        {!flat ? (
          <Hall3D
            ref={hall}
            show={show}
            state={{ ...seatState, selected, showBest: best }}
            onPick={toggle}
            onHover={(s, x, y) => setTip(s ? { s, x, y } : null)}
            onMode={(m, seatId) => {
              setMode(m);
              if (m === "seat" && seatId) setViewing(seatId);
              if (m === "map") setViewing(null);
            }}
            onFail={() => {
              setFlat(true);
              setMessage("Your browser could not start the 3D hall, so here is the flat seat map.");
            }}
          />
        ) : (
          <div className="flatwrap">
            <SeatGrid layout={show.layout} seatState={seatState} selected={selected} best={best} onPick={toggle} />
          </div>
        )}

        <div className="stage-top">
          <div className="film-chip">
            <a href={link(`/movie/${show.movie.id}`)} aria-label="Back to the match">‹</a>
            <div>
              <b>{show.movie.title}</b>
              <span>
                {dayLabel(show.starts_at)}, {clock(show.starts_at)} · {show.screen}
              </span>
            </div>
          </div>
          {picking && (
            <div className="toggles">
              <button className="pill" aria-pressed={best} onClick={() => setBest(!best)}>
                Best seats
              </button>
              <button className="pill" aria-pressed={flat} onClick={() => { hall.current?.overview(); setFlat(!flat); }}>
                {flat ? (stadium ? "3D stadium" : "3D hall") : "Flat map"}
              </button>
            </div>
          )}
        </div>

        {tip && mode === "map" && picking && (
          <div className="tip" style={{ left: tip.x, top: tip.y }}>
            <b>{tip.s.id}</b> · {tip.s.tier} · {rupees(tip.s.price)}
            <div className="muted" style={{ fontSize: 13 }}>
              {seatState.sold.includes(tip.s.id) ? "Sold" : seatState.held.includes(tip.s.id) ? "Held by someone" : show.layout.kind === "stadium" ? `${tip.s.dist} m from the pitch` : `Picture fills ${tip.s.angle}° of your view`}
            </div>
          </div>
        )}

        {/* ---- 1. choosing seats, from above */}
        {picking && mode === "map" && (
          <div className="dock">
            <div className="legend" aria-label="Key">
              <span><i style={{ background: "#4a5fd0" }} />Free</span>
              <span><i style={{ background: "#f0c36a" }} />Yours</span>
              <span><i style={{ background: "#c9705a" }} />Held</span>
              <span><i style={{ background: "#1b1d26" }} />Sold</span>
              {best && <span><i style={{ background: "#5fd6b4" }} />Best view</span>}
            </div>
            {started && <div className="error">This show has already started.</div>}
            {show.cancelled && <div className="error">This show was cancelled.</div>}
            {message && <div className="error" role="alert">{message}</div>}
            {selected.length === 0 ? (
              <p className="hint">
                {flat ? "Tap seats on the map." : `Drag to turn the ${stadium ? "stadium" : "hall"}. Tap a seat to fly into it.`} Up to {MAX} seats ·{" "}
                {show.layout.tiers.map((t) => `${t.name} ${rupees(t.price)}`).join(" · ")}
              </p>
            ) : (
              <div className="picks">
                <div className="chips">
                  {selected.map((sid) => (
                    <span className="seatchip" key={sid}>
                      <b>{sid}</b>
                      {!flat && (
                        <button onClick={() => sitIn(sid)} aria-label={`See the view from ${sid}`}>
                          View
                        </button>
                      )}
                      <button onClick={() => toggle(byId.get(sid))} aria-label={`Remove ${sid}`}>×</button>
                    </span>
                  ))}
                </div>
                <div className="buy">
                  <span className="sum">
                    {selected.length} {selected.length === 1 ? "seat" : "seats"} <b>{rupees(total)}</b>
                  </span>
                  {sameAsHold ? (
                    <>
                      <button className="btn" onClick={() => startPay(hold.ref, selected[0])}>Pay now</button>
                      <button className="btn ghost small" onClick={letGo} disabled={busy}>Release</button>
                    </>
                  ) : (
                    <button className="btn" disabled={busy || started || show.cancelled} onClick={holdSeats}>
                      {loggedIn ? "Hold and pay" : "Log in to book"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---- 2. sitting in a seat, looking at the screen */}
        {picking && mode === "seat" && viewSeat && (
          <div className="dock seatdock" role="region" aria-label={`View from seat ${viewSeat.id}`}>
            <div className="words">
              <b>
                {stadium ? `${viewSeat.stand} · Block ${viewSeat.block} · Row ${viewSeat.row.split("-")[1]} · Seat ${viewSeat.number}` : `Seat ${viewSeat.id}`} <small>{viewSeat.tier} · {rupees(viewSeat.price)}</small>
              </b>
              <span>
                {stadium ? `${viewSeat.dist} m from the pitch.` : `The picture fills ${viewSeat.angle}° of your view.`} {viewSeat.note} Drag to look around.
              </span>
              {viewTaken && <span className="chip warn">Someone has this seat</span>}
              {message && <span className="error" role="alert">{message}</span>}
            </div>
            <div className="hops" aria-label="Move to another seat">
              <button onClick={() => hop(0, -1)} aria-label="One row forward">▲</button>
              <button onClick={() => hop(-1, 0)} aria-label="Seat to the left">◀</button>
              <button onClick={() => hop(0, 1)} aria-label="One row back">▼</button>
              <button onClick={() => hop(1, 0)} aria-label="Seat to the right">▶</button>
            </div>
            <div className="acts">
              {!viewTaken && (
                <button className="btn small" onClick={() => toggle(viewSeat)}>
                  {selected.includes(viewSeat.id) ? "Remove seat" : "Pick this seat"}
                </button>
              )}
              {selected.length > 0 && !sameAsHold && (
                <button className="btn small" onClick={holdSeats} disabled={busy}>
                  Hold {selected.length} and pay · {rupees(total)}
                </button>
              )}
              {sameAsHold && <button className="btn small" onClick={() => startPay(hold.ref, selected[0])}>Pay now</button>}
              <button className="btn ghost small" onClick={() => hall.current?.overview()}>
                {stadium ? "Back to the stadium" : "Back to the hall"}
              </button>
            </div>
          </div>
        )}

        {/* ---- 3. paying, with the camera already in your seat */}
        {phase === "pay" && payRef && (
          <PaySheet refCode={payRef} onPaid={paid} onBack={backToPicking} onReleased={() => { setSelected([]); backToPicking(); }} />
        )}

        {/* ---- 4. the ticket appears on the screen */}
        {phase === "done" && done && (
          <div className="dock donedock" role="status">
            <div className="words">
              <b>You are in.</b>
              <span>
                Ticket {which + 1} of {done.seats.length}: seat <b className="num">{done.seats[which]?.seat}</b> · booking {done.ref}. Show the QR at the gate.
              </span>
            </div>
            <div className="acts">
              {done.seats.length > 1 && (
                <button className="btn ghost small" onClick={() => setWhich((which + 1) % done.seats.length)}>
                  Next ticket
                </button>
              )}
              <a className="btn small" href={link(`/ticket/${done.ref}`)}>Open my ticket</a>
              <button className="btn ghost small" onClick={another}>Book more seats</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
