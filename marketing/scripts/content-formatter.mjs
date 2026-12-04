#!/usr/bin/env node
import { parseArgs } from 'node:util';

const BASE_URL = 'https://heartbeat-web-production.up.railway.app';
const PRO_CHECKOUT_URL = 'https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA';
const CHANNELS = ['x', 'linkedin', 'showhn', 'readme', 'cli'];

const LIMITS = {
  x_tweet: 280,
  linkedin: 3000,
  showhn_title: 80,
  showhn_body: 2000,
  readme: 4000,
  cli: 1000,
};

function buildUrl(base, utmSource, channel) {
  const url = new URL(base);
  if (utmSource) {
    url.searchParams.set('utm_source', utmSource);
    url.searchParams.set('utm_medium', channel);
    url.searchParams.set('utm_campaign', 'heartbeat_launch');
  }
  return url.toString();
}

function generateSnippets(utmSource) {
  const xUrl = buildUrl(BASE_URL, utmSource || 'x', 'social');
  const liUrl = buildUrl(BASE_URL, utmSource || 'linkedin', 'social');
  const hnUrl = buildUrl(BASE_URL, utmSource || 'hackernews', 'showhn');
  const readmeUrl = buildUrl(BASE_URL, utmSource || 'github', 'readme');
  const cliUrl = buildUrl(BASE_URL, utmSource || 'cli', 'terminal');

  return {
    x: {
      channel: 'x',
      type: 'thread',
      limitPerTweet: LIMITS.x_tweet,
      items: [
        {
          label: 'Tweet 1 (Hook + Landing)',
          text: `Silent cron jobs break production before anyone notices. Heartbeat monitors your crons, workers & webhooks in 30s with instant alerts.\n\nTry it free: ${xUrl}`,
          limit: LIMITS.x_tweet,
        },
        {
          label: 'Tweet 2 (Pro Plan 9 EUR/mois)',
          text: `Need unlimited monitors, faster intervals & team alerts? Heartbeat Pro is just 9 EUR/mois—no enterprise bloat, setup in one curl.\n\nGo Pro: ${PRO_CHECKOUT_URL}`,
          limit: LIMITS.x_tweet,
        },
      ],
    },
    linkedin: {
      channel: 'linkedin',
      type: 'post',
      limit: LIMITS.linkedin,
      items: [
        {
          label: 'LinkedIn Launch Post',
          text: [
            'Most outages do not start with a 500 error—they start with a silent cron job or background worker that stopped running hours ago.',
            '',
            'That is why we built Heartbeat: dead-simple cron, worker, and scheduled task monitoring without heavy APM complexity.',
            '',
            '- One ping URL per job (works with curl, Node, Python, Docker, GitHub Actions)',
            '- Instant alerts when a heartbeat is missed or delayed',
            '- Clear incident status and outbox reliability',
            '',
            `Start monitoring for free: ${liUrl}`,
            `Upgrade anytime to Heartbeat Pro (9 EUR/mois): ${PRO_CHECKOUT_URL}`,
          ].join('\n'),
          limit: LIMITS.linkedin,
        },
      ],
    },
    showhn: {
      channel: 'showhn',
      type: 'submission',
      items: [
        {
          label: 'Show HN Title',
          text: 'Show HN: Heartbeat – Lightweight cron & worker monitoring with instant alerts',
          limit: LIMITS.showhn_title,
        },
        {
          label: 'Show HN Body',
          text: [
            'Hey HN,',
            '',
            'We built Heartbeat to catch silent failures in cron jobs, queue workers, and scheduled scripts without deploying a full observability stack.',
            '',
            'How it works:',
            '1. Create a monitor and grab your unique ping endpoint.',
            '2. Append a single curl/fetch call at the end of your job.',
            '3. Get alerted immediately if a check-in is late or missing.',
            '',
            `Live app (free tier available): ${hnUrl}`,
            `Pro plan (9 EUR/mois for expanded limits & priority notifications): ${PRO_CHECKOUT_URL}`,
            '',
            'Would love your feedback on the UX, alert timing defaults, and edge cases around overlapping cron runs.',
          ].join('\n'),
          limit: LIMITS.showhn_body,
        },
      ],
    },
    readme: {
      channel: 'readme',
      type: 'markdown',
      items: [
        {
          label: 'README.md Monitoring Section',
          text: [
            '## Cron & Worker Monitoring with Heartbeat',
            '',
            'Ensure your scheduled jobs and background workers never fail silently.',
            '',
            '```bash',
            '# Ping Heartbeat after a successful job run',
            'curl -fsS -m 10 --retry 3 https://heartbeat-web-production.up.railway.app/api/ping/<MONITOR_TOKEN>',
            '```',
            '',
            `- **Dashboard & Free Tier**: [Heartbeat](${readmeUrl})`,
            `- **Pro Plan (9 EUR/mois)**: [Upgrade to Pro](${PRO_CHECKOUT_URL})`,
          ].join('\n'),
          limit: LIMITS.readme,
        },
      ],
    },
    cli: {
      channel: 'cli',
      type: 'terminal',
      items: [
        {
          label: 'CLI Quickstart Snippet',
          text: [
            '# 1. Create your monitor:',
            `#    ${cliUrl}`,
            '# 2. Add to crontab (runs every 5 min and pings Heartbeat on success):',
            '*/5 * * * * /usr/local/bin/backup.sh && curl -fsS -m 5 https://heartbeat-web-production.up.railway.app/api/ping/$HEARTBEAT_TOKEN >/dev/null',
            `# Pro (9 EUR/mois): ${PRO_CHECKOUT_URL}`,
          ].join('\n'),
          limit: LIMITS.cli,
        },
      ],
    },
  };
}

