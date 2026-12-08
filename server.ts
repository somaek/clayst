import dns from 'dns';
import express from 'express';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { scrapeRecipeFromHtml } from './src/utils/recipeScraper';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_RECIPE_URL_LENGTH = 1000;
const MAX_HTML_BYTES = 1_500_000; // 1.5 MB cap
const FETCH_TIMEOUT_MS = 7500;
const MAX_REDIRECTS = 4;

/**
 * Checks whether an IPv4 address string belongs to a private, loopback, link-local, or reserved range.
 */
function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Checks whether an IPv4 or IPv6 address is non-public (loopback, private, link-local, metadata).
 */
function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const version = net.isIP(normalized);
  if (version === 4) {
    return isPrivateOrReservedIPv4(normalized);
  }
  if (version === 6) {
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized === '0:0:0:0:0:0:0:1' ||
      normalized === '0:0:0:0:0:0:0:0'
    ) {
      return true;
    }
    // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIPv4(mapped);
      }
    }
    // Unique local (fc00::/7 -> fc.. or fd..) and link-local (fe80::/10 -> fe8..feb..)
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

/**
 * Validates that a user-supplied URL uses http/https and resolves strictly to public IP addresses.
 */
async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > MAX_RECIPE_URL_LENGTH) {
    throw new Error('Please enter a valid recipe URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Please enter a valid recipe URL starting with https://');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Recipe links must use http:// or https://');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Credentials are not allowed in recipe URLs.');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Local or internal network addresses are not permitted.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Private or reserved IP addresses are not permitted.');
    }
    return parsed;
  }

  const records = await dns.promises.lookup(hostname, {
    all: true,
    verbatim: true,
  });

  if (!records || records.length === 0) {
    throw new Error('Could not resolve recipe website address.');
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Target address resolves to a restricted network.');
    }
  }

  return parsed;
}

async function readResponseHtmlWithLimit(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return text.slice(0, MAX_HTML_BYTES);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > MAX_HTML_BYTES) {
        const allowed = value.subarray(
          0,
          Math.max(0, value.byteLength - (totalBytes - MAX_HTML_BYTES))
        );
        if (allowed.byteLength > 0) chunks.push(allowed);
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(
    chunks.reduce((sum, c) => sum + c.byteLength, 0)
  );
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

async function fetchRecipeHtmlSafely(initialUrl: string): Promise<string> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validatedUrl = await assertSafePublicUrl(currentUrl);

    const response = await fetch(validatedUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get('location')
    ) {
      const locationHeader = response.headers.get('location')!;
      const resolvedNext = new URL(locationHeader, validatedUrl).toString();
      currentUrl = resolvedNext;
      continue;
    }

    if (!response.ok) {
      throw new Error(
        `Website returned HTTP ${response.status}. Try pasting the recipe text below.`
      );
    }

    const contentType = (
      response.headers.get('content-type') || ''
    ).toLowerCase();
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml+xml') &&
      !contentType.includes('text/plain')
    ) {
      throw new Error('That link does not appear to be an HTML recipe page.');
    }

    return await readResponseHtmlWithLimit(response);
  }

  throw new Error('Too many redirects from recipe website.');
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '100kb' }));

  app.post('/api/scrape-recipe', async (req, res) => {
    try {
      const rawUrl =
        typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Please provide a recipe URL.' });
        return;
      }

      const html = await fetchRecipeHtmlSafely(rawUrl);
      const scraped = scrapeRecipeFromHtml(html);

      if (scraped.ingredients.length === 0) {
        res.status(422).json({
          error:
            'Could not find a structured ingredients list on that page. You can paste the recipe text below to extract ingredients.',
          title: scraped.title,
          ingredients: [],
          method: 'none',
        });
        return;
      }

      res.json(scraped);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Could not reach that recipe website. Try pasting the recipe text instead.';
      res.status(422).json({
        error: message,
        title: null,
        ingredients: [],
        method: 'none',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

void startServer();
