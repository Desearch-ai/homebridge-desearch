import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const tarball = resolve(process.argv[2]);
const root = mkdtempSync(join(tmpdir(), 'homebridge-firmware-'));
const profile = join(root, 'profile');
const pin = '917-30-846';
const canary = randomBytes(24).toString('hex');
const platform = {
  platform: 'DesearchFirmwareReleaseNotes',
  documentationHostname: 'shelly-api-docs.shelly.cloud',
  releaseNotesPath: '/gen2/changelog/',
  deviceFamily: 'Shelly Gen2',
  releaseIdentifier: '1.7.0',
};
const expectedBody = {
  query: 'Shelly Gen2 firmware release notes "1.7.0"',
  include_domains: ['shelly-api-docs.shelly.cloud'],
  count: 10,
  highlights: true,
  summary: false,
  page_text: false,
};
const match = {
  url: 'https://shelly-api-docs.shelly.cloud/gen2/changelog/#170---2025-07-30',
  title: 'Changelog | Shelly Technical Documentation',
  highlights: ['Shelly Gen2 firmware release 1.7.0 adds Zigbee pairing status.'],
};
const responses = {
  match: { results: [match] },
  empty: { results: [] },
  irrelevant: { results: [{ ...match, highlights: ['Shelly Gen3 firmware 1.7.0'] }] },
  siblingHost: { results: [{ ...match, url: match.url.replace('shelly-api-docs.', 'other.') }] },
  childHost: { results: [{ ...match, url: match.url.replace('shelly-api-docs.', 'test.shelly-api-docs.') }] },
  wrongScheme: { results: [{ ...match, url: match.url.replace('https:', 'http:') }] },
  wrongPath: { results: [{ ...match, url: match.url.replace('/gen2/', '/gen3/') }] },
  longerRelease: { results: [{ ...match, highlights: ['Shelly Gen2 firmware 1.7.00'] }] },
  olderRelease: { results: [{ ...match, highlights: ['Shelly Gen2 firmware 1.7.0-beta1'] }] },
  metadataRelease: { results: [{ ...match, highlights: ['Shelly Gen2 firmware 1.7.0+build1'] }] },
  splitPassage: { results: [{ ...match, highlights: ['Shelly Gen2 firmware', 'Other device firmware 1.7.0'] }] },
  titleMatch: { results: [{ ...match, title: 'Shelly Gen2 firmware (1.7.0).', highlights: undefined }] },
};
const requests = [];
const checks = [];
let current = { name: 'unexpected startup', code: 500, data: '' };
let bridge;
let subscription;
let logs = '';

const fixture = createServer(async (request, response) => {
  if (request.url !== '/search') {
    requests.push({ unexpectedPath: true });
    response.writeHead(404).end();
    return;
  }

  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const rawAuthorization = request.headers.authorization === canary;
  const json = request.headers['content-type'] === 'application/json';
  requests.push({ time: new Date().toISOString(), scenario: current.name, method: request.method, body, rawAuthorization, json });

  if (current.name === 'timeout') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.write('{"results":');
    return;
  }
  if (current.name === 'transport') {
    response.destroy();
    return;
  }
  if (current.name === 'held') {
    await current.release;
  }
  response.writeHead(current.code, { 'Content-Type': 'application/json', ...current.headers });
  response.end(current.data);
});

function npm(args) {
  return execFileSync('npm', ['--prefix', root, ...args], { encoding: 'utf8' });
}

async function until(read, condition, description, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (condition(value)) {
      return value;
    }
    await setTimeout(30);
  }
  throw new Error('Timed out waiting for ' + description);
}

function count() {
  return requests.length;
}

function configure(platforms, port) {
  writeFileSync(join(profile, 'config.json'), JSON.stringify({
    bridge: { name: 'Firmware Notes QA', username: '32:47:C9:18:A2:03', port, pin, bind: ['127.0.0.1'] },
    platforms,
  }));
}

function hapRequest(port, path, { method = 'GET', headers = {}, body } = {}) {
  if (body) {
    headers = { ...headers, 'Content-Length': Buffer.byteLength(body) };
  }
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      hostname: '127.0.0.1', port, path, method, headers, agent: false, signal: AbortSignal.timeout(3000),
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}

