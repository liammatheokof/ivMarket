import { useState } from 'react';
import { Download, Upload, FileSpreadsheet, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatXOF } from '../../../shared/types.ts';
import { downloadCsv, downloadXlsx, parseCsv, rowsToRecords, type SpreadsheetRow } from '../../lib/spreadsheet.ts';
import { api, type BootstrapPayload } from '../../lib/api.ts';
import { Modal } from '../ModalDrawer.tsx';

function sanitizeSpreadsheetCell(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  // Prévenir l'injection de formules CSV/Excel (=, +, -, @)
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

interface ParsedImportRow {
  sku?: string;
  name: string;
  brand: string;
  category: string;
  description: string;
  publicPriceXof: number;
  publicationStatus: 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'SUSPENDED';
  supplierCode: string;
  purchasePriceXof?: number;
  declaredQty?: number;
  verifiedQty?: number;
  priority?: number;
}

export function ImportExportModal({
  open,
  onClose,
  data,
  onImported,
  notify,
}: {
  open: boolean;
  onClose: () => void;
  data: BootstrapPayload;
  onImported: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [mode, setMode] = useState<'UPSERT_PRODUCTS_AND_OFFERS' | 'UPDATE_STOCK_ONLY'>('UPSERT_PRODUCTS_AND_OFFERS');
  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([]);
  const [fileName, setFileName] = useState<string>('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{
    productsCreated: number;
    productsUpdated: number;
    offersCreated: number;
    offersUpdated: number;
    errors: string[];
  } | null>(null);

  const exportProducts = async (format: 'xlsx' | 'csv') => {
    const rows = data.products.map((p) => {
      const cat = data.categories.find((c) => c.id === p.categoryId);
      const bestOffer = [...data.offers.filter((o) => o.productId === p.id)].sort(
        (a, b) => a.purchasePriceXof - b.purchasePriceXof
      )[0];
      const sup = bestOffer ? data.suppliers.find((s) => s.id === bestOffer.supplierId) : null;
      return {
        SKU: sanitizeSpreadsheetCell(p.sku),
        Nom: sanitizeSpreadsheetCell(p.name),
        Marque: sanitizeSpreadsheetCell(p.brand),
        Categorie: sanitizeSpreadsheetCell(cat?.name || p.categoryId),
        Description: sanitizeSpreadsheetCell(p.description),
        PrixPublicXOF: p.publicPriceXof,
        Statut: p.publicationStatus,
        CodeFournisseur: sanitizeSpreadsheetCell(sup?.code || ''),
        PrixAchatPriveXOF: bestOffer?.purchasePriceXof ?? '',
        StockDeclare: bestOffer?.declaredQty ?? '',
        StockVerifie: bestOffer?.verifiedQty ?? '',
        Priorite: bestOffer?.priority ?? '',
      };
    });
    try {
      if (format === 'xlsx') {
        await downloadXlsx(rows, 'Produits', 'babisource-produits.xlsx');
      } else {
        downloadCsv(rows, 'babisource-produits.csv');
      }
      notify('success', `Export produits (${format.toUpperCase()}) téléchargé.`);
    } catch (err) {
      notify('error', `Échec de l'export produits : ${(err as Error).message}`);
    }
  };

  const exportOffers = async (format: 'xlsx' | 'csv') => {
    const rows = data.offers.map((o) => {
      const prod = data.products.find((p) => p.id === o.productId);
      const sup = data.suppliers.find((s) => s.id === o.supplierId);
      return {
        SKU: sanitizeSpreadsheetCell(prod?.sku || ''),
        Produit: sanitizeSpreadsheetCell(prod?.name || o.productId),
        CodeFournisseur: sanitizeSpreadsheetCell(sup?.code || ''),
        Fournisseur: sanitizeSpreadsheetCell(sup?.businessName || o.supplierId),
        Priorite: o.priority,
        PrixAchatPriveXOF: o.purchasePriceXof,
        StockDeclare: o.declaredQty,
        StockVerifie: o.verifiedQty,
        StockReserve: o.reservedQty,
        Vendable: o.availableToSell,
        StatutStock: o.stockStatus,
        DerniereVerification: o.lastStockCheckAt,
      };
    });
    try {
      if (format === 'xlsx') {
        await downloadXlsx(rows, 'Stocks', 'babisource-stocks-offres.xlsx');
      } else {
        downloadCsv(rows, 'babisource-stocks-offres.csv');
      }
      notify('success', `Export stocks & offres (${format.toUpperCase()}) téléchargé.`);
    } catch (err) {
      notify('error', `Échec de l'export stocks : ${(err as Error).message}`);
    }
  };

  const downloadTemplate = async () => {
    const sample = [
      {
        SKU: 'ACC-099',
        Nom: 'Support téléphone voiture magnétique',
        Marque: 'VoltEdge',
        Categorie: data.categories[0]?.name || 'Accessoires téléphones',
        Description: 'Fixation grille aération orientable 360°.',
        PrixPublicXOF: 7500,
        Statut: 'DRAFT',
        CodeFournisseur: data.suppliers[0]?.code || 'FRN-001',
        PrixAchatPriveXOF: 4000,
        StockDeclare: 15,
        StockVerifie: 10,
        Priorite: 1,
      },
    ];
    try {
      await downloadXlsx(sample, 'Modele_Import', 'babisource-modele-import.xlsx');
    } catch (err) {
      notify('error', `Échec du téléchargement du modèle : ${(err as Error).message}`);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    setFileName(file.name);
    try {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
      let rawRows: SpreadsheetRow[];
      if (extension === 'csv') {
        rawRows = parseCsv(await file.text());
      } else if (extension === 'xlsx') {
        const { readSheet } = await import('read-excel-file/universal-single-thread');
        rawRows = rowsToRecords(await readSheet(file));
      } else {
        throw new Error('Format non pris en charge : utilisez un fichier .xlsx ou .csv (les anciens .xls ne sont plus lus).');
      }
      const mapped: ParsedImportRow[] = rawRows
        .map((r) => {
          const get = (...keys: string[]) => {
            for (const k of keys) {
              const found = Object.keys(r).find((rk) => rk.trim().toLowerCase() === k.toLowerCase());
              if (found && r[found] !== '') return r[found];
            }
            return '';
          };
          const statusRaw = String(get('Statut', 'publicationStatus', 'Status') || 'DRAFT').toUpperCase();
          const validStatuses = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'SUSPENDED'] as const;
          const pubStatus = (validStatuses.includes(statusRaw as (typeof validStatuses)[number])
            ? statusRaw
            : 'DRAFT') as ParsedImportRow['publicationStatus'];
          const num = (v: unknown) => {
            const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
            return Number.isFinite(n) ? Math.round(n) : undefined;
          };
          return {
            sku: String(get('SKU', 'sku') || '').trim() || undefined,
            name: String(get('Nom', 'name', 'Produit') || '').trim(),
            brand: String(get('Marque', 'brand') || 'Générique').trim(),
            category: String(get('Categorie', 'Catégorie', 'category') || '').trim(),
            description: String(get('Description', 'description') || '').trim(),
            publicPriceXof: num(get('PrixPublicXOF', 'publicPriceXof', 'Prix public')) ?? 0,
            publicationStatus: pubStatus,
            supplierCode: String(get('CodeFournisseur', 'supplierCode', 'Fournisseur') || '').trim(),
            purchasePriceXof: num(get('PrixAchatPriveXOF', 'purchasePriceXof', 'PA')),
            declaredQty: num(get('StockDeclare', 'declaredQty', 'Declare')),
            verifiedQty: num(get('StockVerifie', 'verifiedQty', 'Verifie')),
            priority: num(get('Priorite', 'priority')),
          };
        })
        .filter((row) => row.name.length >= 2 && row.publicPriceXof >= 100 && row.category.length >= 1);

      setParsedRows(mapped);
      if (mapped.length === 0) {
        notify('error', 'Aucune ligne valide détectée. Téléchargez le modèle Excel pour vérifier les colonnes.');
      }
    } catch (err) {
      notify('error', `Impossible de lire le fichier : ${(err as Error).message}`);
      setParsedRows([]);
    }
    e.target.value = '';
  };

  const handleRunImport = async () => {
    if (parsedRows.length === 0) return;
    setImporting(true);
    try {
      const res = await api.importCatalog({
        mode,
        rows: parsedRows as unknown as Array<Record<string, unknown>>,
      });
      setResult(res);
      notify(
        'success',
        `Import terminé : +${res.productsCreated} produit(s), ${res.productsUpdated} mis à jour, +${res.offersCreated} offre(s).`
      );
      onImported();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import / Export Catalogue & Stocks (CSV & Excel)"
      subtitle="Exportez vos fiches et stocks ou importez un arrivage fournisseur depuis .xlsx ou .csv."
      maxWidth="max-w-3xl"
    >
      <div className="space-y-6">
        {/* Section Export */}
        <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Download className="w-4 h-4 text-teal-700" />
            Exporter les données actuelles
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 bg-white border border-slate-200 rounded-md flex items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-medium text-slate-900">Catalogue produits ({data.products.length})</p>
                <p className="text-slate-500">SKU, prix public, catégorie, marque</p>
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void exportProducts('xlsx')}
                  className="px-2.5 py-1.5 rounded border border-teal-700 text-teal-800 bg-teal-50/40 text-[11px] font-medium hover:bg-teal-50"
                >
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => void exportProducts('csv')}
                  className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-700 bg-white text-[11px] font-medium hover:bg-slate-50"
                >
                  CSV
                </button>
              </div>
            </div>

            <div className="p-3 bg-white border border-slate-200 rounded-md flex items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-medium text-slate-900">Stocks & offres ({data.offers.length})</p>
                <p className="text-slate-500">Déclaré, vérifié, réservé, PA privé</p>
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void exportOffers('xlsx')}
                  className="px-2.5 py-1.5 rounded border border-teal-700 text-teal-800 bg-teal-50/40 text-[11px] font-medium hover:bg-teal-50"
                >
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => void exportOffers('csv')}
                  className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-700 bg-white text-[11px] font-medium hover:bg-slate-50"
                >
                  CSV
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Section Import */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Upload className="w-4 h-4 text-teal-700" />
              Importer un fichier CSV ou Excel (.xlsx)
            </div>
            <button
              type="button"
              onClick={() => void downloadTemplate()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:text-teal-800"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Télécharger le modèle Excel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Mode d’importation
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="UPSERT_PRODUCTS_AND_OFFERS">Créer / mettre à jour produits et offres</option>
                <option value="UPDATE_STOCK_ONLY">Actualiser uniquement les stocks (SKU existants)</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Fichier source (.xlsx, .csv)
              <input
                type="file"
                accept=".xlsx,.csv"
                onChange={handleFileChange}
                className="mt-1 w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
              />
            </label>
          </div>

          {parsedRows.length > 0 && (
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-800">
                  Aperçu : {parsedRows.length} ligne(s) prête(s) ({fileName})
                </span>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleRunImport}
                  className="px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
                >
                  {importing ? 'Import en cours...' : 'Lancer l’import'}
                </button>
              </div>
              <div className="max-h-56 overflow-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <th className="text-left px-3 py-2">SKU</th>
                      <th className="text-left px-3 py-2">Nom</th>
                      <th className="text-left px-3 py-2">Catégorie</th>
                      <th className="text-right px-3 py-2">Prix public</th>
                      <th className="text-left px-3 py-2">Fourn. / PA</th>
                      <th className="text-right px-3 py-2">Stock D/V</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedRows.slice(0, 15).map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-mono text-slate-600">{r.sku || 'AUTO'}</td>
                        <td className="px-3 py-2 font-medium text-slate-900 truncate max-w-[180px]">{r.name}</td>
                        <td className="px-3 py-2 text-slate-600">{r.category}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatXOF(r.publicPriceXof)}</td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {r.supplierCode ? `${r.supplierCode} · ${r.purchasePriceXof ? formatXOF(r.purchasePriceXof) : '—'}` : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-600">
                          {r.declaredQty ?? '—'}/{r.verifiedQty ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {result && (
            <div className="p-3.5 rounded-md border border-emerald-200 bg-emerald-50/70 text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-emerald-800">
                <CheckCircle2 className="w-4 h-4" />
                Résultat : +{result.productsCreated} produit(s) créés, {result.productsUpdated} mis à jour, +{result.offersCreated} offre(s) créées, {result.offersUpdated} offres mises à jour.
              </div>
              {result.errors.length > 0 && (
                <div className="pt-1 text-amber-800 space-y-0.5">
                  <p className="font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> {result.errors.length} avertissement(s) :
                  </p>
                  {result.errors.slice(0, 6).map((err, i) => (
                    <p key={i} className="font-mono text-[11px]">{err}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
