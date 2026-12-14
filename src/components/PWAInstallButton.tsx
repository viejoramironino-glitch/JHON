import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, Laptop, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

function toPublicShareUrl(rawUrl: string): string {
  return rawUrl.trim();
}

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'prominent' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedPublicUrl, setCopiedPublicUrl] = useState(false);

  const publicHref = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return toPublicShareUrl(window.location.href);
  }, []);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={
          variant === 'prominent'
            ? 'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer'
            : 'inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer'
        }
      >
        <Download className="w-3.5 h-3.5 text-emerald-300" />
        <span>Descargar App (PC / Móvil)</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-xl bg-[#121721] border border-white/10 p-6 space-y-4 text-left">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-emerald-400" />
                <h3 className="text-base font-semibold text-white">
                  Descargar e Instalar App (PC o Teléfono)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Instala GlobalVision TV directamente en tu computadora o celular sin depender de cuentas de desarrollo ni tiendas externas:
            </p>

            {publicHref && (
              <div className="p-3 rounded-lg bg-[#0A0D12] border border-emerald-500/30 space-y-1.5">
                <span className="text-[11px] font-medium text-emerald-300 block">
                  Enlace público directo (sin correo AI Studio):
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={publicHref}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#121721] border border-white/10 text-[11px] text-slate-200 font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(publicHref);
                      setCopiedPublicUrl(true);
                      window.setTimeout(() => setCopiedPublicUrl(false), 2200);
                    }}
                    className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedPublicUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedPublicUrl ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.08] space-y-1">
                <p className="font-semibold text-white flex items-center gap-1.5">
                  <Laptop className="w-3.5 h-3.5 text-cyan-400" />
                  En PC / Notebook (Windows o Mac)
                </p>
                <ol className="text-slate-300 space-y-1 list-decimal list-inside text-[11px]">
                  <li>Abre el enlace público en Google Chrome o Microsoft Edge.</li>
                  <li>Haz clic en el icono de instalar en la barra de direcciones (o Menú ⋮ → Instalar GlobalVision TV).</li>
                </ol>
              </div>

              <div className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.08] space-y-1">
                <p className="font-semibold text-white flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  {isIOS ? 'En iPhone / iPad (Safari)' : 'En Celular Android (Chrome) o iPhone (Safari)'}
                </p>
                {isIOS ? (
                  <ol className="text-slate-300 space-y-1 list-decimal list-inside text-[11px]">
                    <li>Abre el enlace público en Safari.</li>
                    <li>Toca el botón Compartir y elige &ldquo;Agregar a inicio&rdquo;.</li>
                  </ol>
                ) : (
                  <ol className="text-slate-300 space-y-1 list-decimal list-inside text-[11px]">
                    <li><strong>Android:</strong> abre el enlace en Chrome → Menú ⋮ → &ldquo;Instalar aplicación&rdquo; / &ldquo;Agregar a la pantalla principal&rdquo;.</li>
                    <li><strong>iPhone / iPad:</strong> abre el enlace en Safari → Compartir → &ldquo;Agregar a inicio&rdquo;.</li>
                  </ol>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white transition-colors cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5" />
      Sin conexión a internet — Mostrando datos en caché
    </div>
  );
};
