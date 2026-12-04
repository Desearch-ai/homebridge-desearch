// Only the QA process imports this file. Route the production POST to a loopback fixture.
import { request as localRequest } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

https.request = (url, options, callback) => {
  if (url !== 'https://api.desearch.ai/search' || options.method !== 'POST' || options.agent !== false) {
    throw new Error('Unexpected HTTPS request in the offline profile');
  }
  return localRequest({
    hostname: '127.0.0.1',
    port: Number(process.env.FIRMWARE_FIXTURE_PORT),
    path: '/search',
    ...options,
  }, callback);
};
syncBuiltinESMExports();
