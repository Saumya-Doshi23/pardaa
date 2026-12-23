import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api.js";
import Admin from "./Admin.jsx";
import Auth from "./Auth.jsx";
import Checkout from "./Checkout.jsx";
import { setZone } from "./format.js";
import Gate from "./Gate.jsx";
import Home from "./Home.jsx";
import Lab from "./Lab.jsx";
import { Movie, Movies } from "./Movies.jsx";
import { go, useRoute } from "./router.js";
import { Session } from "./session.js";
import SeatPage from "./SeatPage.jsx";
import Shell from "./Shell.jsx";
import { TicketPage, Tickets } from "./Tickets.jsx";

// sessionStorage: the login ends when the tab closes.
const KEY = "pardaa-session";

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    return saved?.token ? saved : null;
  } catch {
    return null;
  }
}

const NEEDS_LOGIN = new Set(["checkout", "ticket", "tickets", "gate", "admin", "lab"]);

export default function App() {
  const [session, setSession] = useState(load);
  const [config, setConfig] = useState({ demo: false, hold_seconds: 300 });
  const route = useRoute();

  useEffect(() => {
    api("/config")
      .then((c) => {
        setZone(c.timezone);
        setConfig(c);
      })
      .catch(() => {});
  }, []);

  const login = useCallback((data) => {
    const next = { token: data.access_token, name: data.name, email: data.email, role: data.role };
    sessionStorage.setItem(KEY, JSON.stringify(next));
    setSession(next);
  }, []);
  const logout = useCallback(() => {
    sessionStorage.removeItem(KEY);
    setSession(null);
  }, []);
  const value = useMemo(() => ({ session, login, logout, config }), [session, login, logout, config]);

  useEffect(() => {
    if (!session && NEEDS_LOGIN.has(route.name)) go(`/login?next=${encodeURIComponent(location.hash.slice(1))}`);
  }, [session, route.name]);

  let page;
  switch (route.name) {
    case "home":
      page = <Home />;
      break;
    case "movies":
      page = <Movies />;
      break;
    case "movie":
      page = <Movie id={route.id} />;
      break;
    case "show":
      page = <SeatPage id={route.id} />;
      break;
    case "checkout":
      page = session && <Checkout refCode={route.id} />;
      break;
    case "ticket":
      page = session && <TicketPage refCode={route.id} />;
      break;
    case "tickets":
      page = session && <Tickets />;
      break;
    case "login":
      page = <Auth />;
      break;
    case "gate":
      page = session && <Gate />;
      break;
    case "admin":
      page = session && <Admin />;
      break;
    case "lab":
      page = session && <Lab />;
      break;
    default:
      page = (
        <div className="wrap empty">
          <h2>No such page</h2>
          <a className="btn" href="#/">
            Back to the foyer
          </a>
        </div>
      );
  }
  return (
    <Session.Provider value={value}>
      <Shell route={route}>{page}</Shell>
    </Session.Provider>
  );
}
