import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { readConfig } from '../dist/search.js';
import { KEY_VARIABLE, PLATFORM_NAME, PLUGIN_NAME } from '../dist/settings.js';

const config = {
  documentationHostname: 'shelly-api-docs.shelly.cloud',
  releaseNotesPath: '/gen2/changelog/',
  deviceFamily: 'Shelly Gen2',
  releaseIdentifier: '1.2',
};

test('normalizes vendor name casing, path suffix and family spaces', () => {
  assert.deepEqual(readConfig({
    ...config,
    documentationHostname: config.documentationHostname.toUpperCase(),
    deviceFamily: '  Shelly   Gen2 ',
  }), { ...config, releaseNotesPath: '/gen2/changelog' });
});

test('rejects partial configuration, local URLs and non-canonical page paths', () => {
  assert.equal(readConfig({}), undefined);
  const invalid = [
    { documentationHostname: '192.168.0.5' },
    { documentationHostname: 'router.local' },
    { documentationHostname: 'router' },
    { documentationHostname: 'https://shelly-api-docs.shelly.cloud' },
    { documentationHostname: 'shelly-api-docs.shelly.cloud:443' },
    { releaseNotesPath: '//other.vendor.com/changelog' },
    { releaseNotesPath: '/gen2/../changelog' },
    { releaseNotesPath: '/gen2/%2e%2e/changelog' },
    { releaseNotesPath: '/gen2/changelog?id=1' },
    { releaseNotesPath: '/gen2/changelog#1.7.0' },
    { deviceFamily: '""' },
    { releaseIdentifier: '1.2 or 1.3' },
  ];
  for (const fields of invalid) {
    assert.equal(readConfig({ ...config, ...fields }), undefined);
  }
});

test('the UI schema and npm metadata agree with the plugin registration', () => {
  const schema = JSON.parse(readFileSync('config.schema.json', 'utf8'));
  const metadata = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(schema.pluginType, 'platform');
  assert.equal(schema.pluginAlias, PLATFORM_NAME);
  assert.equal(schema.singular, true);
  assert.deepEqual(schema.schema.required, Object.keys(config));
  assert.deepEqual(Object.keys(schema.schema.properties), Object.keys(config));
  assert.ok(!JSON.stringify(schema).includes(KEY_VARIABLE));
  assert.equal(metadata.name, PLUGIN_NAME);
  assert.ok(metadata.keywords.includes('homebridge-plugin'));
  assert.ok(metadata.keywords.includes('supports-hap'));
});
