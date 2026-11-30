/** @type {import('next').NextConfig} */
const API = process.env.API_INTERNAL_URL ?? "http://localhost:4100";

const nextConfig = {
  reactStrictMode: true,
  output: "standalone",
  poweredByHeader: false,
  // ESLint runs as its own step (`npm run lint`, and in CI), with our flat config.
  eslint: { ignoreDuringBuilds: true },
  // The browser only talks to this origin; /api/* is proxied to the Express API.
  // Same origin => the httpOnly refresh cookie works and no CORS is needed.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
};
export default nextConfig;
