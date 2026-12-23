import { useMemo, useState } from "react";
import { Posters } from "./Home.jsx";
import { clock, dayKey, dayLabel, dayMonth, rupees } from "./format.js";
import { link } from "./router.js";
import { useLoad } from "./session.js";
import { Loading, Poster, Problem, SeatsLeft } from "./ui.jsx";

export function Movies() {
  const { data, error, reload } = useLoad("/movies");
  return (
    <div className="wrap section">
      <div className="section-head">
        <h1 style={{ fontSize: "clamp(40px,6vw,64px)" }}>Matches</h1>
        <span className="muted">Next 7 days at the Narendra Modi Stadium</span>
      </div>
      {error ? <Problem error={error} retry={reload} /> : <Posters movies={data} />}
    </div>
  );
}

export function Movie({ id }) {
  const { data, error, reload } = useLoad(`/movies/${id}`, { every: 15000 });
  const days = useMemo(() => {
    const map = new Map();
    for (const s of data?.shows ?? []) {
      const k = dayKey(s.starts_at);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(s);
    }
    return [...map.entries()];
  }, [data]);
  const [picked, setPicked] = useState(null);
  if (error) return <Problem error={error} retry={reload} />;
  if (!data) return <Loading />;
  const [key, shows] = days.find(([k]) => k === picked) ?? days[0] ?? [null, []];
  const [c0, c1] = Array.isArray(data.palette) ? data.palette : String(data.palette || "").split(",");
  return (
    <>
    <div className="movie-band" style={{ "--c0": c0 || "#341824", "--c1": c1 || "#8b1a33" }}>
    <div className="wrap">
      <div className="movie-top">
        <div className="art">
          <Poster movie={data} />
        </div>
        <div className="movie-info">
          <h1>{data.title}</h1>
          <div className="facts">
            <span className="chip">{Math.floor(data.runtime_min / 60)} h {data.runtime_min % 60 ? `${data.runtime_min % 60} min` : ""}</span>
            <span className="chip">{data.genre}</span>
            <span className="chip">{data.year}</span>
          </div>
          <p>{data.blurb}</p>
        </div>
      </div>
    </div>
    </div>
    <div className="wrap">
      <section className="section" style={{ paddingTop: 20 }}>
        <h2 style={{ marginBottom: 18 }}>Pick a date</h2>
        {days.length === 0 ? (
          <p className="muted">No dates are scheduled for this match this week.</p>
        ) : (
          <>
            <div className="days" role="group" aria-label="Day">
              {days.map(([k, list]) => (
                <button key={k} className="day" aria-pressed={k === key} onClick={() => setPicked(k)}>
                  <b>{dayLabel(list[0].starts_at)}</b>
                  <span>{dayMonth(list[0].starts_at)}</span>
                </button>
              ))}
            </div>
            <div className="shows">
              {shows.map((s) => (
                <div className="show-row" key={s.id}>
                  <span className="time">{clock(s.starts_at)}</span>
                  <div>
                    <b>{s.screen}</b>
                    <div className="muted" style={{ fontSize: 14 }}>
                      From {rupees(s.from_price)}
                    </div>
                  </div>
                  <div className="meter-cell">
                    <SeatsLeft left={s.left} total={s.total} />
                    <span className="faint" style={{ fontSize: 13 }}>
                      {s.left === 0 ? "Sold out" : `${s.left} seats left`}
                    </span>
                  </div>
                  <a className="btn small" href={link(`/show/${s.id}`)} aria-disabled={s.left === 0}>
                    {s.left === 0 ? "View stadium" : "Choose seats"}
                  </a>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
    </>
  );
}