function validateChannelData(channelData) {
  const results = [];
  let allValid = true;

  for (const item of channelData.items) {
    const length = [...item.text].length;
    const valid = length > 0 && length <= item.limit;
    if (!valid) {
      allValid = false;
    }
    results.push({
      label: item.label,
      length,
      limit: item.limit,
      remaining: item.limit - length,
      valid,
      text: item.text,
    });
  }

  return {
    channel: channelData.channel,
    valid: allValid,
    items: results,
  };
}

function printHelp() {
  console.log(`Heartbeat Content Formatter (Node.js >= 22 ESM)

Usage:
  content-formatter.mjs [options]

Options:
  --channel <name>   Target channel: x | linkedin | showhn | readme | cli | all (default: all)
  --utm <source>     UTM source appended to ${BASE_URL}
  --json             Output structured JSON with character counts & validation
  --dry-run          Validate all limits without emitting full copy (unless --json)
  -h, --help         Show this help message

Targets:
  App: ${BASE_URL}
  Pro: ${PRO_CHECKOUT_URL} (9 EUR/mois)
`);
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        channel: { type: 'string', default: 'all' },
        utm: { type: 'string', default: '' },
        json: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
    }));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  const channelArg = values.channel.toLowerCase();
  if (channelArg !== 'all' && !CHANNELS.includes(channelArg)) {
    console.error(`Invalid --channel "${values.channel}". Expected one of: ${CHANNELS.join(', ')}, all`);
    process.exit(1);
  }

  const allSnippets = generateSnippets(values.utm.trim());
  const selectedKeys = channelArg === 'all' ? CHANNELS : [channelArg];
  const report = selectedKeys.map((key) => validateChannelData(allSnippets[key]));
  const hasErrors = report.some((r) => !r.valid);

  if (values.json) {
    const payload = {
      dryRun: values['dry-run'],
      utmSource: values.utm.trim() || null,
      targets: {
        app: BASE_URL,
        proCheckout: PRO_CHECKOUT_URL,
        proPrice: '9 EUR/mois',
      },
      valid: !hasErrors,
      channels: report,
    };
    console.log(JSON.stringify(payload, null, 2));
    process.exit(hasErrors ? 1 : 0);
  }

  if (values['dry-run']) {
    console.log(`[dry-run] Validating channels: ${selectedKeys.join(', ')}`);
    for (const ch of report) {
      for (const item of ch.items) {
        const status = item.valid ? 'OK' : 'FAIL';
        console.log(`  [${status}] ${ch.channel} :: ${item.label} (${item.length}/${item.limit} chars)`);
      }
    }
    if (hasErrors) {
      console.error('[dry-run] Validation failed: one or more snippets exceed character limits.');
      process.exit(1);
    }
    console.log('[dry-run] All snippets passed character limit checks.');
    process.exit(0);
  }

  for (const ch of report) {
    console.log(`=== CHANNEL: ${ch.channel.toUpperCase()} (${ch.valid ? 'VALID' : 'OVER LIMIT'}) ===`);
    for (const item of ch.items) {
      console.log(`--- ${item.label} [${item.length}/${item.limit} chars] ---`);
      console.log(item.text);
      console.log('');
    }
  }

  if (hasErrors) {
    process.exit(1);
  }
}

main();
