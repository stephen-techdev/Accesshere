/* ==========================================================================
   Accesshere — where the API lives
   The interface and API share one origin: on Cloudflare Workers /api/* is
   relayed to the local PC backend through the Relay Durable Object, and on
   localhost the Node backend serves both. Set window.ACCESSHERE_API before
   this script if a separate API origin is ever needed.
   ========================================================================== */
(() => {
  window.ACCESSHERE_API = window.ACCESSHERE_API || "";
})();
