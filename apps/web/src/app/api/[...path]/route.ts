import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length',
]);

function getUpstreamBaseUrl(): string {
  return (process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
}

async function proxyRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<Response> {
  const { path } = await context.params;
  const normalizedPath = path.join('/').toLowerCase();

  // Never expose internal cron/job endpoints through the public storefront proxy
  if (
    normalizedPath === 'v1/internal' ||
    normalizedPath.startsWith('v1/internal/')
  ) {
    return new Response(
      JSON.stringify({
        error: {
          code: 'NOT_FOUND',
          message: 'Not found',
        },
      }),
      {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }
    );
  }

  const upstreamBase = getUpstreamBaseUrl();
  const targetUrl = new URL(`/api/${path.join('/')}${request.nextUrl.search}`, upstreamBase);

  const headers = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    // Strip hop-by-hop and incoming Cloudflare headers to avoid Error 1003 on Cloudflare-fronted upstreams
    if (lower.startsWith('cf-')) return;
    if (!HOP_BY_HOP_REQUEST_HEADERS.has(lower)) {
      headers.set(key, value);
    }
  });

  // Forward original host/proto for Better Auth & rate-limiting awareness
  const incomingHost = request.headers.get('host');
  if (incomingHost) headers.set('x-forwarded-host', incomingHost);
  headers.set('x-forwarded-proto', request.nextUrl.protocol.replace(':', ''));

  const hasBody = !['GET', 'HEAD'].includes(request.method.toUpperCase());
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    body = await request.arrayBuffer();
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(targetUrl.toString(), {
      method: request.method,
      headers,
      body,
      redirect: 'manual',
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: {
          code: 'UPSTREAM_UNAVAILABLE',
          message: 'API service is currently unreachable.',
        },
      }),
      {
        status: 502,
        headers: { 'content-type': 'application/json' },
      }
    );
  }

  const responseHeaders = new Headers();
  upstreamRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'set-cookie') return; // handled explicitly below to preserve multiples
    if (!HOP_BY_HOP_RESPONSE_HEADERS.has(lower)) {
      responseHeaders.set(key, value);
    }
  });

  const setCookies =
    typeof upstreamRes.headers.getSetCookie === 'function'
      ? upstreamRes.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    responseHeaders.append('set-cookie', cookie);
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}

export {
  proxyRequest as GET,
  proxyRequest as POST,
  proxyRequest as PUT,
  proxyRequest as PATCH,
  proxyRequest as DELETE,
  proxyRequest as OPTIONS,
  proxyRequest as HEAD,
};
