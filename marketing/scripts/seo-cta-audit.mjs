#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DEFAULT_ROOT = '/home/tom/Documents/projets/heartbeat';
const PROD_HOST = 'heartbeat-web-production.up.railway.app';
const POLAR_HOST = 'buy.polar.sh';

function printHelp() {
  console.log(`Usage: seo-cta-audit.mjs [options]

Audit statique SEO, CTA Pro, coherence tarifaire et liens Markdown pour Heartbeat.

Options:
  --root <path>   Chemin racine du projet (defaut: ${DEFAULT_ROOT})
  --json          Affiche le rapport au format JSON
  --dry-run       Affiche le plan d'audit sans scanner les fichiers
  --help, -h      Affiche cette aide
`);
}

function parseArgs(argv) {
  const opts = {
    root: DEFAULT_ROOT,
    json: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--root') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Option --root requiert un chemin.');
      }
      opts.root = path.resolve(next);
      i += 1;
    } else if (arg.startsWith('--root=')) {
      const val = arg.slice('--root='.length);
      if (!val) {
        throw new Error('Option --root= requiert un chemin.');
      }
      opts.root = path.resolve(val);
    } else {
      throw new Error(`Option inconnue: ${arg}`);
    }
  }

  return opts;
}

function walkFiles(dirPath, extensions) {
  const results = [];
  if (!fs.existsSync(dirPath)) {
    return results;
  }

  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.well-known') {
        continue;
      }
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') {
        continue;
      }
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        if (!extensions || extensions.some((ext) => entry.name.endsWith(ext))) {
          results.push(fullPath);
        }
      }
    }
  }

  results.sort();
  return results;
}

function rel(root, target) {
  return path.relative(root, target) || '.';
}

function findLineNumber(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

function stripCodeFences(markdown) {
  return markdown.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, ' '));
}

function collectLayoutContents(filePath, content, visited = new Set()) {
  const layouts = [];
  const importRegex = /import\s+\w*Layout\w*\s+from\s+['"]([^'"]+)['"]/gi;
  let match;
  while ((match = importRegex.exec(content)) !== null) {
    const spec = match[1];
    if (!spec.startsWith('.')) {
      continue;
    }
    const candidate = path.resolve(path.dirname(filePath), spec);
    if (visited.has(candidate) || !fs.existsSync(candidate)) {
      continue;
    }
    visited.add(candidate);
    const layoutContent = fs.readFileSync(candidate, 'utf8');
    layouts.push(layoutContent);
    layouts.push(...collectLayoutContents(candidate, layoutContent, visited));
  }
  return layouts;
}

