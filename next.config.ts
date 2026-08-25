import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  experimental: { globalNotFound: true },
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
