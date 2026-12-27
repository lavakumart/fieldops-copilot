import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone', // for the Dockerfile: a small server with only the packages it needs
  // The browser calls /api/* here and Next.js passes it to NestJS, so no CORS setup is needed.
  rewrites: async () => [
    { source: '/api/:path*', destination: `${process.env.API_URL || 'http://127.0.0.1:3000'}/:path*` },
  ],
  devIndicators: { position: 'bottom-right' }, // the default place covers "Sign out"
  // The repo has its own CLAUDE.md, so stop `next dev` from writing an AGENTS.md.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    proxyTimeout: 120_000, // the agent can need this long when Gemini is busy; the default is 30 seconds
  },
};

export default nextConfig;
