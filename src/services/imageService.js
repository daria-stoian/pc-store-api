// Pozele de produs încărcate de admin: se salvează pe disc în uploads/products/ (servite la /uploads/products/...),
// iar adresa lor se păstrează în products.image_url. Un produs fără poză are image_url NULL.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
const PRODUCTS_DIR = path.join(UPLOAD_DIR, 'products');
const URL_PREFIX = '/uploads/products/';
const MAX_BYTES = 3 * 1024 * 1024; // 3 MB

/**
 * Tipul real al fișierului, după primii octeți ("magic bytes"), nu după extensie sau Content-Type.
 * Întoarce { ext } pentru formatele acceptate (PNG, JPEG, WebP, GIF, AVIF), altfel { ext: null, unsupported }
 * cu numele formatului recunoscut (ex. HEIC/HEIF de pe telefon), ca utilizatorul să știe ce are de făcut.
 */
function detect(buf) {
  const at = (from, to) => buf.toString('latin1', from, to);
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg' };
  if (buf.length >= 12 && at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return { ext: 'webp' };
  if (buf.length >= 6 && (at(0, 6) === 'GIF87a' || at(0, 6) === 'GIF89a')) return { ext: 'gif' };
  if (buf.length >= 12 && at(4, 8) === 'ftyp') {
    const brand = at(8, 12);
    if (brand === 'avif' || brand === 'avis') return { ext: 'avif' };
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return { ext: null, unsupported: 'HEIC/HEIF' };
  }
  if (at(0, 2) === 'BM') return { ext: null, unsupported: 'BMP' };
  if (buf.length >= 4 && (at(0, 4) === 'II*\0' || at(0, 4) === 'MM\0*')) return { ext: null, unsupported: 'TIFF' };
  if (at(0, 5) === '%PDF-') return { ext: null, unsupported: 'PDF' };
  if (/^\s*(<\?xml|<svg)/i.test(at(0, 64))) return { ext: null, unsupported: 'SVG' };
  return { ext: null, unsupported: null };
}

/** Salvează poza; numele fișierului e unic (id + șir aleator), deci browserul o poate ține în cache fără risc. */
async function save(productId, buf, ext) {
  await fs.mkdir(PRODUCTS_DIR, { recursive: true });
  const file = `${productId}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  await fs.writeFile(path.join(PRODUCTS_DIR, file), buf);
  return URL_PREFIX + file;
}

/** Șterge fișierul doar dacă e o poză încărcată de noi (imaginile implicite și linkurile externe nu se ating). */
async function removeIfUploaded(url) {
  if (!url || !url.startsWith(URL_PREFIX)) return;
  try { await fs.unlink(path.join(PRODUCTS_DIR, path.basename(url))); }
  catch (err) { if (err.code !== 'ENOENT') console.error(err); }
}

module.exports = { UPLOAD_DIR, MAX_BYTES, detect, save, removeIfUploaded };
