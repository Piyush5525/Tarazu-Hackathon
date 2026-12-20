/** @type {import("next").NextConfig} */
// TARAZU_DIST lets a production build live beside a running dev server.
// externalDir: the app imports pure TypeScript from ../shared and server code from ../backend/src.
const config = { reactStrictMode: true, devIndicators: false, distDir: process.env.TARAZU_DIST || ".next", experimental: { externalDir: true } };
export default config;
