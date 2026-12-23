import { useEffect, useImperativeHandle, useRef, useState } from "react";

// Loads the 3D code only when a hall is on screen, so the rest of the site stays light.
export default function Hall3D({ ref, show, state, preview = false, onPick, onHover, onMode, onFail }) {
  const box = useRef(null);
  const hall = useRef(null);
  const latest = useRef({ state, onPick, onHover, onMode });
  latest.current = { state, onPick, onHover, onMode };
  const [ready, setReady] = useState(false);

  useImperativeHandle(ref, () => ({
    viewFrom: (id) => hall.current?.viewFrom(id),
    overview: () => hall.current?.overview(),
    setTicket: (data) => hall.current?.setTicket(data),
    neighbour: (id, dx, dz) => hall.current?.neighbour(id, dx, dz),
    get mode() {
      return hall.current?.mode ?? "map";
    },
  }));

  useEffect(() => {
    let dead = false;
    let created = null;
    const loader = show.layout.kind === "stadium"
      ? import("./hall/stadium.js").then((m) => m.createStadium)
      : import("./hall/scene.js").then((m) => m.createHall);
    loader
      .then((createHall) => {
        if (dead) return;
        created = createHall(box.current, {
          layout: show.layout,
          palette: show.movie.palette,
          title: show.movie.title,
          preview,
          onPick: (s) => latest.current.onPick?.(s),
          onHover: (s, x, y) => latest.current.onHover?.(s, x, y),
          onMode: (m, id) => latest.current.onMode?.(m, id),
        });
        hall.current = created;
        window.__hall = created;
        created.update(latest.current.state);
        setReady(true);
      })
      .catch((error) => {
        console.error("3D hall failed", error);
        if (!dead) onFail?.(error);
      });
    return () => {
      dead = true;
      created?.dispose();
      hall.current = null;
    };
    // The hall is rebuilt only for a different show.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show.id, preview]);

  useEffect(() => {
    if (ready) hall.current?.update(state);
  }, [state, ready]);

  return <div className="hall" ref={box} aria-hidden={preview} />;
}
