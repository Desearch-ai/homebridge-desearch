import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';

export interface ReleaseConfig {
  documentationHostname: string;
  releaseNotesPath: string;
  deviceFamily: string;
  releaseIdentifier: string;
}

const SEARCH_URL = 'https://api.desearch.ai/search';
const TIMEOUT_MS = 10_000;
const MAX_REPLY_BYTES = 1024 * 1024;
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL_HOSTNAME = /(?:^|\.)(?:localhost|local|internal|localdomain|lan|home|corp|arpa|test|example|invalid|onion)$/;
const PATH = /^\/(?:[a-z\d._~/-]|%[a-f\d]{2})+$/i;
const FAMILY = /^(?=.*[\p{L}\p{N}])[\p{L}\p{N}\p{M} ._+()-]{1,100}$/u;
const RELEASE = /^[\p{L}\p{N}]+(?:[._+-][\p{L}\p{N}]+)*$/u;
const RELEASE_TOKENS = /[\p{L}\p{N}]+(?:[._+-][\p{L}\p{N}]+)*/gu;

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function withoutTrailingSlash(path: string): string {
  return path.replace(/\/+$/, '');
}

export function readConfig(config: Record<string, unknown>): ReleaseConfig | undefined {
  const documentationHostname = asText(config.documentationHostname).toLowerCase();
  const path = asText(config.releaseNotesPath);
  const deviceFamily = asText(config.deviceFamily).replace(/\s+/g, ' ');
  const releaseIdentifier = asText(config.releaseIdentifier);
  if (!HOSTNAME.test(documentationHostname) || LOCAL_HOSTNAME.test(documentationHostname)
    || !PATH.test(path) || path.length > 500 || path.includes('//')
    || !FAMILY.test(deviceFamily) || !RELEASE.test(releaseIdentifier) || releaseIdentifier.length > 80) {
    return;
  }

  const releaseNotesPath = withoutTrailingSlash(new URL(path, 'https://' + documentationHostname).pathname);
  if (!releaseNotesPath || releaseNotesPath !== withoutTrailingSlash(path)) {
    return;
  }

  return { documentationHostname, releaseNotesPath, deviceFamily, releaseIdentifier };
}

interface SearchResult {
  url: URL;
  passages: string[];
}

function readResults(payload: unknown): SearchResult[] {
  const results = asObject(payload)?.results;
  if (!Array.isArray(results)) {
    throw new Error('Invalid search results');
  }

  return results.map((entry: unknown) => {
    const result = asObject(entry);
    if (!result || typeof result.url !== 'string' || typeof result.title !== 'string') {
      throw new Error('Invalid search result');
    }
    const highlights: unknown = result.highlights;
    if (highlights != null && (!Array.isArray(highlights) || highlights.some(item => typeof item !== 'string'))) {
      throw new Error('Invalid search highlights');
    }
    return { url: new URL(result.url), passages: [result.title, ...((highlights ?? []) as string[])] };
  });
}

function matches(result: SearchResult, config: ReleaseConfig): boolean {
  const { url, passages } = result;
  if (url.protocol !== 'https:' || url.hostname !== config.documentationHostname
    || url.port || url.username || url.password || withoutTrailingSlash(url.pathname) !== config.releaseNotesPath) {
    return false;
  }

  const family = RegExp.escape(config.deviceFamily);
  const familyPattern = new RegExp('(?<![\\p{L}\\p{N}\\p{M}])' + family + '(?![\\p{L}\\p{N}\\p{M}])', 'iu');
  return passages.some(passage => familyPattern.test(passage.replace(/\s+/g, ' '))
    && passage.match(RELEASE_TOKENS)?.includes(config.releaseIdentifier) === true);
}

export type SearchOutcome =
  | { matched: boolean }
  | { fault: string };

function postSearch(config: ReleaseConfig, key: string, signal: AbortSignal): Promise<IncomingMessage> {
  const body = JSON.stringify({
    query: config.deviceFamily + ' firmware release notes "' + config.releaseIdentifier + '"',
    include_domains: [config.documentationHostname],
    count: 10,
    highlights: true,
    summary: false,
    page_text: false,
  });

  return new Promise((resolve, reject) => {
    const search = request(SEARCH_URL, {
      method: 'POST',
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      agent: false,
      signal,
    }, resolve);
    search.on('error', reject);
    search.end(body);
  });
}

async function decodeReply(response: IncomingMessage): Promise<SearchResult[]> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > MAX_REPLY_BYTES) {
      throw new Error('Search reply is too large');
    }
    chunks.push(chunk);
  }
  return readResults(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export async function checkReleaseNotes(config: ReleaseConfig, key: string): Promise<SearchOutcome> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await postSearch(config, key, signal);
    if (response.statusCode !== 200) {
      response.destroy();
      switch (response.statusCode) {
      case 401:
      case 403:
        return { fault: 'Search API rejected the API key.' };
      case 429:
        return { fault: 'Search API rate limit reached.' };
      default:
        return { fault: 'Search API returned an error.' };
      }
    }

    try {
      const results = await decodeReply(response);
      return { matched: results.some(result => matches(result, config)) };
    } catch {
      return { fault: signal.aborted ? 'Search API check timed out.' : 'Search API returned an invalid reply.' };
    }
  } catch {
    return { fault: signal.aborted ? 'Search API check timed out.' : 'Search API request failed.' };
  }
}
