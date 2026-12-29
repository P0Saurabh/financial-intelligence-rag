/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The public demo is served as plain files by the backend. See demo/Dockerfile.
  output: process.env.STATIC_EXPORT === "1" ? "export" : undefined,
};

export default nextConfig;
