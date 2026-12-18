/* ==========================================================================
   Accesshere — where the API lives
   On Vercel only the static interface is hosted; the downloader runs on the
   full Node backend (Render). Everywhere else the API is same-origin.
   ========================================================================== */
(() => {
  const host = location.hostname;
  const isVercel = /\.vercel\.app$/i.test(host);
  window.ACCESSHERE_API = window.ACCESSHERE_API || (isVercel ? "https://accesshere.onrender.com" : "");
})();
