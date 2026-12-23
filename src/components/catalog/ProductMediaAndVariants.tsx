import { useState, type FormEvent } from 'react';
import { ImagePlus, Plus, Trash2, Check } from 'lucide-react';
import { formatXOF, type Product } from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';
import { compressProductImage, type CompressedImageResult } from '../../lib/imageOptimizer.ts';

export function ProductMediaAndVariants({
  product,
  onRefresh,
  notify,
}: {
  product: Product;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  // Média compressé WebP/AVIF
  const [preview, setPreview] = useState<CompressedImageResult | null>(null);
  const [preferredFormat, setPreferredFormat] = useState<'image/webp' | 'image/avif'>('image/webp');
  const [imageAuthorized, setImageAuthorized] = useState(product.imageAuthorized);
  const [imageSource, setImageSource] = useState(product.imageSource || 'Studio BabiSource (autorisé)');
  const [uploading, setUploading] = useState(false);

  // Variantes normalisées
  const [addingVariant, setAddingVariant] = useState(false);
  const [varForm, setVarForm] = useState({
    label: '',
    skuSuffix: '',
    color: '',
    size: '',
    barcode: '',
    priceDeltaXof: 0,
  });

  const handleSelectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressProductImage(file, preferredFormat, 1200, 0.82);
      setPreview(compressed);
    } catch (err) {
      notify('error', (err as Error).message);
    }
    e.target.value = '';
  };

  const handleUploadImage = async () => {
    if (!preview) return;
    setUploading(true);
    try {
      const res = await api.uploadProductImage(product.id, {
        dataUrl: preview.dataUrl,
        imageAuthorized,
        imageSource: imageSource.trim() || 'Upload back-office compressé',
      });
      notify(
        'success',
        `Visuel enregistré (${preview.formatLabel} ${Math.round(res.sizeBytes / 1024)} Ko · ${
          res.storageProvider === 'supabase' ? 'Stockage en ligne' : 'stockage local'
        }).`
      );
      setPreview(null);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleSaveRightsOnly = async () => {
    try {
      await api.updateProduct(product.id, { imageAuthorized, imageSource });
      notify('success', 'Droits média mis à jour.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleAddVariant = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.addVariant(product.id, {
        label: varForm.label.trim(),
        skuSuffix: varForm.skuSuffix.trim().toUpperCase(),
        color: varForm.color.trim() || undefined,
        size: varForm.size.trim() || undefined,
        barcode: varForm.barcode.trim(),
        priceDeltaXof: Number(varForm.priceDeltaXof) || 0,
        isActive: true,
      });
      notify('success', 'Variante normalisée ajoutée.');
      setVarForm({ label: '', skuSuffix: '', color: '', size: '', barcode: '', priceDeltaXof: 0 });
      setAddingVariant(false);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleDeleteVariant = async (variantId: string) => {
    try {
      await api.deleteVariant(product.id, variantId);
      notify('success', 'Variante supprimée.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Gestion média autorisé + compression WebP/AVIF */}
      <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900">
              Média autorisé & compression WebP / AVIF
            </h3>
            <p className="text-[11px] text-slate-500">
              Redimensionnement max 1200px, upload vers Stockage en ligne (bucket <span className="font-mono">product-media</span>).
            </p>
          </div>
          <select
            value={preferredFormat}
            onChange={(e) => setPreferredFormat(e.target.value as 'image/webp' | 'image/avif')}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
          >
            <option value="image/webp">WebP (recommandé)</option>
            <option value="image/avif">AVIF (ultra-léger)</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="block text-slate-700">
            Source / preuve d’autorisation
            <input
              type="text"
              value={imageSource}
              onChange={(e) => setImageSource(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </label>
          <div className="flex flex-col justify-end gap-1.5">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={imageAuthorized}
                onChange={(e) => setImageAuthorized(e.target.checked)}
              />
              Image officiellement autorisée pour publication
            </label>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5 text-teal-700" />
                Choisir & compresser
                <input type="file" accept="image/*" onChange={handleSelectFile} className="hidden" />
              </label>
              <button
                type="button"
                onClick={handleSaveRightsOnly}
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                Enregistrer droits
              </button>
            </div>
          </div>
        </div>

        {preview && (
          <div className="p-3 bg-white border border-teal-200 rounded-md flex flex-col sm:flex-row sm:items-center gap-3">
            <img
              src={preview.dataUrl}
              alt="Aperçu compressé"
              className="w-16 h-16 object-cover rounded border border-slate-200 shrink-0"
            />
            <div className="flex-1 text-xs space-y-0.5">
              <p className="font-medium text-slate-900">
                Prêt : {preview.formatLabel} ({preview.width}×{preview.height} px)
              </p>
              <p className="font-mono text-[11px] text-slate-600">
                {Math.round(preview.originalBytes / 1024)} Ko →{' '}
                <strong className="text-teal-700">{Math.round(preview.compressedBytes / 1024)} Ko</strong>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={uploading}
                onClick={handleUploadImage}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {uploading ? 'Envoi...' : 'Publier le média'}
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-2 py-1.5 rounded border border-slate-300 text-xs text-slate-600 hover:bg-slate-50"
              >
                Annuler
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Variantes normalisées */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Variantes normalisées ({product.variants.length})
            </h3>
            <p className="text-xs text-slate-500">
              Suffixes SKU uniques, attributs taille/couleur, code-barres et ajustement prix.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddingVariant((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter variante
          </button>
        </div>

        {addingVariant && (
          <form onSubmit={handleAddVariant} className="p-3 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-2 sm:grid-cols-3 gap-2">
            <input
              required
              type="text"
              placeholder="Libellé (ex: Noir · 43)"
              value={varForm.label}
              onChange={(e) => setVarForm({ ...varForm, label: e.target.value })}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              required
              type="text"
              placeholder="Suffixe SKU (ex: BLK43)"
              value={varForm.skuSuffix}
              onChange={(e) => setVarForm({ ...varForm, skuSuffix: e.target.value.toUpperCase() })}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="text"
              placeholder="Couleur"
              value={varForm.color}
              onChange={(e) => setVarForm({ ...varForm, color: e.target.value })}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              placeholder="Taille / Pointure"
              value={varForm.size}
              onChange={(e) => setVarForm({ ...varForm, size: e.target.value })}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              placeholder="Écart prix XOF (0)"
              value={varForm.priceDeltaXof}
              onChange={(e) => setVarForm({ ...varForm, priceDeltaXof: Number(e.target.value) })}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
            />
            <button
              type="submit"
              className="rounded bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 px-3 py-1.5"
            >
              Enregistrer
            </button>
          </form>
        )}

        <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
          {product.variants.map((v) => (
            <div key={v.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <p className="font-medium text-slate-900">{v.label}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  {product.sku}-{v.skuSuffix}
                  {v.color ? ` · ${v.color}` : ''}
                  {v.size ? ` · T.${v.size}` : ''}
                  {v.priceDeltaXof ? ` · ${v.priceDeltaXof > 0 ? '+' : ''}${formatXOF(v.priceDeltaXof)}` : ''}
                </p>
              </div>
              {product.variants.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleDeleteVariant(v.id)}
                  className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                  title="Supprimer cette variante"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
