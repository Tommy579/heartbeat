#!/usr/bin/env node
/**
 * Script d'auto-configuration Stripe & Railway en 1 clic pour Heartbeat.
 *
 * Usage :
 *   node scripts/setup-stripe.mjs <STRIPE_SECRET_KEY> [RAILWAY_TOKEN]
 *
 * Variables d'environnement optionnelles :
 *   STRIPE_SECRET_KEY, RAILWAY_API_TOKEN (ou RAILWAY_TOKEN),
 *   RAILWAY_PROJECT_ID, RAILWAY_ENVIRONMENT_ID, PUBLIC_SITE_URL
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const ENV_EXAMPLE_PATH = path.join(ROOT_DIR, '.env.example');

const RAILWAY_GRAPHQL_URL = 'https://backboard.railway.com/graphql/v2';
const DEFAULT_PROJECT_ID = '6ae178fc-7148-4180-be97-7263cf7327b6';
const DEFAULT_ENV_ID = '577aadc9-ecf0-4682-864c-3bd603d3e27b';
const DEFAULT_WORKER_ID = 'f732234b-c81f-4ec1-b173-766e0a8fa407';
const DEFAULT_SITE_URL = 'https://heartbeat-web-production.up.railway.app';

const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.paid',
];

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const vars = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const eqIdx = line.indexOf('=');
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    if (val !== '') {
      vars[key] = val;
    }
  }
  return vars;
}

function updateEnvFile(filePath, updates) {
  let content = '';
  if (fs.existsSync(filePath)) {
    content = fs.readFileSync(filePath, 'utf8');
  } else if (fs.existsSync(ENV_EXAMPLE_PATH)) {
    content = fs.readFileSync(ENV_EXAMPLE_PATH, 'utf8');
  }

  const lines = content ? content.split(/\r?\n/) : [];
  const remaining = { ...updates };

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) return line;
    const eqIdx = line.indexOf('=');
    const key = line.slice(0, eqIdx).trim();
    if (Object.prototype.hasOwnProperty.call(remaining, key)) {
      const value = remaining[key];
      delete remaining[key];
      return `${key}=${value}`;
    }
    return line;
  });

  const missingEntries = Object.entries(remaining);
  if (missingEntries.length > 0) {
    if (updatedLines.length > 0 && updatedLines[updatedLines.length - 1] !== '') {
      updatedLines.push('');
    }
    for (const [key, value] of missingEntries) {
      updatedLines.push(`${key}=${value}`);
    }
  }

  fs.writeFileSync(filePath, updatedLines.join('\n').replace(/\n*$/, '\n'), 'utf8');
}

function resolveRailwayToken(cliToken) {
  if (cliToken) return cliToken;
  if (process.env.RAILWAY_API_TOKEN) return process.env.RAILWAY_API_TOKEN;
  if (process.env.RAILWAY_TOKEN) return process.env.RAILWAY_TOKEN;

  const envVars = parseEnvFile(ENV_PATH);
  if (envVars.RAILWAY_API_TOKEN) return envVars.RAILWAY_API_TOKEN;
  if (envVars.RAILWAY_TOKEN) return envVars.RAILWAY_TOKEN;

  const deployScriptPath = '/tmp/railway_deploy.py';
  if (fs.existsSync(deployScriptPath)) {
    const py = fs.readFileSync(deployScriptPath, 'utf8');
    const match = py.match(/^\s*TOKEN\s*=\s*["']([^"']+)["']/m);
    if (match?.[1]) return match[1];
  }
  return null;
}

async function stripeRequest(stripeKey, endpoint, params) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        body.append(`${key}[]`, String(item));
      }
    } else if (value !== undefined && value !== null) {
      body.append(key, String(value));
    }
  }

  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    throw new Error(`Stripe API ${endpoint} (${res.status}): ${msg}`);
  }
  return data;
}

async function railwayGql(token, query, variables = undefined) {
  const payload = variables === undefined ? { query } : { query, variables };
  const res = await fetch(RAILWAY_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'heartbeat-setup-stripe/1.0',
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  if (!res.ok || data.errors) {
    throw new Error(`Railway GraphQL error: ${JSON.stringify(data.errors || data, null, 2)}`);
  }
  return data.data;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node scripts/setup-stripe.mjs <STRIPE_SECRET_KEY> [RAILWAY_TOKEN]');
    process.exit(0);
  }

  const stripeKey = args[0] || process.env.STRIPE_SECRET_KEY;
  if (!stripeKey || !/^sk_(test|live|rk)_/.test(stripeKey)) {
    console.error(
      'Erreur : clé secrète Stripe invalide ou manquante.\n' +
        'Usage : node scripts/setup-stripe.mjs <STRIPE_SECRET_KEY> [RAILWAY_TOKEN]',
    );
    process.exit(1);
  }

  const existingEnv = parseEnvFile(ENV_PATH);
  const siteUrl = (
    process.env.PUBLIC_SITE_URL ||
    existingEnv.PUBLIC_SITE_URL ||
    DEFAULT_SITE_URL
  ).replace(/\/+$/, '');
  const webhookUrl = `${siteUrl}/api/billing/webhook`;

  console.log('1/5 Création du produit Stripe "Heartbeat Pro"...');
  const product = await stripeRequest(stripeKey, '/products', {
    name: 'Heartbeat Pro',
    description: 'Plan Pro Heartbeat : jusqu’à 50 moniteurs et intervalles de 30 secondes.',
  });
  console.log(`    -> Produit créé : ${product.id}`);

  console.log('2/5 Création du tarif mensuel 9 EUR...');
  const price = await stripeRequest(stripeKey, '/prices', {
    product: product.id,
    unit_amount: 900,
    currency: 'eur',
    'recurring[interval]': 'month',
  });
  console.log(`    -> Price ID : ${price.id}`);

  console.log('3/5 Création du Stripe Payment Link...');
  const paymentLink = await stripeRequest(stripeKey, '/payment_links', {
    'line_items[0][price]': price.id,
    'line_items[0][quantity]': 1,
    allow_promotion_codes: 'true',
    'after_completion[type]': 'redirect',
    'after_completion[redirect][url]': `${siteUrl}/dashboard/billing?success=1`,
  });
  console.log(`    -> Payment Link : ${paymentLink.url}`);

  console.log(`4/5 Création du Webhook Stripe (${webhookUrl})...`);
  const webhook = await stripeRequest(stripeKey, '/webhook_endpoints', {
    url: webhookUrl,
    enabled_events: WEBHOOK_EVENTS,
    description: 'Heartbeat production billing webhook',
  });
  if (!webhook.secret) {
    throw new Error('Stripe n’a pas retourné de signing secret pour le webhook.');
  }
  console.log(`    -> Webhook créé : ${webhook.id}`);

  const stripeEnvUpdates = {
    STRIPE_SECRET_KEY: stripeKey,
    STRIPE_PRICE_ID: price.id,
    STRIPE_PAYMENT_LINK: paymentLink.url,
    STRIPE_WEBHOOK_SECRET: webhook.secret,
  };

  updateEnvFile(ENV_PATH, stripeEnvUpdates);
  console.log(`    -> Fichier ${path.relative(ROOT_DIR, ENV_PATH)} mis à jour.`);

  const railwayToken = resolveRailwayToken(args[1]);
  if (!railwayToken) {
    console.warn(
      'Attention : aucun jeton Railway trouvé (arg #2, RAILWAY_API_TOKEN ou /tmp/railway_deploy.py). ' +
        'Synchronisation Railway ignorée.',
    );
    return;
  }

  console.log('5/5 Synchronisation des variables sur Railway (heartbeat-web & heartbeat-worker)...');
  const projectId = process.env.RAILWAY_PROJECT_ID || DEFAULT_PROJECT_ID;
  const envId = process.env.RAILWAY_ENVIRONMENT_ID || DEFAULT_ENV_ID;

  const projData = await railwayGql(
    railwayToken,
    `query($id: String!) {
      project(id: $id) {
        services { edges { node { id name } } }
      }
    }`,
    { id: projectId },
  );

  const services = Object.fromEntries(
    (projData?.project?.services?.edges || []).map((e) => [e.node.name, e.node.id]),
  );
  const webId = services['heartbeat-web'];
  const workerId = services['heartbeat-worker'] || DEFAULT_WORKER_ID;

  if (!webId) {
    throw new Error(`Service "heartbeat-web" introuvable sur Railway (services: ${Object.keys(services).join(', ')})`);
  }

  const fullEnv = parseEnvFile(ENV_PATH);
  const webVars = {
    ...fullEnv,
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    PORT: '4321',
    PUBLIC_SITE_URL: siteUrl,
  };
  const workerVars = {
    ...fullEnv,
    NODE_ENV: 'production',
    PUBLIC_SITE_URL: siteUrl,
  };

  const upsertMutation = `mutation($input: VariableCollectionUpsertInput!) {
    variableCollectionUpsert(input: $input)
  }`;

  await railwayGql(railwayToken, upsertMutation, {
    input: {
      projectId,
      environmentId: envId,
      serviceId: webId,
      variables: webVars,
      skipDeploys: true,
    },
  });
  console.log(`    -> Variables poussées sur heartbeat-web (${webId})`);

  await railwayGql(railwayToken, upsertMutation, {
    input: {
      projectId,
      environmentId: envId,
      serviceId: workerId,
      variables: workerVars,
      skipDeploys: true,
    },
  });
  console.log(`    -> Variables poussées sur heartbeat-worker (${workerId})`);

  const deployMutation = `mutation($serviceId: String!, $environmentId: String!) {
    serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId)
  }`;

  const [webDeploy, workerDeploy] = await Promise.all([
    railwayGql(railwayToken, deployMutation, { serviceId: webId, environmentId: envId }),
    railwayGql(railwayToken, deployMutation, { serviceId: workerId, environmentId: envId }),
  ]);

  console.log('Déploiements Railway déclenchés :', {
    webDeployId: webDeploy.serviceInstanceDeployV2,
    workerDeployId: workerDeploy.serviceInstanceDeployV2,
  });
  console.log('Configuration Stripe + Railway terminée avec succès.');
}

main().catch((err) => {
  console.error('Échec setup-stripe :', err?.message || err);
  process.exit(1);
});
