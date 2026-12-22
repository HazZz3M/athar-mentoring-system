/* Builds the GitHub Pages site from the same UI the Apps Script uses: src/Index.html + the API address.
   Usage: node tools/build_pages.js [outDir]   (default: _site) */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(root, '_site'));
const { apiUrl, redirectTo, forwardToNewHome } = JSON.parse(fs.readFileSync(path.join(root, 'pages.config.json'), 'utf8'));
// redirectTo set: the GitHub site is only a forwarder to the app's new home (old links and bookmarks keep working)
if (redirectTo) {
  const build = String(process.env.GITHUB_SHA || Date.now()).slice(0, 12);
  const to = JSON.stringify(redirectTo);
  const stub = '<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>جذور النمو — Roots For Growth</title>' +
    '<meta name="robots" content="noindex"><script>location.replace(' + to + '+location.search+location.hash);</script></head>' +
    '<body style="font-family:Tahoma,Arial;text-align:center;padding:40px">انتقل الموقع إلى <a href=' + to + '>' + redirectTo + '</a></body></html>';
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), stub);
  fs.writeFileSync(path.join(out, '404.html'), stub);
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ build: build }));
  console.log('built forwarder to', redirectTo);
  return;
}
// the API: the Supabase server (since 2026-12-17) or the Apps Script web app
if (!/^https:\/\/(script\.google\.com\/.+\/exec|[a-z0-9]+\.supabase\.co\/functions\/v1\/[a-z0-9-]+)$/.test(apiUrl)) throw new Error('pages.config.json: apiUrl must be the Supabase function or the Apps Script /exec URL');
let html = fs.readFileSync(path.join(root, 'src', 'Index.html'), 'utf8');
const build = String(process.env.GITHUB_SHA || Date.now()).slice(0, 12);
// forwardToNewHome false: the GitHub copy stays here instead of sending visitors to athareg.com (e.g. while the new version is not uploaded there yet)
const cfg = '<script>window.ATHAR_API = ' + JSON.stringify(apiUrl) + ';window.ATHAR_BUILD = ' + JSON.stringify(build) + ';' + (forwardToNewHome === false ? 'window.ATHAR_NO_FORWARD = true;' : '') + '</script>\n';
const i = html.indexOf('<script>');
if (i < 0) throw new Error('src/Index.html: no <script> found');
html = html.slice(0, i) + cfg + html.slice(i);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
// every page has its own address (/mentoring/session-as2-85-s03 …): GitHub Pages answers an unknown address with 404.html, so that is the app too
fs.writeFileSync(path.join(out, '404.html'), html);
// the athareg.com copy (Apache / LiteSpeed): the same addresses are served by index.html
fs.writeFileSync(path.join(out, '.htaccess'), 'DirectoryIndex index.html\nErrorDocument 404 /R4G-Mentoring/index.html\n<IfModule mod_rewrite.c>\nRewriteEngine On\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteCond %{REQUEST_FILENAME} !-d\nRewriteRule ^(mentoring|coach|reports|advanced)(/.*)?$ index.html [L]\n</IfModule>\n');
fs.writeFileSync(path.join(out, '.nojekyll'), '');
// open pages compare this with their own build and offer a reload when a newer version is published
fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ build: build }));
console.log('built', path.join(out, 'index.html'), html.length, 'bytes');
