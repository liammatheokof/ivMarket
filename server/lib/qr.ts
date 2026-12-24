import qrFactory from 'qrcode-generator';

/**
 * QR code autonome (aucune API externe) rendu en SVG inline : indispensable pour
 * l'impression thermique, qui ne peut pas charger d'image distante.
 *
 * Correction d'erreur `M` (~15 %) : le ticket reste lisible même partiellement
 * froissé ou taché.
 */
export function qrSvg(text: string, options: { unit?: number } = {}): string {
  const unit = options.unit ?? 4;
  const qr = qrFactory(0, 'M');
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const size = count * unit;
  const rects: string[] = [];

  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (!qr.isDark(row, col)) continue;
      rects.push(
        `<rect x="${col * unit}" y="${row * unit}" width="${unit}" height="${unit}" fill="#111827"/>`
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR de vérification du reçu"><rect width="${size}" height="${size}" fill="#ffffff"/>${rects.join(
    ''
  )}</svg>`;
}
