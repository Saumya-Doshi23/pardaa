import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { go } from "./router.js";

export const Session = createContext(null);

// The person using the site (or nobody, for a visitor), plus a `call` for the API
// that sends the login token and sends people to the login page when it stops working.
export function useSession() {
  const { session, login, logout, config } = useContext(Session);
  const call = useCallback(
    async (path, options) => {
      try {
        return await api(path, { ...options, token: session?.token });
      } catch (err) {
        if (err.status === 401 && session) {
          logout();
          go(`/login?next=${encodeURIComponent(location.hash.slice(1))}`);
        }
        throw err;
      }
    },
    [session, logout],
  );
  return { user: session, loggedIn: Boolean(session), login, logout, call, config };
}

// Loads something and lets the page reload it. `every` repeats it quietly.
export function useLoad(path, { every = 0 } = {}) {
  const { call } = useSession();
  const [state, setState] = useState({ path: null, data: null, error: "" });
  const [version, setVersion] = useState(0);
  const quiet = useRef(false);

  useEffect(() => {
    if (!path) return undefined;
    let stale = false;
    const run = () =>
      call(path)
        .then((data) => !stale && setState({ path, data, error: "" }))
        .catch((err) => !stale && !quiet.current && setState({ path, data: null, error: err.message }));
    run();
    quiet.current = true;
    const timer = every ? setInterval(() => !document.hidden && run(), every) : 0;
    return () => {
      stale = true;
      quiet.current = false;
      clearInterval(timer);
    };
  }, [path, version, call, every]);

  const current = state.path === path;
  return {
    data: current ? state.data : null,
    error: current ? state.error : "",
    reload: useCallback(() => setVersion((v) => v + 1), []),
  };
}

export function useAsync() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async (fn) => {
    setBusy(true);
    setError("");
    try {
      return await fn();
    } catch (err) {
      setError(err.message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => () => {}, []);
  return { busy, error, run, setError };
}
