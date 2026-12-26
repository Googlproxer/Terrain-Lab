import type { NextConfig } from 'next';

const config: NextConfig = {
  // Writes the whole site to `out/` as plain files, so any static host can serve it.
  output: 'export',
  // GitHub Pages serves the site from a folder named after the repository. CI sets this for its build.
  basePath: process.env.BASE_PATH ?? '',
  // The coverage report maps the built scripts back to these files. The repository is public anyway.
  productionBrowserSourceMaps: true,
  // Next.js would otherwise write an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
