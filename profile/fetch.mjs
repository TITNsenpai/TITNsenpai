import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(HERE, 'config.json');
const OUT_DIR = path.join(HERE, 'data');
const OUT_FILE = path.join(OUT_DIR, 'github.json');

const QUERY = `
query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      totalCount
      nodes {
        name
        stargazerCount
        primaryLanguage { name }
        languages(first: 12, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

export function computeStreaks(weeks) {
  const days = weeks.flatMap((w) => w);
  let longest = { days: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run += 1;
      if (run > longest.days) longest = { days: run, start: runStart, end: d.date };
    } else {
      run = 0;
      runStart = null;
    }
  }

  let idx = days.length - 1;
  if (idx >= 0 && days[idx].count === 0) idx -= 1;
  let cDays = 0;
  let cEnd = null;
  let cStart = null;
  while (idx >= 0 && days[idx].count > 0) {
    if (cDays === 0) cEnd = days[idx].date;
    cStart = days[idx].date;
    cDays += 1;
    idx -= 1;
  }
  const current = cDays > 0 ? { days: cDays, start: cStart, end: cEnd } : { days: 0, start: null, end: null };
  return { current, longest };
}

export function normalizeUser(login, u) {
  const repos = (u.repositories?.nodes ?? []).map((r) => ({
    name: r.name,
    stars: r.stargazerCount ?? 0,
    language: r.primaryLanguage?.name ?? null,
  }));
  const langTotals = new Map();
  let stars = 0;
  for (const r of u.repositories?.nodes ?? []) {
    stars += r.stargazerCount ?? 0;
    for (const edge of r.languages?.edges ?? []) {
      const name = edge?.node?.name;
      if (!name) continue;
      langTotals.set(name, (langTotals.get(name) ?? 0) + (edge.size ?? 0));
    }
  }
  const languages = [...langTotals.entries()]
    .map(([name, size]) => ({ name, size }))
    .sort((a, b) => b.size - a.size);

  const cal = u.contributionsCollection?.contributionCalendar ?? { totalContributions: 0, weeks: [] };
  const weeks = (cal.weeks ?? []).map((w) =>
    (w.contributionDays ?? []).map((d) => ({ date: d.date, count: d.contributionCount ?? 0 })),
  );

  return {
    fetchedAt: new Date().toISOString(),
    login,
    followers: u.followers?.totalCount ?? 0,
    repoCount: u.repositories?.totalCount ?? repos.length,
    stars,
    commits: u.contributionsCollection?.totalCommitContributions ?? 0,
    pullRequests: u.contributionsCollection?.totalPullRequestContributions ?? 0,
    issues: u.contributionsCollection?.totalIssueContributions ?? 0,
    totalContributions: cal.totalContributions ?? 0,
    languages,
    repos,
    calendar: { weeks },
    streaks: computeStreaks(weeks),
  };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.log('No GITHUB_TOKEN set — skipping the fetch. Cards will use sample data.');
    return;
  }
  const cfg = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const to = new Date();
  const from = new Date(to.getTime() - 365 * 24 * 60 * 60 * 1000);

  const resp = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': `${cfg.username}-profile-cards`,
    },
    body: JSON.stringify({
      query: QUERY,
      variables: { login: cfg.username, from: from.toISOString(), to: to.toISOString() },
    }),
  });
  if (!resp.ok) throw new Error(`GitHub GraphQL failed: HTTP ${resp.status}`);
  const payload = await resp.json();
  if (payload.errors?.length) throw new Error(`GitHub GraphQL errors: ${JSON.stringify(payload.errors)}`);
  if (!payload.data?.user) throw new Error(`GitHub user not found: ${cfg.username}`);

  const out = normalizeUser(cfg.username, payload.data.user);
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${OUT_FILE} (${out.repoCount} repos, ${out.stars} stars, ${out.totalContributions} contributions).`);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('fetch.mjs')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
