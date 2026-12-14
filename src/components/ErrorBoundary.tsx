import React from 'react';
import { FIRESTORE_PRICING_URL, FIRESTORE_UPGRADE_URL, isFirestoreQuotaError } from '../lib/firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isQuotaError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isQuotaError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error.message || 'Ocurrió un error inesperado en la aplicación.';
    let displayMessage = raw;
    let isQuota = isFirestoreQuotaError(raw);
    if (raw.startsWith('{') && raw.includes('"operationType"')) {
      try {
        const parsed = JSON.parse(raw) as { error?: string; path?: string };
        if (parsed.error) {
          isQuota = isQuota || isFirestoreQuotaError(parsed.error);
          displayMessage = parsed.path
            ? `${parsed.error} (${parsed.path})`
            : parsed.error;
        }
      } catch {
        // ignore JSON parse failure
      }
    }
    return {
      hasError: true,
      message: displayMessage,
      isQuotaError: isQuota,
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#121721] border border-white/10 rounded-xl p-6 space-y-4">
            <h2 className="text-xl font-semibold text-white">
              {this.state.isQuotaError
                ? 'Límite diario de cuota de Firestore alcanzado'
                : 'Algo salió mal'}
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              {this.state.isQuotaError
                ? 'Se alcanzó el límite diario gratuito de lecturas de Firestore (50,000 unidades/día en el plan Spark). La cuota se restablece automáticamente al día siguiente (medianoche hora del Pacífico) o puedes actualizar la base de datos desde Firebase Console.'
                : this.state.message}
            </p>
            {this.state.isQuotaError && (
              <div className="flex flex-wrap gap-2 text-xs">
                <a
                  href={FIRESTORE_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 bg-amber-600 hover:bg-amber-500 text-white font-medium rounded-lg transition-colors"
                >
                  Abrir base de datos en Firebase Console
                </a>
                <a
                  href={FIRESTORE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 bg-white/10 hover:bg-white/15 text-slate-200 font-medium rounded-lg transition-colors"
                >
                  Ver límites del plan Spark
                </a>
              </div>
            )}
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium rounded-lg transition-colors"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
