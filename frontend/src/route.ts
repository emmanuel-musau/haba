import { useSyncExternalStore } from "react";

import type { Role } from "./streams";

const BASE = import.meta.env.BASE_URL;
export const roles: Role[] = ["payer", "payee", "guardian"];

const subscribe = (l: () => void) => (window.addEventListener("popstate", l), () => window.removeEventListener("popstate", l));

export function navigate(path: string) {
  history.pushState(null, "", BASE + path);
  dispatchEvent(new PopStateEvent("popstate"));
}

const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);

/** The path of payment stream `id`'s public page. */
export const streamPath = (id: string) => `s/${id}`;

/** The payment stream ID in the URL, `/s/<id>`, or null on any other page. */
export function useStreamId(): string | null {
  const path = usePath();
  return path.startsWith(BASE + "s/") ? path.slice(BASE.length + 2).toLowerCase() : null;
}

/** The role in the URL, `/<role>`, or null on the home page. */
export function useRole(): Role | null {
  const path = usePath();
  return roles.find((r) => path === BASE + r) ?? null;
}
