import { useEffect, useState } from "react";
import { link } from "./router.js";

export function Logo() {
  return (
    <a className="logo" href={link("/")} aria-label="Pardaa home">
      <svg viewBox="0 0 30 22" aria-hidden="true">
        <path
          d="M1 1h28v7a3 3 0 0 0 0 6v7H1v-7a3 3 0 0 0 0-6z"
          fill="#e8c27a"
        />
        <path d="M10 5v12" stroke="#2a1204" strokeWidth="1.6" strokeDasharray="2 2" />
      </svg>
      Pardaa
    </a>
  );
}

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function rng(seed) {
  let s = seed || 1;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) >>> 0) / 4294967296);
}

export const artSlug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Poster art made from the film's three colours. No images to download.
export function Poster({ movie }) {
  const [ok, setOk] = useState(false);
  const [a, b, c] = movie.palette;
  const seed = hash(movie.title);
  const r = rng(seed);
  const kind = seed % 3;
  const id = `p${seed}`;
  const ridges = [0, 1, 2].map((i) => {
    const base = 190 + i * 26;
    let d = `M0 300 L0 ${base}`;
    for (let x = 0; x <= 200; x += 20) d += ` L${x} ${base + Math.sin(x * 0.05 + i * 2 + r() * 2) * 16 - r() * 8}`;
    return `${d} L200 300 Z`;
  });
  return (
    <div className="poster">
      <img
        className="poster-img"
        src={`${import.meta.env.BASE_URL}art/${artSlug(movie.title)}.jpg`}
        alt=""
        loading="lazy"
        onLoad={() => setOk(true)}
        onError={(e) => (e.currentTarget.style.display = "none")}
      />
      <svg viewBox="0 0 200 300" role="img" aria-label={`Poster for ${movie.title}`} preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={a} />
            <stop offset="0.6" stopColor={b} />
            <stop offset="1" stopColor={a} />
          </linearGradient>
          <linearGradient id={`${id}d`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#000" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity="0.82" />
          </linearGradient>
          <radialGradient id={`${id}s`}>
            <stop offset="0" stopColor={c} stopOpacity="0.95" />
            <stop offset="1" stopColor={c} stopOpacity="0" />
          </radialGradient>
        </defs>
        {ok ? (
          <rect y="150" width="200" height="150" fill={`url(#${id}d)`} />
        ) : (
          <rect width="200" height="300" fill={`url(#${id}g)`} />
        )}
        {!ok && kind === 0 && (
          <>
            <circle cx={70 + r() * 60} cy="120" r="80" fill={`url(#${id}s)`} />
            <circle cx={100} cy="118" r="30" fill={c} />
          </>
        )}
        {!ok && kind === 1 &&
          [0, 1, 2, 3, 4].map((i) => (
            <circle key={i} cx="100" cy="130" r={26 + i * 20} fill="none" stroke={c} strokeOpacity={0.9 - i * 0.17} strokeWidth="2" />
          ))}
        {!ok && kind === 2 &&
          [0, 1, 2, 3].map((i) => (
            <rect key={i} x={-30 + i * 55} y="-20" width="22" height="260" fill={c} fillOpacity={0.14 + i * 0.07} transform="rotate(18 100 120)" />
          ))}
        {!ok && ridges.map((d, i) => (
          <path key={i} d={d} fill={a} fillOpacity={0.4 + i * 0.28} />
        ))}
        {!ok && (
        <text
          x="14"
          y="262"
          fill="#fff6e8"
          fontFamily='"Syne Variable", sans-serif'
          fontWeight="800"
          fontSize={Math.max(13, Math.min(26, 172 / (movie.title.length * 0.84)))}
          letterSpacing="0"
        >
          {movie.title.toUpperCase()}
        </text>
        )}
        <text x="14" y={ok ? 284 : 282} fill="#fff6e8" fillOpacity="0.75" fontFamily='"Manrope Variable", sans-serif' fontSize="10" fontWeight="600">
          {movie.genre} · Live
        </text>
      </svg>
    </div>
  );
}

export function useNow(interval = 250) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(t);
  }, [interval]);
  return now;
}

// The hold timer, drawn like the countdown at the head of an old film reel.
export function Leader({ endsAt, total }) {
  const now = useNow(120);
  const left = Math.max(0, endsAt - now);
  const fraction = Math.min(1, 1 - left / (total * 1000));
  const angle = fraction * Math.PI * 2 - Math.PI / 2;
  const x = 110 + 98 * Math.cos(angle);
  const y = 110 + 98 * Math.sin(angle);
  const secs = Math.ceil(left / 1000);
  const text = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const wipe = fraction >= 0.999 ? "M110 110 m-98 0 a98 98 0 1 0 196 0 a98 98 0 1 0 -196 0" : `M110 110 L110 12 A98 98 0 ${fraction > 0.5 ? 1 : 0} 1 ${x} ${y} Z`;
  return (
    <div className={`leader${secs <= 60 ? " low" : ""}`} role="timer" aria-label={`${text} left to pay`}>
      <svg viewBox="0 0 220 220" aria-hidden="true">
        <circle cx="110" cy="110" r="106" fill="#06070b" stroke="#e8c27a" strokeWidth="3" />
        <circle cx="110" cy="110" r="98" fill="#2a1219" />
        <path d={wipe} fill="#000" fillOpacity="0.55" />
        <g stroke="#e8c27a" strokeOpacity="0.8" strokeWidth="1.5" className="tick">
          <line x1="110" y1="4" x2="110" y2="216" />
          <line x1="4" y1="110" x2="216" y2="110" />
          <circle cx="110" cy="110" r="64" fill="none" />
          <circle cx="110" cy="110" r="30" fill="none" />
        </g>
        <line x1="110" y1="110" x2={x} y2={y} stroke="#fff6e8" strokeWidth="2.5" />
      </svg>
      <div className="digits">{text}</div>
    </div>
  );
}

export function Confirm({ title, children, yes, danger, onYes, onNo, busy }) {
  useEffect(() => {
    const on = (e) => e.key === "Escape" && onNo();
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [onNo]);
  return (
    <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
      <div className="box">
        <h3>{title}</h3>
        <div className="muted">{children}</div>
        <div className="actions">
          <button className="btn ghost small" onClick={onNo} disabled={busy}>
            Keep it
          </button>
          <button className={`btn small${danger ? " danger" : ""}`} onClick={onYes} disabled={busy}>
            {yes}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Loading({ text = "Loading" }) {
  return (
    <div className="empty" role="status">
      <span className="muted">{text}…</span>
    </div>
  );
}

export function Problem({ error, retry }) {
  return (
    <div className="empty">
      <div className="error">{error}</div>
      {retry && (
        <button className="btn ghost small" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function SeatsLeft({ left, total }) {
  const share = left / total;
  const level = share < 0.1 ? "vlow" : share < 0.3 ? "low" : "";
  return (
    <div className={`meter ${level}`} role="img" aria-label={`${left} of ${total} seats left`}>
      <i style={{ width: `${Math.max(share * 100, left ? 3 : 0)}%` }} />
    </div>
  );
}

export function query() {
  const q = location.hash.split("?")[1] || "";
  return new URLSearchParams(q);
}