function auditAstroFile(filePath, root) {
  const content = fs.readFileSync(filePath, 'utf8');
  const fileRel = rel(root, filePath);
  const issues = [];

  const usesLayout = /import\s+\w*Layout\w*\s+from\s+['"]|<Layout\b|<BaseLayout\b|<DashboardLayout\b/i.test(content);
  const layoutContents = usesLayout ? collectLayoutContents(filePath, content) : [];
  const combinedForOg = [content, ...layoutContents].join('\n');

  const hasTitleTag = /<title[\s>]/i.test(content) || /\btitle\s*[:=]\s*['"`{]/i.test(content);
  const hasMetaDesc =
    /<meta\b[^>]*name\s*=\s*['"]description['"][^>]*>/i.test(content) ||
    /\bdescription\s*[:=]\s*['"`{]/i.test(content);
  const ogMatches = combinedForOg.match(/<meta\b[^>]*property\s*=\s*['"]og:[^'"]+['"][^>]*>/gi) ?? [];
  const hasOgProp = /\bog(?:Title|Description|Image|Type|Url)\b/i.test(content);

  if (!hasTitleTag) {
    issues.push({
      severity: usesLayout ? 'warn' : 'error',
      code: 'SEO_MISSING_TITLE',
      file: fileRel,
      message: usesLayout
        ? 'Balise <title> ou prop title non detectee dans la page Astro.'
        : 'Balise <title> manquante.',
    });
  }

  if (!hasMetaDesc) {
    issues.push({
      severity: usesLayout ? 'warn' : 'error',
      code: 'SEO_MISSING_DESCRIPTION',
      file: fileRel,
      message: usesLayout
        ? 'Meta description ou prop description non detectee dans la page Astro.'
        : 'Balise <meta name="description"> manquante.',
    });
  }

  if (ogMatches.length === 0 && !hasOgProp) {
    issues.push({
      severity: usesLayout ? 'warn' : 'error',
      code: 'SEO_MISSING_OPENGRAPH',
      file: fileRel,
      message: usesLayout
        ? 'Aucune balise OpenGraph (property="og:*") detectee dans la page ou son Layout.'
        : 'Aucune balise OpenGraph (property="og:*") detectee.',
    });
  }

  return {
    file: fileRel,
    hasTitle: hasTitleTag,
    hasDescription: hasMetaDesc,
    openGraphCount: ogMatches.length,
    usesLayout,
    issues,
  };
}

function checkCtaAndPricing(filePath, root, content) {
  const fileRel = rel(root, filePath);
  const issues = [];

  const hasPolarCta = content.includes(POLAR_HOST);
  const hasProdCta = content.includes(PROD_HOST);

  const stripeRegex = /\bstripe\b/gi;
  let match;
  while ((match = stripeRegex.exec(content)) !== null) {
    issues.push({
      severity: 'warn',
      code: 'PRICING_DATED_STRIPE',
      file: fileRel,
      line: findLineNumber(content, match.index),
      message: 'Mention datee "Stripe" detectee (verifier migration vers Polar 9 EUR/mois).',
    });
  }

  const sanitizedForPrice = stripCodeFences(content);
  const priceRegex = /(?:€|\bEUR\b|\$)\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:€|EUR\b)\s*(?:\/\s*(?:mois|mo|month)|par\s+mois)?/gi;
  while ((match = priceRegex.exec(sanitizedForPrice)) !== null) {
    const rawNum = (match[1] || match[2] || '').replace(',', '.');
    const numeric = Number.parseFloat(rawNum);
    const snippet = match[0].trim();
    const trailing = sanitizedForPrice.slice(match.index + match[0].length, match.index + match[0].length + 12);
    if (/^\s*MRR\b/i.test(trailing)) {
      continue;
    }
    if (!Number.isNaN(numeric) && numeric > 0 && numeric !== 9) {
      issues.push({
        severity: 'warn',
        code: 'PRICING_MISMATCH',
        file: fileRel,
        line: findLineNumber(sanitizedForPrice, match.index),
        message: `Montant "${snippet}" different du tarif Pro attendu (9 EUR/mois).`,
      });
    }
  }

  const hasPolarMention = /\bpolar\b/i.test(content);
  const hasNineEur = /(?:9\s*(?:€|EUR)|(?:€|EUR)\s*9)/i.test(content);

  return {
    file: fileRel,
    hasPolarCta,
    hasProdCta,
    hasPolarMention,
    hasNineEur,
    issues,
  };
}

function auditMarkdownLinks(filePath, root, content) {
  const fileRel = rel(root, filePath);
  const issues = [];
  const sanitized = stripCodeFences(content);

  const linkRegex = /(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = linkRegex.exec(sanitized)) !== null) {
    const rawTarget = match[3].trim();
    if (
      !rawTarget ||
      rawTarget.startsWith('#') ||
      /^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(rawTarget)
    ) {
      continue;
    }

    const cleanTarget = rawTarget.split('#')[0].split('?')[0];
    if (!cleanTarget) {
      continue;
    }

    const resolved = cleanTarget.startsWith('/')
      ? path.join(root, cleanTarget.slice(1))
      : path.resolve(path.dirname(filePath), cleanTarget);

    if (!fs.existsSync(resolved)) {
      issues.push({
        severity: 'error',
        code: 'BROKEN_RELATIVE_LINK',
        file: fileRel,
        line: findLineNumber(sanitized, match.index),
        target: rawTarget,
        message: `Lien relatif Markdown casse: "${rawTarget}" (introuvable: ${rel(root, resolved)}).`,
      });
    }
  }

  return issues;
}

function buildTargetPlan(root) {
  return {
    root,
    targets: {
      readme: path.join(root, 'README.md'),
      astroPagesDir: path.join(root, 'src', 'pages'),
      promoDir: path.join(root, 'promo'),
      marketingDir: path.join(root, 'marketing'),
    },
    checks: [
      'SEO .astro (<title>, <meta name="description">, OpenGraph og:*)',
      `CTA Pro (${POLAR_HOST} ou ${PROD_HOST})`,
      'Coherence tarifaire (mentions datees Stripe vs Polar 9 EUR/mois)',
      'Liens relatifs Markdown casses dans promo/ et marketing/',
    ],
  };
}

function runAudit(root) {
  const plan = buildTargetPlan(root);
  const issues = [];
  const astroPages = [];
  const ctaSummary = [];

  if (!fs.existsSync(root)) {
    issues.push({
      severity: 'error',
      code: 'ROOT_NOT_FOUND',
      file: '.',
      message: `Repertoire racine introuvable: ${root}`,
    });
    return { plan, astroPages, ctaSummary, issues };
  }

  const textFilesForCta = [];

  if (fs.existsSync(plan.targets.readme)) {
    textFilesForCta.push(plan.targets.readme);
  } else {
    issues.push({
      severity: 'warn',
      code: 'TARGET_MISSING',
      file: 'README.md',
      message: 'README.md absent a la racine.',
    });
  }

  const astroFiles = walkFiles(plan.targets.astroPagesDir, ['.astro']);
  for (const file of astroFiles) {
    const seoResult = auditAstroFile(file, root);
    astroPages.push(seoResult);
    issues.push(...seoResult.issues);
    textFilesForCta.push(file);
  }

  const promoFiles = walkFiles(plan.targets.promoDir);
  const marketingFiles = walkFiles(plan.targets.marketingDir);
  const mdLinkDirs = [
    ...promoFiles.filter((f) => f.endsWith('.md') || f.endsWith('.mdx')),
    ...marketingFiles.filter((f) => f.endsWith('.md') || f.endsWith('.mdx')),
  ];

  for (const file of [...promoFiles, ...marketingFiles]) {
    if (/\.(?:md|mdx|html|astro|txt)$/i.test(file)) {
      textFilesForCta.push(file);
    }
  }

  for (const file of mdLinkDirs) {
    const content = fs.readFileSync(file, 'utf8');
    issues.push(...auditMarkdownLinks(file, root, content));
  }

  for (const file of textFilesForCta) {
    const content = fs.readFileSync(file, 'utf8');
    const ctaRes = checkCtaAndPricing(file, root, content);
    ctaSummary.push(ctaRes);
    issues.push(...ctaRes.issues);
  }

  const anyPolarCta = ctaSummary.some((item) => item.hasPolarCta);
  const anyProdCta = ctaSummary.some((item) => item.hasProdCta);
  if (!anyPolarCta && !anyProdCta) {
    issues.push({
      severity: 'error',
      code: 'CTA_PRO_MISSING',
      file: '.',
      message: `Aucun CTA Pro detecte (${POLAR_HOST} ou ${PROD_HOST}) dans les cibles scannees.`,
    });
  }

  return {
    root,
    scanned: {
      astroPages: astroFiles.length,
      markdownFilesCheckedForLinks: mdLinkDirs.length,
      totalFilesCheckedForCtaAndPricing: textFilesForCta.length,
    },
    ctaCoverage: {
      hasPolarBuyLink: anyPolarCta,
      hasProdUrl: anyProdCta,
      polarCtaFiles: ctaSummary.filter((c) => c.hasPolarCta).map((c) => c.file),
      prodUrlFiles: ctaSummary.filter((c) => c.hasProdCta).map((c) => c.file),
    },
    astroPages,
    issues,
  };
}

function formatTextReport(report) {
  const lines = [];
  lines.push(`Audit SEO/CTA Heartbeat (${report.root})`);
  lines.push(
    `Fichiers scannes: ${report.scanned.astroPages} pages .astro, ${report.scanned.markdownFilesCheckedForLinks} Markdown (liens), ${report.scanned.totalFilesCheckedForCtaAndPricing} fichiers (CTA/tarifs).`
  );
  lines.push(
    `CTA Pro: buy.polar.sh=${report.ctaCoverage.hasPolarBuyLink ? 'oui' : 'non'} (${report.ctaCoverage.polarCtaFiles.length}), prod-url=${report.ctaCoverage.hasProdUrl ? 'oui' : 'non'} (${report.ctaCoverage.prodUrlFiles.length}).`
  );

  const errors = report.issues.filter((i) => i.severity === 'error');
  const warnings = report.issues.filter((i) => i.severity === 'warn');
  lines.push(`Resultat: ${errors.length} erreur(s), ${warnings.length} avertissement(s).`);

  for (const issue of report.issues) {
    const loc = issue.line ? `${issue.file}:${issue.line}` : issue.file;
    lines.push(`[${issue.severity.toUpperCase()}] ${issue.code} (${loc}) - ${issue.message}`);
  }

  return lines.join('\n');
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Erreur: ${err.message}`);
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.dryRun) {
    const plan = buildTargetPlan(opts.root);
    const payload = {
      mode: 'dry-run',
      root: plan.root,
      targets: plan.targets,
      checks: plan.checks,
    };
    if (opts.json) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(`[dry-run] Racine: ${plan.root}`);
      console.log(`[dry-run] Cibles: README.md, src/pages/, promo/, marketing/`);
      console.log(`[dry-run] Verifications: ${plan.checks.join(' ; ')}`);
    }
    return;
  }

  const report = runAudit(opts.root);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report));
  }

  const hasErrors = report.issues.some((i) => i.severity === 'error');
  if (hasErrors) {
    process.exitCode = 1;
  }
}

main();
