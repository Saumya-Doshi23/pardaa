import { useEffect, useState } from "react";

// Pages live in the part of the address after the #, so the server needs no special routes.
const ROUTES = [
  ["home", /^\/?$/],
  ["movies", /^\/movies$/],
  ["movie", /^\/movie\/(\d+)$/],
  ["show", /^\/show\/(\d+)$/],
  ["checkout", /^\/checkout\/([A-Z0-9-]+)$/],
  ["ticket", /^\/ticket\/([A-Z0-9-]+)$/],
  ["tickets", /^\/tickets$/],
  ["login", /^\/login$/],
  ["gate", /^\/gate$/],
  ["admin", /^\/admin$/],
  ["lab", /^\/lab$/],
];

export function parse(hash) {
  const path = hash.replace(/^#/, "").split("?")[0] || "/";
  for (const [name, pattern] of ROUTES) {
    const m = path.match(pattern);
    if (m) return { name, id: m[1] };
  }
  return { name: "missing" };
}

export function useRoute() {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parse(location.hash));
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const go = (path) => {
  location.hash = path;
};
export const link = (path) => `#${path}`;
