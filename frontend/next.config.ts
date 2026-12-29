import type { NextConfig } from "next";

const { API_HOST, API_URL } = process.env;
const api = API_HOST ? `http://${API_HOST}:8000` : (API_URL ?? "http://127.0.0.1:8000");

const config: NextConfig = {
  output: "standalone",
  turbopack: { root: import.meta.dirname },
  poweredByHeader: false,
  // Reading a long annual report can take more than the default 30 seconds on a small server.
  experimental: { proxyTimeout: 120_000 },
  // The browser only talks to this origin, so the session cookie stays first-party.
  rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }],
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    },
  ],
};

export default config;
