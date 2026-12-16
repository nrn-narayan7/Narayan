/*
 * Clean URLs on the live site, plain .html links everywhere else.
 *
 * Internal links in the HTML point at real files (about.html, news.html ...),
 * so they work on ANY static server — VS Code Live Server, `file://`, a phone
 * on the local network — with no "Cannot GET /about" errors.
 *
 * On the real domain (GitHub Pages) the address bar is then tidied up:
 *   /about.html  ->  /about        /index.html  ->  /
 * GitHub Pages serves extensionless paths, so refreshing or sharing the
 * clean address keeps working. This is address-bar cosmetics only (History
 * API); it never reloads the page or changes what is loaded.
 *
 * It is deliberately limited to the production hosts below, so a local
 * server (which can't resolve /about) is never sent to a clean URL.
 */
(function () {
    var PRODUCTION_HOST = /(^|\.)narayantripathi\.com\.np$|\.github\.io$/i;
    if (!PRODUCTION_HOST.test(window.location.hostname)) return;
    if (!window.history || !window.history.replaceState) return;

    var path = window.location.pathname;
    var clean = path.replace(/\/index\.html$/i, '/').replace(/\.html$/i, '');
    if (clean === path) return;

    window.history.replaceState(
        window.history.state,
        '',
        clean + window.location.search + window.location.hash
    );
})();
