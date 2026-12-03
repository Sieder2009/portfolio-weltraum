import { avatarUrl, type GazerProfile, type Stargazer } from "./starKinds";

// GitHub stars: every star the repository gets on GitHub sends one more ship into the battle in the background
// (the star squadron). The number comes from GitHub's public API, without a login: asked at the start and then
// every two minutes while the page is visible. (GitHub allows 60 such requests an hour per visitor; the browser
// keeps the answer for a minute and then asks "changed?", and "unchanged" answers don't count.)

/** the repository whose stars count: owner/name on GitHub */
export const STAR_REPO = "Sieder2009/portfolio-weltraum";

const STORE = "weltraum.github-stars";
const EVERY = 2 * 60 * 1000;

/**
 * Calls `onCount(count, before)` with the number of stars: at once with the number from the last visit (then `before`
 * is the same), and again whenever GitHub reports a different one (`before`: the number until then, null on a first
 * visit).
 */
export function watchStars(onCount: (count: number, before: number | null) => void) {
  let known: number | null = null;
  try {
    const saved = localStorage.getItem(STORE);
    if (saved && /^\d+$/.test(saved)) known = Number(saved);
  } catch {
    /* storage blocked: start from nothing */
  }
  if (known !== null) onCount(known, known);

  let asking = false;
  const ask = async () => {
    if (asking || document.hidden) return;
    asking = true;
    try {
      const res = await fetch(`https://api.github.com/repos/${STAR_REPO}`, { headers: { Accept: "application/vnd.github+json" } });
      if (!res.ok) return;
      const count = Number((await res.json())?.stargazers_count);
      if (!Number.isInteger(count) || count < 0 || count === known) return;
      const before = known;
      known = count;
      try {
        localStorage.setItem(STORE, String(count));
      } catch {
        /* (only the next visit forgets it) */
      }
      onCount(count, before);
    } catch {
      /* offline, blocked or out of requests: the battle goes on with what it has */
    } finally {
      asking = false;
    }
  };
  void ask();
  window.setInterval(ask, EVERY);
  document.addEventListener("visibilitychange", () => void ask());
}

// ---------- Who starred it: a star in the sky for each (see starKinds.ts) ----------
// GitHub only lists the stargazers to someone who is logged in, so the page doesn't ask GitHub itself: every day at
// 9:00 German time a workflow writes the list, with the profiles, into public/stargazers.json (see
// scripts/stargazers.mjs). The page reads that file from the repository on GitHub, so it is the newest list wherever
// the site is hosted, and the copy that went out with the site when GitHub can't be reached.

const LIST_STORE = "weltraum.github-stargazers";
const LIST_URLS = [`https://raw.githubusercontent.com/${STAR_REPO}/main/public/stargazers.json`, "./stargazers.json"];
/** while the page stays open, it looks for a newer list every hour */
const EVERY_HOUR = 60 * 60 * 1000;

interface SavedList {
  /** the format (2: with pictures and profiles; an older list is replaced at once) */
  v: 2;
  /** when the list was last read (ms) */
  checked: number;
  list: Stargazer[];
}

/** a GitHub name: letters, digits and dashes, at most 39 */
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;

/** text from the list (or from storage), trimmed to a sensible length; nothing if it isn't text */
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);

/** the parts of a GitHub profile the card shows */
function readProfile(p: unknown): GazerProfile | undefined {
  if (!p || typeof p !== "object") return undefined;
  const o = p as Record<string, unknown>;
  return { name: text(o.name, 60), bio: text(o.bio, 200), followers: count(o.followers), repos: count(o.repos) };
}

/** one stargazer of the list (or of storage), or null when it doesn't look like one */
function readGazer(g: unknown): Stargazer | null {
  const o = (g ?? {}) as Record<string, unknown>;
  if (typeof o.login !== "string" || !LOGIN.test(o.login)) return null;
  return {
    login: o.login,
    at: typeof o.at === "string" ? o.at : "",
    avatar: avatarUrl(o.avatar, 64) ? (o.avatar as string) : undefined,
    profile: readProfile(o.profile),
  };
}

const readGazers = (list: unknown) => (Array.isArray(list) ? list.map(readGazer).filter((g): g is Stargazer => !!g) : null);

function readSaved(): SavedList | null {
  try {
    const saved = JSON.parse(localStorage.getItem(LIST_STORE) || "null");
    const list = saved?.v === 2 && typeof saved.checked === "number" ? readGazers(saved.list) : null;
    return list ? { v: 2, checked: saved.checked, list } : null;
  } catch {
    return null;
  }
}

/**
 * The people who starred the repository, oldest first, as the daily list has them. Calls `onList(list, fresh)` at
 * once with the list kept from the last visit, and again whenever the list has changed; `fresh` are the names that
 * were not there before (none on a first visit).
 */
export function watchStargazers(onList: (list: Stargazer[], fresh: string[]) => void) {
  let saved = readSaved();
  if (saved) onList(saved.list, []);

  let asking = false;
  const ask = async () => {
    if (asking || document.hidden) return;
    asking = true;
    try {
      let list: Stargazer[] | null = null;
      for (const url of LIST_URLS) {
        try {
          // ("no-cache": the browser asks whether the list changed, a short answer when it hasn't)
          const res = await fetch(url, { cache: "no-cache" });
          if (res.ok) list = readGazers((await res.json())?.stargazers);
        } catch {
          /* (on to the next place) */
        }
        if (list) break;
      }
      if (!list) return;
      const before = saved;
      const known = new Set(before?.list.map((g) => g.login));
      const fresh = before ? list.filter((g) => !known.has(g.login)).map((g) => g.login) : [];
      const changed = !before || JSON.stringify(before.list) !== JSON.stringify(list);
      saved = { v: 2, checked: Date.now(), list };
      try {
        localStorage.setItem(LIST_STORE, JSON.stringify(saved));
      } catch {
        /* (the next visit reads it again) */
      }
      if (changed) onList(list, fresh);
    } finally {
      asking = false;
    }
  };

  void ask();
  // (while the page stays open, and when the visitor comes back to it after a while)
  const check = () => {
    if (!saved || Date.now() - saved.checked > EVERY_HOUR) void ask();
  };
  window.setInterval(check, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", check);
}
