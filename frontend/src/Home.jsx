import { useState } from "react";
import Hall3D from "./Hall3D.jsx";
import { clock, dayLabel } from "./format.js";
import { link } from "./router.js";
import { useLoad } from "./session.js";
import { Poster } from "./ui.jsx";

function Hero() {
  const { data } = useLoad("/featured");
  const [failed, setFailed] = useState(false);
  return (
    <section className="hero curtain">
      <div className="wrap">
        <div className="hero-text">
          <h1>See the match from your seat before you book it.</h1>
          <p>
            Fly over the Narendra Modi Stadium in 3D, sit in any seat to check your view of the pitch, hold it for five
            minutes and pay. Your QR ticket is ready the moment you do.
          </p>
          <ul className="hero-facts">
            <li>3D stadium, any seat</li>
            <li>5 minute hold</li>
            <li>QR ticket at the gate</li>
          </ul>
          <div className="hero-actions">
            <a className="btn" href={link("/movies")}>
              Choose a match
            </a>
            <a className="btn ghost" href={link("/lab")}>
              Try to double-book a seat
            </a>
          </div>
        </div>
        <div className="arch">
          {data && !failed && (
            <Hall3D
              show={data}
              preview
              state={{ sold: data.seats.sold, held: data.seats.held, selected: [], mine: [], minePaid: [], showBest: false }}
              onFail={() => setFailed(true)}
            />
          )}
          {data && (
            <div className="hero-credit">
              Next: {data.movie.title}, {dayLabel(data.starts_at).toLowerCase()} at {clock(data.starts_at)}.
            </div>
          )}
        </div>
      </div>
      <div className="marquee" aria-hidden="true" />
    </section>
  );
}

function Venue() {
  return (
    <section className="venue wrap">
      <div className="venue-text">
        <h2>The real stadium, to scale in spirit.</h2>
        <p>
          Narendra Modi Stadium in Ahmedabad is the largest cricket ground in the world, with room for about 1.3 lakh
          people. Pardaa models it as a smaller demo bowl of about 2,000 seats, with a lower tier and an upper
          tier like the real one, and the real stand names, so you can still judge a view before you pay.
        </p>
        <small>Photos from Wikimedia Commons, released under CC0.</small>
      </div>
      <figure className="venue-wide">
        <img src={`${import.meta.env.BASE_URL}venue/stadium-dusk.jpg`} alt="Narendra Modi Stadium at dusk, seen from the stands" loading="lazy" />
      </figure>
      <figure className="venue-tall">
        <img src={`${import.meta.env.BASE_URL}venue/stadium-stands.jpg`} alt="Rows of violet seats and the upper tier of the stadium" loading="lazy" />
      </figure>
    </section>
  );
}

function Race() {
  return (
    <div className="trust wrap">
      <div>
        <h2>Two people can never hold the same seat.</h2>
        <p>
          The database enforces it, not the page. Open the Break it page and send twenty people at one seat in the same
          instant. One of them gets it, and the page shows the row that proves it.
        </p>
        <p style={{ marginTop: 20 }}>
          <a className="btn ghost" href={link("/lab")}>
            Run the race
          </a>
        </p>
      </div>
      <div aria-hidden="true" style={{ display: "grid", gridTemplateColumns: "repeat(10, 1fr)", gap: 6 }}>
        {Array.from({ length: 20 }, (_, i) => (
          <i
            key={i}
            style={{ aspectRatio: "1", borderRadius: "5px 5px 2px 2px", background: i === 7 ? "var(--lamp)" : "var(--wine-600)" }}
          />
        ))}
      </div>
    </div>
  );
}

export default function Home() {
  const { data } = useLoad("/movies");
  return (
    <>
      <Hero />
      <section className="section wrap">
        <div className="section-head">
          <h2>Coming up</h2>
          <a className="muted" href={link("/movies")}>
            All matches
          </a>
        </div>
        <div className="filmstrip">
          <Posters movies={data} />
        </div>
      </section>
      <Venue />
      <Race />
    </>
  );
}

export function Posters({ movies }) {
  if (!movies) return <p className="muted">Loading matches…</p>;
  return (
    <div className="posters">
      {movies.map((m) => (
        <a key={m.id} className="poster-card" href={link(`/movie/${m.id}`)}>
          <div className="art">
            <Poster movie={m} />
          </div>
          <h3>{m.title}</h3>
          <span className="meta">
            {m.genre} · {Math.floor(m.runtime_min / 60)} h {m.runtime_min % 60 ? `${m.runtime_min % 60} min` : ""}
          </span>
          <span className="next">
            Next: {dayLabel(m.next_show)}, {clock(m.next_show)}
          </span>
        </a>
      ))}
    </div>
  );
}
