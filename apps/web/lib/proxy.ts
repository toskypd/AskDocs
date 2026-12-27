// Forwards /api/auth/* and /v1/* to the API so the browser only ever talks to this origin.
// Runs at request time, so one production image works with any API_URL.

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'upgrade',
  'host',
  'content-length',
]);

export async function proxy(request: Request): Promise<Response> {
  const apiUrl = process.env.API_URL;
  if (!apiUrl)
    return Response.json({ error: { code: 'INTERNAL', message: 'API_URL is not set.' } }, { status: 500 });
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, apiUrl);
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key)) headers.set(key, value);
  });
  headers.set('x-forwarded-host', incoming.host);
  headers.set('x-forwarded-proto', incoming.protocol.replace(':', ''));
  const hasBody = !['GET', 'HEAD'].includes(request.method);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : null,
      redirect: 'manual',
      // Closing the browser tab aborts this fetch, which the API sees as a disconnect.
      signal: request.signal,
      ...(hasBody ? { duplex: 'half' } : {}),
    } as RequestInit);
  } catch {
    return Response.json(
      { error: { code: 'NOT_READY', message: 'The API is not reachable.' } },
      { status: 502 },
    );
  }
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key) && key !== 'set-cookie' && key !== 'content-encoding') out.set(key, value);
  });
  for (const cookie of upstream.headers.getSetCookie()) out.append('set-cookie', cookie);
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
