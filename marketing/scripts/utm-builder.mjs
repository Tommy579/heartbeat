#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BASE_TARGETS = Object.freeze({
  web: "https://heartbeat-web-production.up.railway.app",
  polar: "https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA",
});

export const CHANNEL_PRESETS = Object.freeze({
  producthunt: {
    label: "Product Hunt",
    utm_source: "producthunt",
    utm_medium: "launch",
    utm_content: "producthunt",
  },
  r_saas: {
    label: "Reddit r/SaaS",
    utm_source: "reddit",
    utm_medium: "social",
    utm_content: "r_saas",
  },
  r_selfhosted: {
    label: "Reddit r/selfhosted",
    utm_source: "reddit",
    utm_medium: "social",
    utm_content: "r_selfhosted",
  },
  showhn: {
    label: "Show HN (Hacker News)",
    utm_source: "hackernews",
    utm_medium: "social",
    utm_content: "showhn",
  },
  outreach: {
    label: "Direct Outreach (X / Email / IH)",
    utm_source: "outreach",
    utm_medium: "direct",
    utm_content: "outreach",
  },
  github: {
    label: "GitHub (README / Awesome Lists)",
    utm_source: "github",
    utm_medium: "referral",
    utm_content: "github",
  },
});

const DEFAULT_CAMPAIGN = "launch_v1";
const DEFAULT_LOG_FILE = path.join(__dirname, "logs", "utm-history.jsonl");

function sanitizeUtmValue(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9._-]/g, "");
}

function normalizePath(rawPath) {
  if (!rawPath || rawPath === "/") {
    return "/";
  }
  return rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
}

function printHelp() {
  const channelList = Object.keys(CHANNEL_PRESETS).join(", ");
  console.log(`Heartbeat UTM Builder (Node.js ESM, zero dependency)

Usage:
  node marketing/scripts/utm-builder.mjs [options]

Options:
  -c, --channel <list>     Canaux cibles (virgule-separes ou repetes).
                           Defaut : tous (${channelList})
  -t, --target <type>      Cible URL : all | web | polar (defaut: all)
  -p, --path <route>       Chemin relatif pour la cible web (defaut: /)
      --campaign <name>    Valeur utm_campaign (defaut: ${DEFAULT_CAMPAIGN})
      --content <value>    Force utm_content pour tous les liens generes
      --term <value>       Ajoute utm_term optionnel
  -f, --format <fmt>       Format de sortie : markdown | md | json (defaut: markdown)
  -o, --output <file>      Ecrit le resultat dans un fichier (sinon stdout)
      --log [file]         Enregistre un journal JSONL local (defaut: marketing/scripts/logs/utm-history.jsonl)
      --dry-run            Simule l'execution sans ecrire de fichiers (--output / --log)
  -h, --help               Affiche cette aide

Cibles par defaut:
  web   -> ${BASE_TARGETS.web}
  polar -> ${BASE_TARGETS.polar}

Exemples:
  node marketing/scripts/utm-builder.mjs --dry-run
  node marketing/scripts/utm-builder.mjs --channel producthunt,showhn --campaign launch_j0
  node marketing/scripts/utm-builder.mjs -c r_saas -c r_selfhosted -t web -p /pricing -f json
  node marketing/scripts/utm-builder.mjs --channel outreach --target polar --log
  node marketing/scripts/utm-builder.mjs --format markdown --output ./utm-links.md --log ./utm.jsonl
`);
}

function parseCliArgs(argv) {
  const options = {
    channels: [],
    target: "all",
    path: "/",
    campaign: DEFAULT_CAMPAIGN,
    content: "",
    term: "",
    format: "markdown",
    output: "",
    logEnabled: false,
    logFile: DEFAULT_LOG_FILE,
    dryRun: false,
    help: false,
  };

  const requireValue = (flag, index) => {
    const val = argv[index + 1];
    if (val === undefined || val.startsWith("-")) {
      throw new Error(`L'option ${flag} requiert une valeur.`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eqIndex = arg.indexOf("=");
    const flag = eqIndex !== -1 ? arg.slice(0, eqIndex) : arg;
    const inlineValue = eqIndex !== -1 ? arg.slice(eqIndex + 1) : null;

    switch (flag) {
      case "-h":
      case "--help":
        options.help = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "-c":
      case "--channel": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        for (const item of raw.split(",")) {
          const trimmed = item.trim();
          if (trimmed) options.channels.push(trimmed);
        }
        break;
      }
      case "-t":
      case "--target": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.target = raw.trim().toLowerCase();
        break;
      }
      case "-p":
      case "--path": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.path = raw.trim();
        break;
      }
      case "--campaign": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.campaign = raw;
        break;
      }
      case "--content": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.content = raw;
        break;
      }
      case "--term": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.term = raw;
        break;
      }
      case "-f":
      case "--format": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.format = raw.trim().toLowerCase();
        break;
      }
      case "-o":
      case "--output": {
        const raw = inlineValue ?? requireValue(flag, i);
        if (inlineValue === null) i += 1;
        options.output = raw.trim();
        break;
      }
      case "--log": {
        options.logEnabled = true;
        if (inlineValue !== null) {
          if (inlineValue.trim()) {
            options.logFile = path.resolve(inlineValue.trim());
          }
        } else if (argv[i + 1] && !argv[i + 1].startsWith("-")) {
          options.logFile = path.resolve(argv[i + 1].trim());
          i += 1;
        }
        break;
      }
      default:
        throw new Error(`Option inconnue : ${arg}. Utilisez --help pour voir la syntaxe.`);
    }
  }

  if (options.channels.length === 0) {
    options.channels = Object.keys(CHANNEL_PRESETS);
  } else {
    options.channels = [...new Set(options.channels)];
  }

  for (const ch of options.channels) {
    if (!Object.hasOwn(CHANNEL_PRESETS, ch)) {
      throw new Error(
        `Canal invalide "${ch}". Canaux supportes : ${Object.keys(CHANNEL_PRESETS).join(", ")}`
      );
    }
  }

  if (!["all", "web", "polar"].includes(options.target)) {
    throw new Error(`Cible invalide "${options.target}". Valeurs acceptees : all, web, polar.`);
  }

  if (!["markdown", "md", "json"].includes(options.format)) {
    throw new Error(`Format invalide "${options.format}". Valeurs acceptees : markdown, md, json.`);
  }

  const cleanCampaign = sanitizeUtmValue(options.campaign);
  if (!cleanCampaign) {
    throw new Error("La valeur --campaign ne peut pas etre vide.");
  }
  options.campaign = cleanCampaign;
  options.content = options.content ? sanitizeUtmValue(options.content) : "";
  options.term = options.term ? sanitizeUtmValue(options.term) : "";
  options.path = normalizePath(options.path);

  return options;
}

