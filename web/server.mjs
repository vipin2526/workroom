import { createServer } from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import next from 'next';
import httpProxy from 'http-proxy';

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOSTNAME ?? '0.0.0.0';
const apiOrigin = (process.env.ROOMFORGE_API_ORIGIN ?? 'http://localhost:4000').replace(/\/+$/, '');

const app = next({ dev: false, dir: import.meta.dirname });
const handle = app.getRequestHandler();
await app.prepare();

const proxy = httpProxy.createProxyServer({ target: apiOrigin, xfwd: true });
proxy.on('error', (error, _req, target) => {
  console.error('proxy error', error.message);
  if (target && typeof target.writeHead === 'function' && !target.headersSent) {
    target.writeHead(502, { 'content-type': 'application/json' });
    target.end(JSON.stringify({ error: 'API unavailable' }));
    return;
  }
  target?.destroy?.();
});

function pathnameOf(url) {
  return url.split('?')[0];
}

const server = createServer((req, res) => {
  const pathname = pathnameOf(req.url ?? '/');
  const isApi = pathname === '/api' || pathname.startsWith('/api/');
  const isAgent = pathname === '/agent' || pathname.startsWith('/agent/');
  if (isApi || isAgent) {
    proxy.web(req, res);
    return;
  }
  handle(req, res);
});

const apiUrl = new URL(apiOrigin);
const apiPort = Number(apiUrl.port || (apiUrl.protocol === 'https:' ? 443 : 80));
const connectUpstream =
  apiUrl.protocol === 'https:'
    ? (callback) => tls.connect({ port: apiPort, host: apiUrl.hostname, servername: apiUrl.hostname }, callback)
    : (callback) => net.connect(apiPort, apiUrl.hostname, callback);

// http-proxy's ws mode corrupts frames from the uWebSockets gateway (the
// upstream 101 leaks into the client stream after the first frame). A raw
// socket tunnel forwards the upgrade request verbatim and keeps framing intact.
server.on('upgrade', (req, socket, head) => {
  if (pathnameOf(req.url ?? '/') !== '/ws') {
    socket.destroy();
    return;
  }
  const upstream = connectUpstream(() => {
    let handshake = `${req.method ?? 'GET'} ${req.url ?? '/ws'} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      handshake += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    handshake += '\r\n';
    upstream.write(handshake);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket).pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.listen(port, hostname, () => {
  console.log(`RoomForge web listening on http://${hostname}:${port}`);
});
