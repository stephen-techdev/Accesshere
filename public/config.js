/* ==========================================================================
   Accesshere — where the API lives
   On Vercel only the static interface is hosted; the downloader runs on the
   local full Node backend exposed through a Cloudflare quick tunnel.
   scripts/host.mjs updates LOCAL_TUNNEL whenever the tunnel starts, and the
   Vercel deployment picks it up from this file. Everywhere else the API is
   same-origin (http://localhost:3111 when using scripts/host.mjs).
   ========================================================================== */
(() => {
  const host = location.hostname;
  const isVercel = /\.vercel\.app$/i.test(host);
  const LOCAL_TUNNEL = "https://parameters-coalition-luke-ham.trycloudflare.com"; // local-tunnel-url
  window.ACCESSHERE_API = window.ACCESSHERE_API || (isVercel ? LOCAL_TUNNEL : "");
})();