export function buildUtmUrl(baseUrl, utmParams, webPath = "/") {
  const url = new URL(baseUrl);
  if (baseUrl === BASE_TARGETS.web && webPath !== "/") {
    url.pathname = webPath;
  }

  const orderedKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  for (const key of orderedKeys) {
    const val = utmParams[key];
    if (val) {
      url.searchParams.set(key, val);
    }
  }

  return url.toString();
}

export function generateEntries(options) {
  const targets = options.target === "all" ? ["web", "polar"] : [options.target];
  const entries = [];

  for (const channel of options.channels) {
    const preset = CHANNEL_PRESETS[channel];
    for (const target of targets) {
      const utm = {
        utm_source: preset.utm_source,
        utm_medium: preset.utm_medium,
        utm_campaign: options.campaign,
        utm_content: options.content || preset.utm_content,
        ...(options.term ? { utm_term: options.term } : {}),
      };

      const url = buildUtmUrl(BASE_TARGETS[target], utm, options.path);
      entries.push({
        channel,
        channelLabel: preset.label,
        target,
        url,
        utm,
      });
    }
  }

  return entries;
}

function formatMarkdown(entries, options, generatedAt) {
  const lines = [
    "# Heartbeat — Liens UTM générés",
    "",
    `- **Campagne :** \`${options.campaign}\``,
    `- **Canaux :** ${options.channels.map((c) => `\`${c}\``).join(", ")}`,
    `- **Cibles :** \`${options.target}\`${options.target !== "polar" ? ` (route web : \`${options.path}\`)` : ""}`,
    `- **Généré le :** ${generatedAt}`,
    ...(options.dryRun ? ["- **Mode :** `dry-run` (aucun fichier écrit sur disque)"] : []),
    "",
    "| Canal | Cible | `utm_source` | `utm_medium` | `utm_content` | URL complète |",
    "|---|---|---|---|---|---|",
  ];

  for (const entry of entries) {
    lines.push(
      `| \`${entry.channel}\` | ${entry.target === "web" ? "Web App" : "Polar Checkout"} | \`${entry.utm.utm_source}\` | \`${entry.utm.utm_medium}\` | \`${entry.utm.utm_content}\` | ${entry.url} |`
    );
  }

  lines.push("");
  return lines.join("\n");
}

function formatJson(entries, options, generatedAt) {
  const payload = {
    generatedAt,
    dryRun: options.dryRun,
    campaign: options.campaign,
    target: options.target,
    webPath: options.path,
    channels: options.channels,
    count: entries.length,
    links: entries,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function writeFileSafely(targetPath, content, dryRun, label) {
  const resolved = path.resolve(targetPath);
  if (dryRun) {
    console.error(`[dry-run] ${label} non écrit : ${resolved}`);
    return;
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, "utf8");
  console.error(`[ok] ${label} écrit : ${resolved}`);
}

function appendLogEntry(logFile, entries, options, generatedAt) {
  const record = {
    timestamp: generatedAt,
    campaign: options.campaign,
    channels: options.channels,
    target: options.target,
    webPath: options.path,
    count: entries.length,
    links: entries.map((e) => ({
      channel: e.channel,
      target: e.target,
      url: e.url,
    })),
  };

  if (options.dryRun) {
    console.error(`[dry-run] Journal local non écrit : ${logFile}`);
    return;
  }

  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, `${JSON.stringify(record)}\n`, "utf8");
  console.error(`[ok] Journal mis à jour : ${logFile}`);
}

function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Erreur : ${err.message}`);
    process.exit(1);
  }

  if (options.help) {
    printHelp();
    process.exit(0);
  }

  const generatedAt = new Date().toISOString();
  const entries = generateEntries(options);
  const rendered =
    options.format === "json"
      ? formatJson(entries, options, generatedAt)
      : formatMarkdown(entries, options, generatedAt);

  if (options.output) {
    writeFileSafely(options.output, rendered, options.dryRun, "Export");
    if (options.dryRun) {
      process.stdout.write(rendered);
    }
  } else {
    process.stdout.write(rendered);
  }

  if (options.logEnabled) {
    appendLogEntry(options.logFile, entries, options, generatedAt);
  }
}

main();
