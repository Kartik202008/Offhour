/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@offhour/shared', 'three'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
