// Helpers tableur purs (CSV + conversion des lignes Excel déjà lues).
// Volontairement sans dépendance : la génération CSV et le parsing CSV sont
// déterministes et testables en Node, tandis que .xlsx passe par
// read-excel-file / write-excel-file chargés dynamiquement (voir ImportExportModal).

export type SpreadsheetRow = Record<string, unknown>;

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function escapeCsvField(field: string): string {
  if (/[",\n\r]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/**
 * Sérialise des lignes en CSV (virgule, CRLF — lecture optimale dans Excel).
 * Les en-têtes sont les clés de la première ligne (toutes les lignes de
 * nos exports ont la même forme).
 */
export function toCsv(rows: SpreadsheetRow[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvField(cellToString(row[h]))).join(','));
  }
  return lines.join('\r\n');
}

/**
 * Parse un CSV (virgule ou point-virgule à la française, champs entre
 * guillemets avec "" échappé, BOM UTF-8 toléré) en enregistrements
 * indexés par les en-têtes de la première ligne.
 */
export function parseCsv(text: string): Array<Record<string, string>> {
  const clean = text.replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];

  // Détection du délimiteur sur la première ligne non vide (hors guillemets).
  const firstLine = clean.split(/\r\n|\n|\r/).find((l) => l.trim() !== '') ?? '';
  const commas = (firstLine.match(/,/g) ?? []).length;
  const semicolons = (firstLine.match(/;/g) ?? []).length;
  const delimiter = semicolons > commas ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length === 0) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((r) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      record[h] = r[idx] ?? '';
    });
    return record;
  });
}

/**
 * Convertit les lignes d'une feuille .xlsx (read-excel-file : valeurs
 * string | number | boolean | Date | null) en enregistrements indexés
 * par la ligne d'en-tête, avec '' par défaut pour les cellules vides.
 */
export function rowsToRecords(sheetRows: unknown[][]): SpreadsheetRow[] {
  if (sheetRows.length === 0) return [];
  const headers = (sheetRows[0] ?? []).map((c) => cellToString(c).trim());
  return sheetRows.slice(1).map((r) => {
    const record: SpreadsheetRow = {};
    headers.forEach((h, idx) => {
      const v = r?.[idx];
      record[h] = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : v;
    });
    return record;
  });
}

// ── Téléchargements navigateur (appelés uniquement côté client) ─────────────
// write-excel-file est chargé paresseusement : le chunk .xlsx n'est téléchargé
// que lorsqu'un export Excel est réellement demandé.

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadXlsx(
  rows: SpreadsheetRow[],
  sheetName: string,
  filename: string
): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/universal-single-thread');
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const sheetData: Array<Array<string | number | boolean | Date | null>> = [
    headers,
    ...rows.map((r) =>
      headers.map((h) => {
        const v = r[h];
        if (v === null || v === undefined) return null;
        if (v instanceof Date) return v;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
        return String(v);
      })
    ),
  ];
  const file = await writeXlsxFile(sheetData, { sheet: sheetName });
  downloadBlob(await file.toBlob(), filename);
}

export function downloadCsv(rows: SpreadsheetRow[], filename: string): void {
  downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), filename);
}
