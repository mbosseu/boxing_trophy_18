/**
 * Les sous-pages /admin/... sont de vrais fichiers.
 * Une reecriture Vercel seule renvoyait la 404 du site.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'admin', 'index.html');
const html = fs.readFileSync(src, 'utf8');
const targets = [
  'admin/inscriptions.html',
  'admin/appariement.html',
  'admin/affiche.html',
  'admin/whatsapp.html',
  'admin/trophyrec.html',
  'admin/parametres.html',
  'admin/archives/index.html',
  'admin/archives/trophy-19.html',
];

targets.forEach(function (rel) {
  const dest = path.join(root, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, html);
});

console.log('pages admin : ' + targets.length);
