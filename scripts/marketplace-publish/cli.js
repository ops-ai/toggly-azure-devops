#!/usr/bin/env node
'use strict';

/**
 * CLI entry for Azure Pipelines publish stages.
 *
 * Usage:
 *   node scripts/marketplace-publish/cli.js --vsix path/to.vsix [--share-with org]
 *
 * Auth: AzureDevOpsMarketplacePAT env var (or --token).
 * Never run this against the real Marketplace from automated tests.
 */

const { readExtensionMetadata } = require('./vsix-meta');
const { lookupPublishedVersions } = require('./marketplace');
const { tfxPublish, tfxShare } = require('./tfx');
const { publishOrSkip } = require('./publish');

function parseArgs(argv) {
  const args = {
    vsix: null,
    shareWith: null,
    token: process.env.AzureDevOpsMarketplacePAT || process.env.TFX_TOKEN || null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--vsix') {
      args.vsix = argv[++i];
    } else if (a === '--share-with') {
      args.shareWith = argv[++i];
    } else if (a === '--token') {
      args.token = argv[++i];
    } else if (a === '--help' || a === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'Usage: node scripts/marketplace-publish/cli.js --vsix <file> [--share-with <org>] [--token <pat>]'
    );
    process.exit(0);
  }

  if (!args.vsix) {
    throw new Error('--vsix is required');
  }
  if (!args.token) {
    throw new Error(
      'Marketplace PAT missing (set AzureDevOpsMarketplacePAT or pass --token)'
    );
  }

  const result = await publishOrSkip({
    vsixPath: args.vsix,
    token: args.token,
    shareWith: args.shareWith,
    readMetadata: readExtensionMetadata,
    marketplaceLookup: lookupPublishedVersions,
    tfxPublish,
    tfxShare,
    log: (msg) => console.log(msg),
  });

  console.log(`Marketplace publish result: ${result.status} (${result.reason})`);
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
