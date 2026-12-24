/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@rumecode/ui', '@rumecode/i18n', '@rumecode/shared'],
};

export default nextConfig;
