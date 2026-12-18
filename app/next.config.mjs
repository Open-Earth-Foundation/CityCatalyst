import fs from "fs";
import path from "path";

const packagePath = path.join(process.cwd(), "package.json");
const packageJson = fs.readFileSync(packagePath);
const packageInfo = JSON.parse(packageJson);
const uploadProxyBodyLimitBytes = 22 * 1024 * 1024;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactCompiler: true,
  trailingSlash: true,
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["sequelize", "pdfjs-dist", "@napi-rs/canvas"],
  turbopack: {
    rules: {},
  },
  experimental: {
    optimizePackageImports: ["@chakra-ui/react"],
    // Concept Note Builder accepts source files up to 20 MiB. Keep enough
    // headroom for multipart framing while the upload route enforces the
    // actual per-file boundary.
    proxyClientMaxBodySize: uploadProxyBodyLimitBytes,
  },
  // Org logos / branding and other S3 objects used with next/image
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.s3.us-east-1.amazonaws.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "*.s3.eu-north-1.amazonaws.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "*.s3.amazonaws.com",
        pathname: "/**",
      },
    ],
  },
  env: {
    APP_VERSION: packageInfo.version,
    NEXT_AWS_REGION: process.env.NEXT_AWS_REGION,
    NEXT_AWS_ACCESS_KEY_ID: process.env.NEXT_AWS_ACCESS_KEY_ID,
    NEXT_AWS_SECRET_ACCESS_KEY: process.env.NEXT_AWS_SECRET_ACCESS_KEY,
    NEXT_AWS_S3_BUCKET_ID: process.env.NEXT_AWS_S3_BUCKET_ID,
  },
  async rewrites() {
    return [
      {
        // RFC 8414 address, which MCP clients look up. It serves the same
        // document as OpenID Connect discovery. The old /api/v1/oauth/metadata
        // path is deprecated and no longer the target.
        source: "/.well-known/oauth-authorization-server",
        destination: "/.well-known/openid-configuration/",
      },
      { source: "/api/v0/:path*", destination: "/api/v1/:path*" },
      { source: "/api/cron/:path*", destination: "/api/v1/cron/:path*" },
    ];
  },
};

export default nextConfig;
