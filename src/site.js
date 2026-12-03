'use strict';
// Canonical site origin for SEO (sitemap, canonical tags, og:url).
// Set SITE_URL in Railway to your custom domain when it's live —
// e.g. https://dairyplantatlas.com — and everything below updates.
// Falls back to the current Railway URL.
const SITE_URL = (process.env.SITE_URL || 'https://dairyplant-atlas.up.railway.app')
  .replace(/\/+$/, '');

function abs(pathname) {
  return SITE_URL + (pathname.startsWith('/') ? pathname : '/' + pathname);
}

// Where "Send feedback" and corrections go. Set FEEDBACK_EMAIL in Railway
// to change it without a code change.
const FEEDBACK_EMAIL = (process.env.FEEDBACK_EMAIL || 'brunndairy88@gmail.com').trim();

// The companion daily brief, linked from the header and footer. Set
// HERDSIGNAL_URL in Railway when the brief moves to its own domain;
// set it to "off" to hide the link.
const HERDSIGNAL_URL = (process.env.HERDSIGNAL_URL || 'https://dustinb46.github.io/herdsignal').trim();

module.exports = { SITE_URL, abs, FEEDBACK_EMAIL, HERDSIGNAL_URL };
