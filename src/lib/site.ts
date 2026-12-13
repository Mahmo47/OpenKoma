/**
 * Where the app runs: on this computer (`npm run dev`, `npm run preview`) or as the website (GitHub Pages).
 * Some things only work locally, like the Claude link, which only accepts pages from this computer.
 */
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True when the app is served from this computer, false on the website. */
export function isLocalSite(): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  const { hostname, protocol } = window.location;
  return protocol === "file:" || LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost");
}
