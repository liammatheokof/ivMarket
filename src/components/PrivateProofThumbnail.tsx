import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { api } from '../lib/api.ts';
import { Modal } from './ModalDrawer.tsx';

interface PrivateProofThumbnailProps {
  url: string;
  alt: string;
  borderClassName?: string;
}

function isSafeExternalImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function PrivateProofThumbnail({
  url,
  alt,
  borderClassName = 'border-slate-300',
}: PrivateProofThumbnailProps) {
  const isPrivateRoute = url.startsWith('/api/v1/proofs/') || url.startsWith('/uploads/proofs/');
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!isPrivateRoute) return;
    let active = true;
    let created: string | null = null;
    setError(false);
    setObjectUrl(null);

    api
      .fetchProofBlob(url)
      .then((blob) => {
        if (!active) return;
        created = URL.createObjectURL(blob);
        setObjectUrl(created);
      })
      .catch(() => {
        if (active) setError(true);
      });

    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [isPrivateRoute, url]);

  const resolvedSrc = isPrivateRoute ? objectUrl : isSafeExternalImageUrl(url) ? url : null;

  if (error || (!isPrivateRoute && !resolvedSrc)) {
    return (
      <div
        className={`w-12 h-12 rounded border ${borderClassName} bg-slate-100 text-slate-400 flex items-center justify-center shrink-0`}
        title="Justificatif indisponible"
      >
        <ImageOff className="w-4 h-4" />
      </div>
    );
  }

  if (!resolvedSrc) {
    return (
      <div
        className={`w-12 h-12 rounded border ${borderClassName} bg-slate-100 animate-pulse shrink-0`}
        aria-label={alt}
      />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="shrink-0 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
        title={`Voir : ${alt}`}
      >
        <img
          src={resolvedSrc}
          alt={alt}
          className={`w-12 h-12 rounded object-cover border ${borderClassName}`}
        />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={alt}>
        <div className="flex justify-center bg-slate-50 rounded-md p-2 border border-slate-200">
          <img
            src={resolvedSrc}
            alt={alt}
            className="max-h-[70vh] w-auto rounded object-contain"
          />
        </div>
      </Modal>
    </>
  );
}
