import type { NextConfig } from 'next';

const apiOrigin = (process.env.ROOMFORGE_API_ORIGIN ?? 'http://localhost:4000').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    const rules = [
      { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
      { source: '/agent/:path*', destination: `${apiOrigin}/agent/:path*` },
    ];
    // Production (server.mjs) tunnels WebSocket upgrades itself. If Next also
    // proxies this rewrite, both write the upstream handshake to the client
    // socket and the stream is corrupted. next dev has no custom server, so it
    // still needs the rewrite.
    if (process.env.NODE_ENV !== 'production') {
      rules.push({ source: '/ws', destination: `${apiOrigin}/ws` });
    }
    return rules;
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
        ],
      },
    ];
  },
};

export default nextConfig;
