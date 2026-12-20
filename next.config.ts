import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the Pages Router's data hooks synchronous in Webpack development.
  transpilePackages: ["clsx"],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
    };
    return config;
  },
};

export default nextConfig;
