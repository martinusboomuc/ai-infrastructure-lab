import type { NextConfig } from "next";

const config: NextConfig = {
  // Only the files the server needs, for a small image.
  output: "standalone",
  // Next to Nexus on the lab's one HTTPS address, behind the same sign-in.
  basePath: "/desk",
  poweredByHeader: false,
  // `next dev` would write an AGENTS.md here. The repository's CLAUDE.md is the only one.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // Answers 403 with app/forbidden.tsx when a role does not open an area.
    authInterrupts: true,
  },
  // Links to an application from before the desk had two areas.
  async redirects() {
    return [
      { source: "/applications/:id", destination: "/credit/:id", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default config;
