import jsQR from "jsqr";
import { useCallback, useEffect, useRef, useState } from "react";
import { clock, dayLabel } from "./format.js";
import { useLoad, useSession } from "./session.js";
import { Loading, Problem } from "./ui.jsx";

const KIND = {
  ok: ["ok", "Welcome in"],
  used: ["bad", "Already used"],
  wrong_show: ["warn", "Wrong show"],
  early: ["warn", "Too early"],
  late: ["warn", "Show is over"],
  void: ["bad", "Cancelled ticket"],
  fake: ["bad", "Not a real ticket"],
};

function beep(good) {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = good ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (good ? 0.12 : 0.35));
  } catch {
    /* no sound is fine */
  }
}

export default function Gate() {
  const { call } = useSession();
  const { data: shows, error, reload } = useLoad("/gate/shows", { every: 15000 });
  const [showId, setShowId] = useState(null);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [manual, setManual] = useState("");
  const [camera, setCamera] = useState("off");
  const video = useRef(null);
  const last = useRef({ code: "", at: 0 });

  const check = useCallback(
    async (code) => {
      if (!showId) return;
      const now = Date.now();
      const key = `${showId}:${code}`;
      if (last.current.code === key && now - last.current.at < 3000) return;
      last.current = { code: key, at: now };
      try {
        const r = await call("/gate/scan", { body: { code, show_id: showId } });
        setResult(r);
        beep(r.result === "ok");
        setHistory((h) => [{ ...r, when: new Date() }, ...h].slice(0, 8));
        reload();
      } catch (err) {
        setResult({ result: "fake", message: err.message });
      }
    },
    [call, showId, reload],
  );

  useEffect(() => {
    if (camera !== "on") return undefined;
    let stream;
    let timer;
    let dead = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then((s) => {
        if (dead) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.current.srcObject = s;
        video.current.play();
        timer = setInterval(() => {
          const v = video.current;
          if (!v || !v.videoWidth) return;
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          ctx.drawImage(v, 0, 0);
          const found = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
          if (found?.data) check(found.data);
        }, 220);
      })
      .catch(() => setCamera("denied"));
    return () => {
      dead = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera, check]);

  if (error) return <Problem error={error} retry={reload} />;
  if (!shows) return <Loading />;
  const show = shows.find((s) => s.id === showId);
  const [tone, headline] = result ? (KIND[result.result] ?? ["bad", "Check failed"]) : [null, null];

  return (
    <div className="wrap section">
      <h1 style={{ fontSize: "clamp(40px,6vw,64px)", marginBottom: 8 }}>Gate</h1>
      <p className="muted" style={{ marginBottom: 28 }}>Choose the show being let in, then scan each ticket's QR code.</p>
      <div className="scanner">
        <div style={{ display: "grid", gap: 14 }}>
          <div className="show-pick" role="group" aria-label="Shows">
            {shows.length === 0 && <p className="muted">No shows are on in the next two days.</p>}
            {shows.map((s) => (
              <button key={s.id} aria-pressed={s.id === showId} onClick={() => { setShowId(s.id); setResult(null); }}>
                <span className="t">{clock(s.starts_at)}</span>
                <span>
                  <b>{s.movie.title}</b>
                  <br />
                  <span className="muted" style={{ fontSize: 13 }}>{dayLabel(s.starts_at)} · {s.screen}</span>
                </span>
                <span className="chip">{s.inside}/{s.tickets} in</span>
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: "grid", gap: 14 }}>
          {!show ? (
            <div className="notice">Pick a show first.</div>
          ) : (
            <>
              <div className="cam">
                <video ref={video} playsInline muted />
                {camera === "on" && <div className="aim" />}
                {camera !== "on" && (
                  <div className="empty" style={{ position: "absolute", inset: 0, display: "grid", placeContent: "center", justifyItems: "center", gap: 14 }}>
                    <p>{camera === "denied" ? "The camera is blocked. Allow it in the browser, or type the code below." : "Point the camera at a ticket."}</p>
                    <button className="btn" onClick={() => setCamera("on")}>Start camera</button>
                  </div>
                )}
              </div>
              {camera === "on" && <button className="btn ghost small" onClick={() => setCamera("off")}>Stop camera</button>}
              <form
                style={{ display: "flex", gap: 8 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manual.trim()) check(manual.trim());
                  setManual("");
                }}
              >
                <input className="input" placeholder="Or type the code under the QR" value={manual} onChange={(e) => setManual(e.target.value)} aria-label="Ticket code" />
                <button className="btn" style={{ whiteSpace: "nowrap" }}>Check</button>
              </form>
              <div className={`verdict ${tone ?? ""}`} role="status" aria-live="polite">
                {result ? (
                  <>
                    <h2>{headline}</h2>
                    <p>{result.message}</p>
                    {result.seat && (
                      <p>
                        <b className="num" style={{ fontSize: 34 }}>Seat {result.seat}</b> · {result.tier} · {result.holder}
                      </p>
                    )}
                    {result.result === "used" && result.used_at && <p>Scanned at {clock(result.used_at)}.</p>}
                  </>
                ) : (
                  <p className="muted">Results appear here. {show.inside} of {show.tickets} guests are in.</p>
                )}
              </div>
              {history.length > 0 && (
                <div className="scroll-x">
                  <table>
                    <tbody>
                      {history.map((h, i) => (
                        <tr key={i}>
                          <td>{clock(h.when)}</td>
                          <td>{h.seat ?? "?"}</td>
                          <td>{h.holder ?? ""}</td>
                          <td><span className={`chip ${KIND[h.result]?.[0] ?? "bad"}`}>{KIND[h.result]?.[1]}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
