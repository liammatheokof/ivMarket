import { useState } from 'react';
import { Upload, Download, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { downloadXlsx, parseCsv, rowsToRecords, type SpreadsheetRow } from '../../lib/spreadsheet.ts';
import {
  formatDateTime,
  formatXOF,
  type ReconciliationProvider,
  type ReconciliationRecord,
} from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';

interface ParsedStatementRow {
  statementRef: string;
  statementDate: string;
  amountXof: number;
  orderReference: string;
  note: string;
}

interface PreviewRow extends ParsedStatementRow {
  alreadyReconciled: boolean;
  matchedPaymentId: string | null;
  matchedOrderReference: string | null;
  expectedAmountXof: number | null;
  varianceXof: number;
  status: 'MATCHED' | 'DISCREPANCY' | 'UNMATCHED';
  currentPaymentStatus: string | null;
}

const PROVIDER_OPTIONS: Array<{ value: ReconciliationProvider; label: string }> = [
  { value: 'WAVE', label: 'Relevé Wave Business' },
  { value: 'ORANGE_MONEY', label: 'Relevé Orange Money' },
  { value: 'MTN_MOMO', label: 'Relevé MTN MoMo' },
  { value: 'MOOV_MONEY', label: 'Relevé Moov Money' },
  { value: 'BANK', label: 'Relevé bancaire' },
  { value: 'COD', label: 'Bordereau espèces COD' },
];

export function ReconciliationPanel({
  reconciliations,
  onConfirmed,
  notify,
}: {
  reconciliations: ReconciliationRecord[];
  onConfirmed: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [provider, setProvider] = useState<ReconciliationProvider>('WAVE');
  const [preview, setPreview] = useState<{
    summary: { total: number; matched: number; discrepancy: number; unmatched: number; duplicates: number };
    rows: PreviewRow[];
  } | null>(null);
  const [selectedRefs, setSelectedRefs] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const handleDownloadTemplate = async () => {
    try {
      await downloadXlsx(
        [
          {
            reference: 'WV-TX-2026-0001',
            date: new Date().toISOString().slice(0, 10),
            montant_xof: 29500,
            commande: 'CMD-2026-101',
            note: 'Extrait officiel opérateur',
          },
        ],
        'Releve',
        `babisource-modele-rapprochement-${provider.toLowerCase()}.xlsx`
      );
    } catch (err) {
      notify('error', `Échec du téléchargement du modèle : ${(err as Error).message}`);
    }
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setPreview(null);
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
      const mapped: ParsedStatementRow[] = [];

      for (const r of rawRows) {
        const lower: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r)) {
          lower[k.toLowerCase().trim()] = v;
        }
        const ref = String(
          lower.reference ?? lower.ref ?? lower['transaction id'] ?? lower.id_transaction ?? lower['référence'] ?? ''
        ).trim();
        const rawAmt = String(
          lower.montant_xof ?? lower.montant ?? lower.amount ?? lower.net ?? ''
        )
          .replace(/[^\d.-]/g, '');
        const amountXof = Math.round(Number(rawAmt));
        if (!ref || !Number.isFinite(amountXof) || amountXof <= 0) continue;

        mapped.push({
          statementRef: ref,
          statementDate: String(lower.date ?? lower.statement_date ?? '').trim().slice(0, 32),
          amountXof,
          orderReference: String(lower.commande ?? lower.order_reference ?? lower.order ?? '').trim(),
          note: String(lower.note ?? lower.libelle ?? lower.description ?? '').trim().slice(0, 200),
        });
      }

      if (mapped.length === 0) {
        notify('error', 'Aucune ligne valide trouvée (colonnes attendues : reference, montant_xof, date, commande).');
        return;
      }

      const res = await api.previewReconciliation({ provider, rows: mapped });
      setPreview({ summary: res.summary, rows: res.rows });
      const defaults: Record<string, boolean> = {};
      for (const row of res.rows) {
        if (!row.alreadyReconciled && (row.status === 'MATCHED' || row.status === 'DISCREPANCY')) {
          defaults[row.statementRef] = true;
        }
      }
      setSelectedRefs(defaults);
    } catch (err) {
      notify('error', (err as Error).message || 'Erreur lors de la lecture du relevé.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    const toConfirm = preview.rows.filter((r) => selectedRefs[r.statementRef] && !r.alreadyReconciled);
    if (toConfirm.length === 0) {
      notify('error', 'Sélectionnez au moins une ligne à rapprocher.');
      return;
    }
    setConfirming(true);
    try {
      const res = await api.confirmReconciliation({
        provider,
        rows: toConfirm.map((r) => ({
          statementRef: r.statementRef,
          statementDate: r.statementDate,
          amountXof: r.amountXof,
          orderReference: r.orderReference || r.matchedOrderReference || '',
          note: r.note,
        })),
      });
      notify(
        'success',
        `Rapprochement validé : ${res.reconciledCount} ligne(s) enregistrée(s)${res.skippedDuplicates ? `, ${res.skippedDuplicates} doublon(s) ignoré(s)` : ''}.`
      );
      setPreview(null);
      setSelectedRefs({});
      onConfirmed();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Rapprochement réel par import de relevé (aucune simulation)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Importez un fichier CSV ou Excel exporté depuis Wave, Orange Money, MTN MoMo, Moov Money ou votre banque pour pointer les encaissements réels.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadTemplate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Modèle Excel
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <select
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as ReconciliationProvider);
              setPreview(null);
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
          >
            {PROVIDER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>

          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 cursor-pointer whitespace-nowrap">
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            <span>Importer relevé (.csv / .xlsx)</span>
            <input
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
          </label>
        </div>

        {preview && (
          <div className="space-y-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-medium">
                <span className="text-slate-700">Total : {preview.summary.total}</span>
                <span className="text-emerald-700">Correspondances exactes : {preview.summary.matched}</span>
                <span className="text-amber-700">Écarts montant : {preview.summary.discrepancy}</span>
                <span className="text-red-700">Non rapprochés : {preview.summary.unmatched}</span>
                {preview.summary.duplicates > 0 && (
                  <span className="text-slate-500">Déjà pointés : {preview.summary.duplicates}</span>
                )}
              </div>
              <button
                type="button"
                disabled={confirming}
                onClick={handleConfirm}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
              >
                {confirming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Confirmer les lignes cochées
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="px-3 py-2 text-left">Choix</th>
                    <th className="px-3 py-2 text-left">Réf. relevé</th>
                    <th className="px-3 py-2 text-left">Commande</th>
                    <th className="px-3 py-2 text-right">Montant relevé</th>
                    <th className="px-3 py-2 text-right">Attendu</th>
                    <th className="px-3 py-2 text-right">Écart</th>
                    <th className="px-3 py-2 text-left">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.map((r) => (
                    <tr key={r.statementRef} className={r.alreadyReconciled ? 'opacity-50 bg-slate-50' : ''}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          disabled={r.alreadyReconciled}
                          checked={!!selectedRefs[r.statementRef]}
                          onChange={(e) =>
                            setSelectedRefs((prev) => ({ ...prev, [r.statementRef]: e.target.checked }))
                          }
                        />
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-slate-900">{r.statementRef}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">
                        {r.matchedOrderReference || r.orderReference || '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{formatXOF(r.amountXof)}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600">
                        {r.expectedAmountXof !== null ? formatXOF(r.expectedAmountXof) : '—'}
                      </td>
                      <td className={`px-3 py-2 text-right font-mono ${r.varianceXof === 0 ? 'text-slate-500' : 'text-red-700 font-semibold'}`}>
                        {formatXOF(r.varianceXof)}
                      </td>
                      <td className="px-3 py-2 font-medium">
                        {r.alreadyReconciled ? (
                          <span className="text-slate-500">Déjà pointé</span>
                        ) : r.status === 'MATCHED' ? (
                          <span className="text-emerald-700">Concordant</span>
                        ) : r.status === 'DISCREPANCY' ? (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <AlertTriangle className="w-3 h-3" /> Écart
                          </span>
                        ) : (
                          <span className="text-red-700">Introuvable</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <p className="text-sm font-semibold text-slate-900">Historique des rapprochements ({reconciliations.length})</p>
        </div>
        {reconciliations.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-slate-500">
            Aucun relevé rapproché pour le moment.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-2.5">Opérateur / Réf.</th>
                  <th className="text-left px-4 py-2.5">Commande</th>
                  <th className="text-right px-4 py-2.5">Montant</th>
                  <th className="text-right px-4 py-2.5">Écart</th>
                  <th className="text-left px-4 py-2.5">Statut</th>
                  <th className="text-right px-5 py-2.5">Validé le</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reconciliations.map((rec) => (
                  <tr key={rec.id}>
                    <td className="px-5 py-3">
                      <p className="font-mono text-xs font-semibold text-slate-900">{rec.statementRef}</p>
                      <p className="text-[11px] text-slate-500">{rec.provider}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{rec.orderReference || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono font-tabular text-slate-900">{formatXOF(rec.amountXof)}</td>
                    <td className={`px-4 py-3 text-right font-mono text-xs ${rec.varianceXof === 0 ? 'text-slate-500' : 'text-red-700'}`}>
                      {formatXOF(rec.varianceXof)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">
                      <span className={rec.status === 'MATCHED' ? 'text-emerald-700' : rec.status === 'DISCREPANCY' ? 'text-amber-700' : 'text-red-700'}>
                        {rec.status === 'MATCHED' ? 'Concordant' : rec.status === 'DISCREPANCY' ? 'Écart' : 'Non rapproché'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs text-slate-500">
                      {formatDateTime(rec.reconciledAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
