import type { NextConfig } from "next";

/* Browser-side hardening for every response. No frame may embed a page (the
   checkout and sign-in forms are the ones worth protecting), the browser
   must trust the declared content type, and outbound links carry the origin
   only. A Content-Security-Policy is deliberately not set here: Next inlines
   scripts and the catalog hotlinks images from arbitrary hosts, so a policy
   strict enough to matter would have to be tuned against real traffic first. */
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
