/**
 * Détection stricte du type MIME d'une image par signature binaire (magic bytes).
 * Empêche le téléversement de fichiers falsifiés (ex. script ou HTML renommé en .png).
 */
export function sniffImageType(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length < 12) return null;
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  const ftyp = buf.subarray(4, 8).toString('ascii');
  const brand = buf.subarray(8, 12).toString('ascii');
  if (ftyp === 'ftyp' && ['avif', 'avis', 'mif1', 'msf1'].includes(brand)) {
    return { mime: 'image/avif', ext: 'avif' };
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  return null;
}
