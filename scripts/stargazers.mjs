// Asks GitHub who starred the repository and writes public/stargazers.json, which the stars in the sky read (see
// src/ui/stargazers.ts). GitHub only lists the stargazers to someone who is logged in, so the page can't ask itself:
// this runs every day at 9:00 German time in .github/workflows/stargazers.yml, logged in as the workflow.
// Locally: `node scripts/stargazers.mjs` (with GITHUB_TOKEN set, or else through a logged-in GitHub CLI).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = process.env.STAR_REPO || "Sieder2009/portfolio-weltraum";
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "stargazers.json");
/** profiles are fetched for at most this many people (the page only shows them for rare stars) */
const MAX_PROFILES = 300;

async function api(route, accept = "application/vnd.github+json") {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return JSON.parse(execFileSync("gh", ["api", "-H", `Accept: ${accept}`, route], { encoding: "utf8", maxBuffer: 1 << 26 }));
  const res = await fetch(`https://api.github.com/${route}`, {
    headers: { Accept: accept, Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "stargazers-sky" },
  });
  if (!res.ok) throw new Error(`${route}: ${res.status} ${await res.text()}`);
  return res.json();
}

/**
 * GitHub's schedule only knows UTC: the workflow starts at 7:00 and at 8:00 UTC, and only the start that is 9:00 in
 * Germany (8:00 UTC in winter, 7:00 UTC in summer) goes on. A run by hand always goes on.
 */
function nineInGermany(cron) {
  if (!cron) return true;
  const hour = Number(cron.trim().split(/\s+/)[1]);
  const now = new Date();
  const berlin = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", hour: "numeric", hourCycle: "h23" }).format(now));
  const offset = (((berlin - now.getUTCHours()) % 24) + 24) % 24;
  return hour === 9 - offset;
}

const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

async function main() {
  if (!nineInGermany(process.env.SCHEDULE)) {
    console.log("not 9:00 in Germany: nothing to do");
    return;
  }
  const rows = [];
  for (let page = 1; page <= 50; page++) {
    const batch = await api(`repos/${REPO}/stargazers?per_page=100&page=${page}`, "application/vnd.github.star+json");
    rows.push(...batch);
    if (batch.length < 100) break;
  }
  const stargazers = [];
  for (const [i, row] of rows.entries()) {
    const login = row?.user?.login;
    if (typeof login !== "string") continue;
    const entry = { login, at: row.starred_at ?? "", avatar: row.user.avatar_url ?? "" };
    if (i < MAX_PROFILES) {
      const u = await api(`users/${encodeURIComponent(login)}`);
      entry.profile = { name: text(u.name, 60), bio: text(u.bio, 200), followers: u.followers, repos: u.public_repos };
    }
    stargazers.push(entry);
  }
  const json = `${JSON.stringify({ stargazers }, null, 2)}\n`;
  const before = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (json === before) {
    console.log(`${stargazers.length} stargazers, unchanged`);
    return;
  }
  fs.writeFileSync(OUT, json);
  console.log(`${stargazers.length} stargazers written to public/stargazers.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