async function start(fixturePort, port, withKey = true) {
  const command = join(root, 'node_modules/homebridge/bin/homebridge');
  const imports = fileURLToPath(new URL('./search-transport.mjs', import.meta.url));
  bridge = spawn(process.execPath, [
    '--import', imports, command, '-I', '-Q', '-U', profile, '-P', join(root, 'node_modules'), '--strict-plugin-resolution',
  ], {
    env: { ...process.env, FIRMWARE_FIXTURE_PORT: String(fixturePort), DESEARCH_FIRMWARE_NOTES_API_KEY: withKey ? canary : '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  bridge.stdout.on('data', data => {
    logs += data.toString();
  });
  bridge.stderr.on('data', data => {
    logs += data.toString();
  });
  return until(async () => {
    try {
      const response = await hapRequest(port, '/accessories');
      if (response.status === 200) {
        return JSON.parse(response.body);
      }
    } catch {
      // The listener may still be starting.
    }
  }, Boolean, 'Homebridge HAP listener', 15000);
}

async function stop() {
  subscription?.destroy();
  subscription = undefined;
  if (bridge && bridge.exitCode === null && bridge.signalCode === null) {
    const exited = once(bridge, 'exit');
    bridge.kill('SIGTERM');
    await exited;
  }
  bridge = undefined;
}

function services(discovery) {
  const found = discovery.accessories.filter(accessory => accessory.services.some(service => service.type === '80'));
  assert.equal(found.length, 1, 'exactly one bridged contact sensor accessory');
  const { aid } = found[0];
  const contact = found[0].services.find(service => service.type === '80');
  const control = found[0].services.find(service => service.type === '49');
  const get = (service, type) => ({ aid, iid: service.characteristics.find(characteristic => characteristic.type === type).iid });
  const labels = [contact, control].map(service => service.characteristics.find(characteristic => characteristic.type === '23').value);
  assert.deepEqual(labels, ['Release notes match', 'Check release notes']);
  return { labels, contact: get(contact, '6A'), fault: get(contact, '77'), control: get(control, '25') };
}

async function snapshot(port, ids) {
  const query = [ids.contact, ids.fault, ids.control].map(({ aid, iid }) => aid + '.' + iid).join(',');
  const response = await hapRequest(port, '/characteristics?id=' + query);
  return { status: response.status, ...JSON.parse(response.body) };
}

async function activate(port, ids, value = true) {
  const response = await hapRequest(port, '/characteristics', {
    method: 'PUT',
    headers: { Authorization: pin, 'Content-Type': 'application/hap+json' },
    body: JSON.stringify({ characteristics: [{ ...ids.control, value }] }),
  });
  assert.equal(response.status, 204, 'HAP switch write');
}

function observe(port, ids) {
  const socket = connect(port, '127.0.0.1');
  const events = [];
  const switchEvents = [];
  const body = JSON.stringify({ characteristics: [{ ...ids.contact, ev: true }, { ...ids.control, ev: true }] });
  let received = Buffer.alloc(0);
  let subscribed = false;
  socket.on('data', chunk => {
    received = Buffer.concat([received, chunk]);
    let end;
    while ((end = received.indexOf('\r\n\r\n')) >= 0) {
      const header = received.subarray(0, end).toString();
      const bodyStart = end + 4;
      const size = Number(/content-length:\s*(\d+)/i.exec(header)?.[1] ?? 0);
      if (received.length < bodyStart + size) {
        return;
      }
      if (header.startsWith('EVENT/1.0 200')) {
        const packet = JSON.parse(received.subarray(bodyStart, bodyStart + size).toString());
        // HAP orders characteristics in a notification from newest to oldest.
        for (const event of packet.characteristics.reverse()) {
          (event.iid === ids.contact.iid ? events : switchEvents).push(event);
        }
      } else if (/^HTTP\/1\.1 204/.test(header)) {
        subscribed = true;
      }
      received = received.subarray(bodyStart + size);
    }
  });
  socket.once('connect', () => socket.write([
    'PUT /characteristics HTTP/1.1',
    'Host: 127.0.0.1',
    'Authorization: ' + pin,
    'Content-Type: application/hap+json',
    'Content-Length: ' + Buffer.byteLength(body),
    'Connection: keep-alive',
    '',
    body,
  ].join('\r\n')));
  return { socket, events, switchEvents, ready: () => subscribed };
}

function hasState(report, contact, fault) {
  const [state, health, control] = report.characteristics;
  const contactMatches = contact === null ? state.status === -70402 : state.value === contact;
  return contactMatches && health.value === fault && (control.value === false || control.value === 0);
}

async function readExpected(port, ids, contact, fault) {
  return until(() => snapshot(port, ids), report => hasState(report, contact, fault), 'contact and fault state', 12000);
}

async function oneCheck(port, ids, scenario, contact, fault, expectedEvents = []) {
  const previous = requests.length;
  const start = Date.now();
  current = scenario;
  await activate(port, ids);
  const readback = await readExpected(port, ids, contact, fault);
  await until(count, length => length > previous, 'synthetic Search request');
  await setTimeout(100);
  const observed = requests.slice(previous);
  assert.equal(observed.length, 1, 'one request and zero retries for ' + scenario.name);
  assert.deepEqual(observed[0].body, expectedBody);
  assert.equal(observed[0].method, 'POST');
  assert.equal(observed[0].rawAuthorization, true, 'raw Authorization header');
  assert.equal(observed[0].json, true, 'JSON Content-Type');
  assert.deepEqual(scenario.events.splice(0).map(event => event.value), expectedEvents, 'contact notifications for ' + scenario.name);
  const elapsedMs = Date.now() - start;
  if (scenario.name === 'timeout') {
    assert.ok(elapsedMs >= 9500 && elapsedMs < 12000, 'partial response hits the 10-second timeout');
  }
  checks.push({ scenario: current.name, elapsedMs, readback, contactEvents: expectedEvents });
}

try {
  const npmInstall = npm(['install', '--save-exact', 'homebridge@2.5.1', tarball]);
  assert.equal(JSON.parse(readFileSync(join(root, 'node_modules/homebridge/package.json'))).version, '2.5.1');
  assert.equal(JSON.parse(readFileSync(join(root, 'node_modules/homebridge-desearch/package.json'))).version, '0.1.0');

  mkdirSync(profile);
  const portFinder = createServer().listen(0, '127.0.0.1');
  await once(portFinder, 'listening');
  const { port } = portFinder.address();
  await new Promise(done => portFinder.close(done));
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const fixturePort = fixture.address().port;

  configure([platform], port);
  let ids = services(await start(fixturePort, port));
  const initial = await readExpected(port, ids, null, 1);
  await activate(port, ids, false);
  await setTimeout(250);
  assert.equal(requests.length, 0);
  checks.push({ scenario: 'start, idle and Off write', requests: 0, readback: initial, labels: ids.labels });

  const { socket, events, switchEvents, ready } = observe(port, ids);
  subscription = socket;
  await until(ready, Boolean, 'HAP contact event subscription');

  const ok = (name, data = responses[name]) => ({ name, code: 200, data: JSON.stringify(data), events });
  await oneCheck(port, ids, ok('match'), 0, 0, [0]);
  assert.equal(Number(switchEvents.at(-1)?.value), 0, 'switch emits its reset to Off');
  checks[checks.length - 1].switchEvents = switchEvents.map(event => event.value);
  await oneCheck(port, ids, ok('empty'), 1, 0, [1]);
  await oneCheck(port, ids, ok('titleMatch'), 0, 0, [0]);
  await oneCheck(port, ids, ok('irrelevant'), 1, 0, [1]);
  for (const name of ['siblingHost', 'childHost', 'wrongScheme', 'wrongPath', 'longerRelease', 'olderRelease', 'metadataRelease', 'splitPassage']) {
    await oneCheck(port, ids, ok('match'), 0, 0, [0]);
    await oneCheck(port, ids, ok(name), 1, 0, [1]);
  }

  const faults = [
    { name: 'rejected', code: 401, data: JSON.stringify({ error: canary }) },
    { name: 'rateLimit', code: 429, headers: { 'Retry-After': '1' }, data: '' },
    { name: 'timeout' },
    { name: 'transport' },
    { name: 'malformedJson', code: 200, data: '{' + canary },
    { name: 'malformedResults', code: 200, data: JSON.stringify({ results: { url: match.url } }) },
    { name: 'malformedEntry', code: 200, data: JSON.stringify({ results: [match, { url: match.url }] }) },
    { name: 'oversizedReply', code: 200, data: 'a'.repeat(1024 * 1024 + 1) },
    { name: 'redirect', code: 307, headers: { Location: 'http://127.0.0.1:' + fixturePort + '/redirected' }, data: '' },
    { name: 'misdirected', code: 421, data: '' },
  ];
  for (const scenario of faults) {
    await oneCheck(port, ids, ok('match'), 0, 0, [0]);
    await oneCheck(port, ids, { ...scenario, events }, null, 1);
    await oneCheck(port, ids, ok('empty'), 1, 0, [1]);
  }

  const previous = requests.length;
  const { promise, resolve: release } = Promise.withResolvers();
  current = { ...ok('held', responses.match), release: promise };
  await activate(port, ids);
  await until(count, length => length === previous + 1, 'held request');
  await Promise.all([activate(port, ids), activate(port, ids), activate(port, ids)]);
  const during = await readExpected(port, ids, 1, 0);
  assert.equal(requests.length, previous + 1);
  release();
  const after = await readExpected(port, ids, 0, 0);
  await until(() => events, received => received.length === 1, 'contact match notification');
  assert.deepEqual(events.splice(0).map(event => event.value), [0]);
  checks.push({ scenario: 'concurrent On writes', activations: 4, requests: 1, during, after, contactEvents: [0] });

  const total = requests.length;
  await stop();
  ids = services(await start(fixturePort, port));
  checks.push({ scenario: 'restart with cached accessory', requests: 0, readback: await readExpected(port, ids, null, 1) });
  await stop();

  configure([{ ...platform, documentationHostname: 'router.local' }], port);
  ids = services(await start(fixturePort, port));
  await activate(port, ids);
  checks.push({ scenario: 'invalid configuration after edit', requests: 0, readback: await readExpected(port, ids, null, 1) });
  await stop();

  configure([platform], port);
  ids = services(await start(fixturePort, port, false));
  await activate(port, ids);
  checks.push({ scenario: 'missing key', requests: 0, readback: await readExpected(port, ids, null, 1) });
  await stop();

  configure([], port);
  const npmRemove = npm(['uninstall', 'homebridge-desearch']);
  const { accessories } = await start(fixturePort, port);
  assert.equal(accessories.length, 1, 'only the bridge remains');
  assert.equal(requests.length, total, 'no requests on restart, config edit, bad config, missing key or removal');
  checks.push({ scenario: 'uninstalled and removed config', requests: 0, readback: { accessoryCount: accessories.length } });
  await stop();

  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const profilePaths = readdirSync(profile, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name));

  assert.ok(![npmInstall, npmRemove, logs].some(item => item.includes(canary)), 'canary absent from full output');
  assert.ok(!gunzipSync(readFileSync(tarball)).includes(canary), 'canary absent from tarball contents');
  for (const path of [...tracked, ...profilePaths]) {
    assert.ok(!readFileSync(path).includes(canary), 'canary absent from source and profile');
  }
  const warnings = logs.split('\n')
    .filter(line => /\[DesearchFirmwareReleaseNotes\].*(Search API|service environment|public vendor hostname)/.test(line));
  const report = JSON.stringify({ node: process.version, homebridge: '2.5.1', checks, requests, warnings, canaryScan: 'pass' }, null, 2);
  assert.ok(!report.includes(canary), 'canary absent from evidence');
  console.log(report);
} catch (error) {
  console.error(error.message.replaceAll(canary, '[redacted]'));
  const diagnostics = logs.split('\n').filter(line => /failed|error|warn|deploy|listening|started/i.test(line) && !line.includes(canary));
  console.error(diagnostics.join('\n'));
  process.exitCode = 1;
} finally {
  await stop();
  if (fixture.listening) {
    fixture.closeAllConnections();
    fixture.close();
  }
  rmSync(root, { recursive: true, force: true });
}
