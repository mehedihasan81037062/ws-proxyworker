const DEFAULT_SBS_BASE_URL = 'https://extensive-chastity-sb35413-eae122f9.cloud.mistral.run';
const DEFAULT_SBS_TOKEN = 'gRsUgAu23PFh4NfniSmf79rGz788XPl4CMijfTsx7Dk';
const MAX_SUBREQUESTS_PER_WS = 45;

async function sbsTerminalLog(env, message, level = 'info') {
  const baseUrl = (env.SBS_BASE_URL || DEFAULT_SBS_BASE_URL).replace(/\/+$/, '');
  const token = env.SBS_TOKEN || DEFAULT_SBS_TOKEN;
  try {
    await fetch(`${baseUrl}/api/terminal/new`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ message, level })
    });
  } catch (_) {
    // Ignore terminal log errors
  }
}

export default {
  async fetch(request, env, ctx) {
    const reqUrl = new URL(request.url);

    if (reqUrl.pathname === '/health') {
      return Response.json({ ok: true, mode: 'cf-ws-proxyworker-terminal-only' });
    }

    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return Response.json(
        { ok: false, error: 'Expected WebSocket Upgrade request on /ws' },
        { status: 426 }
      );
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    server.accept();
    let subrequestCount = 0;

    ctx.waitUntil(sbsTerminalLog(env, 'WS-PROXY client connected', 'info'));

    server.addEventListener('message', async (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        server.send(JSON.stringify({ ok: false, error: 'Invalid JSON message' }));
        return;
      }

      const { id = null, url, method = 'GET', headers = {}, body = null } = payload;

      if (!url) {
        server.send(JSON.stringify({ id, ok: false, error: 'Missing "url" field' }));
        return;
      }

      try {
        new URL(url);
      } catch {
        server.send(JSON.stringify({ id, ok: false, error: 'Invalid "url"' }));
        return;
      }

      if (subrequestCount >= MAX_SUBREQUESTS_PER_WS) {
        server.send(JSON.stringify({
          id,
          ok: false,
          reconnect: true,
          error: 'Subrequest limit reached for this WS session. Please reconnect.'
        }));
        server.close(1000, 'Subrequest limit reached');
        return;
      }

      subrequestCount++;

      try {
        const init = {
          method: method.toUpperCase(),
          headers,
          redirect: 'follow'
        };

        if (!['GET', 'HEAD'].includes(init.method) && body !== null && body !== undefined) {
          init.body = typeof body === 'string' ? body : JSON.stringify(body);
        }

        const upstream = await fetch(url, init);
        const text = await upstream.text();
        let parsedBody = text;
        const contentType = upstream.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          try {
            parsedBody = JSON.parse(text);
          } catch {
            parsedBody = text;
          }
        }

        ctx.waitUntil(
          sbsTerminalLog(
            env,
            `WS-PROXY ${init.method} ${url} -> ${upstream.status}`,
            upstream.ok ? 'success' : 'warn'
          )
        );

        server.send(JSON.stringify({
          id,
          ok: upstream.ok,
          status: upstream.status,
          contentType,
          body: parsedBody,
          remaining: MAX_SUBREQUESTS_PER_WS - subrequestCount
        }));
      } catch (err) {
        ctx.waitUntil(
          sbsTerminalLog(env, `WS-PROXY ERROR ${method} ${url}: ${err.message}`, 'error')
        );
        server.send(JSON.stringify({
          id,
          ok: false,
          status: 502,
          error: err.message
        }));
      }
    });

    server.addEventListener('close', () => {
      ctx.waitUntil(sbsTerminalLog(env, 'WS-PROXY client disconnected', 'info'));
    });

    return new Response(null, { status: 101, webSocket: client });
  }
};
