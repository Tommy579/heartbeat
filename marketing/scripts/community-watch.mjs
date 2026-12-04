#!/usr/bin/env node

import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const DEFAULT_QUERIES = [
  "cron monitoring",
  "dead man's switch",
  "uptime monitor",
];

const VALID_SOURCES = new Set(["hn", "reddit", "github", "all"]);
const USER_AGENT = "HeartbeatCommunityWatch/1.0 (Node.js ESM; +https://github.com/tommy579/heartbeat)";
const POLITE_DELAY_MS = 1200;

function printHelp() {
  console.log(`Usage: community-watch.mjs [options]

Veille communautaire multi-sources (Hacker News, Reddit, GitHub) sans clé API.

Options:
  --query <texte>              Mot-clé à rechercher (répétable; défaut: cron monitoring, dead man's switch, uptime monitor)
  --source <hn|reddit|github|all>  Source cible (défaut: all)
  --limit <nombre>             Nombre max de résultats par requête et source (défaut: 5)
  --json                       Affiche la sortie au format JSON structuré
  --dry-run                    Retourne des résultats simulés réalistes sans appel réseau
  -h, --help                   Affiche cette aide et quitte
`);
}

function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      query: { type: "string", multiple: true, short: "q" },
      source: { type: "string", default: "all", short: "s" },
      limit: { type: "string", default: "5", short: "l" },
      json: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false, short: "h" },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    return { help: true };
  }

  const source = values.source.toLowerCase();
  if (!VALID_SOURCES.has(source)) {
    throw new Error(`Source invalide "${values.source}". Valeurs attendues: hn, reddit, github, all.`);
  }

  const limit = Number.parseInt(values.limit, 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error(`Limite invalide "${values.limit}". Entier attendu entre 1 et 50.`);
  }

  const queries = values.query && values.query.length > 0
    ? values.query.map((q) => q.trim()).filter(Boolean)
    : DEFAULT_QUERIES;

  if (queries.length === 0) {
    throw new Error("Au moins une requête non vide est requise.");
  }

  return {
    help: false,
    queries,
    source,
    limit,
    json: values.json,
    dryRun: values["dry-run"],
  };
}

function getMockResults(source, query, limit) {
  const now = new Date("2026-12-03T18:00:00.000Z");
  const samples = {
    hn: [
      {
        source: "hn",
        query,
        title: `Ask HN: Lightweight self-hosted ${query} without heavy agents?`,
        url: "https://news.ycombinator.com/item?id=42091821",
        author: "devops_alex",
        createdAt: new Date(now.getTime() - 3 * 3600_000).toISOString(),
        score: 47,
        snippet: `Looking for a simple webhook-based ${query} tool with reliable alerting.`,
      },
      {
        source: "hn",
        query,
        title: `Why silent cron failures cost us 4 hours before anyone noticed (${query})`,
        url: "https://news.ycombinator.com/item?id=42088412",
        author: "pg_runner",
        createdAt: new Date(now.getTime() - 19 * 3600_000).toISOString(),
        score: 112,
        snippet: `Postmortem on backup jobs failing silently and switching to ${query}.`,
      },
    ],
    reddit: [
      {
        source: "reddit",
        query,
        title: `What do you use for ${query} across 30+ background jobs?`,
        url: "https://www.reddit.com/r/selfhosted/comments/1mock01/cron_check/",
        author: "u/homelab_sys",
        createdAt: new Date(now.getTime() - 7 * 3600_000).toISOString(),
        score: 29,
        snippet: `Need something with grace periods, Slack/email alerts, and minimal setup for ${query}.`,
      },
      {
        source: "reddit",
        query,
        title: `Looking for an affordable ${query} alternative with fast pings`,
        url: "https://www.reddit.com/r/devops/comments/1mock02/uptime_pings/",
        author: "u/k8s_builder",
        createdAt: new Date(now.getTime() - 26 * 3600_000).toISOString(),
        score: 18,
        snippet: `Comparing indie SaaS options for ${query} on small production workloads.`,
      },
    ],
    github: [
      {
        source: "github",
        query,
        title: `Feature request: built-in ${query} heartbeat ping endpoint`,
        url: "https://github.com/example/ops-tool/issues/418",
        author: "mchen-dev",
        createdAt: new Date(now.getTime() - 11 * 3600_000).toISOString(),
        score: 14,
        snippet: `Would love native support for ${query} pings when nightly sync finishes.`,
      },
      {
        source: "github",
        query,
        title: `Worker stuck silently without triggering ${query} alert`,
        url: "https://github.com/example/queue-runner/issues/92",
        author: "sre-lucas",
        createdAt: new Date(now.getTime() - 32 * 3600_000).toISOString(),
        score: 9,
        snippet: `Adding a ${query} check so stalled containers are detected within 2 minutes.`,
      },
    ],
  };

  return (samples[source] ?? []).slice(0, limit);
}

