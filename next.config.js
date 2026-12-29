/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Load the Google packages from node_modules instead of bundling them.
  serverExternalPackages: ['@google/generative-ai', '@google-cloud/vision'],
  // AGENTS.md is written by hand. Stop `next dev` from adding its own blocks.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // src/proxy.ts makes Next.js cut request bodies at 10MB by default. The poster
    // limit is 10MB for the file alone, so leave room for the multipart overhead.
    proxyClientMaxBodySize: '11mb',
  },
};

module.exports = nextConfig;
