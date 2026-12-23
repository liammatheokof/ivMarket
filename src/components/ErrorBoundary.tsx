import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  /** Titre contextuel affiché dans l'écran d'erreur (ex : « Boutique publique »). */
  label?: string;
  /** Rendu de substitution — sinon un écran d'erreur autonome est affiché. */
  fallback?: (reset: () => void) => ReactNode;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Error boundary React — §21 du PROMPT_MASTER : aucune page ne doit produire
 * une interface cassée lorsqu'un rendu échoue. Capture les erreurs de rendu
 * des vues lazy (boutique, back-office, portails) et affiche un écran de
 * secours avec action de réinitialisation, au lieu d'un écran blanc.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Erreur inattendue.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Les logs serveur (logging JSON structuré) ne voient pas le navigateur :
    // on journalise côté client pour le diagnostic (onglet console / outil APM).
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    if (this.props.fallback) {
      return this.props.fallback(this.reset);
    }
    return (
      <div className="min-h-screen bg-[#F6F7F8] dark:bg-neutral-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-900 rounded-xl p-6 space-y-3">
          <p className="text-sm font-semibold text-red-700 dark:text-red-400">
            Une erreur est survenue{this.props.label ? ` — ${this.props.label}` : ''}
          </p>
          <p className="text-xs text-slate-600 dark:text-neutral-400 break-words">{this.state.message}</p>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={this.reset}
              className="px-4 py-2 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-500"
            >
              Réessayer
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-md border border-slate-300 dark:border-neutral-700 text-xs font-medium text-slate-700 dark:text-neutral-300 hover:bg-slate-50 dark:hover:bg-neutral-800"
            >
              Recharger la page
            </button>
          </div>
        </div>
      </div>
    );
  }
}

/** Écran « page introuvable » (404) pour les routes boutique inconnues. */
export function NotFoundView({ onNavigateHome }: { onNavigateHome: () => void }) {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 p-8 text-center">
      <p className="text-5xl font-bold text-slate-900 dark:text-white">404</p>
      <p className="text-sm font-medium text-slate-700 dark:text-neutral-300">
        Cette page n'existe pas ou a été déplacée.
      </p>
      <p className="text-xs text-slate-500 dark:text-neutral-500 max-w-sm">
        Le produit ou la page que vous cherchez n'est plus disponible. Retournez à la boutique pour
        poursuivre vos achats.
      </p>
      <button
        type="button"
        onClick={onNavigateHome}
        className="px-5 py-2.5 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-500"
      >
        Retour à la boutique
      </button>
    </div>
  );
}