async function fetchJson(url, extraHeaders = {}) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
      ...extraHeaders,
    },
    signal: AbortSignal.timeout(12_000),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} (${url})`);
  }

  return response.json();
}

async function searchHackerNews(query, limit) {
  const params = new URLSearchParams({
    query,
    tags: "(story,ask_hn,show_hn)",
    hitsPerPage: String(limit),
  });
  const url = `https://hn.algolia.com/api/v1/search_by_date?${params.toString()}`;
  const data = await fetchJson(url);
  const hits = Array.isArray(data.hits) ? data.hits : [];

  return hits.slice(0, limit).map((hit) => ({
    source: "hn",
    query,
    title: hit.title || hit.story_title || "(sans titre)",
    url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
    author: hit.author || "unknown",
    createdAt: hit.created_at || null,
    score: hit.points ?? 0,
    snippet: (hit.story_text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180),
  }));
}

async function searchReddit(query, limit) {
  const params = new URLSearchParams({
    q: query,
    sort: "new",
    limit: String(limit),
    t: "month",
  });
  const url = `https://www.reddit.com/search.json?${params.toString()}`;
  const data = await fetchJson(url);
  const children = Array.isArray(data?.data?.children) ? data.data.children : [];

  return children.slice(0, limit).map(({ data: post }) => ({
    source: "reddit",
    query,
    title: post.title || "(sans titre)",
    url: post.permalink ? `https://www.reddit.com${post.permalink}` : post.url,
    author: post.author ? `u/${post.author}` : "unknown",
    createdAt: post.created_utc ? new Date(post.created_utc * 1000).toISOString() : null,
    score: post.score ?? 0,
    snippet: (post.selftext || "").replace(/\s+/g, " ").trim().slice(0, 180),
  }));
}

async function searchGitHub(query, limit) {
  const params = new URLSearchParams({
    q: `${query} is:issue is:open`,
    sort: "created",
    order: "desc",
    per_page: String(limit),
  });
  const url = `https://api.github.com/search/issues?${params.toString()}`;
  const data = await fetchJson(url, {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  });
  const items = Array.isArray(data.items) ? data.items : [];

  return items.slice(0, limit).map((issue) => ({
    source: "github",
    query,
    title: issue.title || "(sans titre)",
    url: issue.html_url,
    author: issue.user?.login || "unknown",
    createdAt: issue.created_at || null,
    score: issue.comments ?? 0,
    snippet: (issue.body || "").replace(/\s+/g, " ").trim().slice(0, 180),
  }));
}

const SOURCE_HANDLERS = {
  hn: searchHackerNews,
  reddit: searchReddit,
  github: searchGitHub,
};

function formatTextReport(payload) {
  const lines = [
    `Community Watch (${payload.dryRun ? "DRY-RUN" : "LIVE"}) — ${payload.total} résultat(s)`,
    `Sources: ${payload.sources.join(", ")} | Requêtes: ${payload.queries.join(", ")}`,
    "",
  ];

  for (const item of payload.results) {
    const datePart = item.createdAt ? item.createdAt.slice(0, 10) : "n/a";
    lines.push(`[${item.source.toUpperCase()}] (${item.query}) ${item.title}`);
    lines.push(`  ${item.url} | ${item.author} | ${datePart} | score: ${item.score}`);
    if (item.snippet) {
      lines.push(`  > ${item.snippet}`);
    }
  }

  if (payload.errors.length > 0) {
    lines.push("", "Erreurs:");
    for (const err of payload.errors) {
      lines.push(`  - [${err.source}] (${err.query}): ${err.message}`);
    }
  }

  return lines.join("\n");
}

async function main() {
  const config = parseCliArgs(process.argv.slice(2));
  if (config.help) {
    printHelp();
    return;
  }

  const targetSources = config.source === "all"
    ? ["hn", "reddit", "github"]
    : [config.source];

  const results = [];
  const errors = [];
  let firstRequest = true;

  for (const source of targetSources) {
    for (const query of config.queries) {
      if (config.dryRun) {
        results.push(...getMockResults(source, query, config.limit));
        continue;
      }

      if (!firstRequest) {
        await delay(POLITE_DELAY_MS);
      }
      firstRequest = false;

      try {
        const items = await SOURCE_HANDLERS[source](query, config.limit);
        results.push(...items);
      } catch (error) {
        errors.push({
          source,
          query,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    dryRun: config.dryRun,
    sources: targetSources,
    queries: config.queries,
    limit: config.limit,
    total: results.length,
    results,
    errors,
  };

  if (config.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(formatTextReport(payload));
  }

  if (errors.length > 0 && results.length === 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`Erreur fatale: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
