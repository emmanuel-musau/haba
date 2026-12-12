import { useEffect, useSyncExternalStore } from "react";

import type { Role } from "./streams";

const BASE = import.meta.env.BASE_URL;
export const roles: Role[] = ["payer", "payee", "guardian"];

const subscribe = (l: () => void) => (window.addEventListener("popstate", l), () => window.removeEventListener("popstate", l));

export function navigate(path: string) {
  history.pushState(null, "", BASE + path);
  dispatchEvent(new PopStateEvent("popstate"));
}

/** The role in the URL, `/<role>`; the payer view when there is none. */
export function useRole(): Role {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  const role = roles.find((r) => path === BASE + r);
  useEffect(() => {
    if (!role) history.replaceState(null, "", BASE + "payer");
  }, [role]);
  return role ?? "payer";
}
