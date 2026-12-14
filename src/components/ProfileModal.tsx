import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Lock, LogOut, Mail, User, X } from 'lucide-react';
import { ApiError, api } from '../lib/api.ts';
import { PLAN_DEFINITIONS, type UserProfile } from '../types.ts';

interface ProfileModalProps {
  token: string;
  user: UserProfile;
  onUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  token,
  user,
  onUpdated,
  onLogout,
  onClose,
}) => {
  const [name, setName] = useState(user.name);
  const [recoveryEmail, setRecoveryEmail] = useState(user.recoveryEmail);
  const [adultPin, setAdultPin] = useState('');
  const [showAdultPin, setShowAdultPin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const res = await api.updateProfile(token, {
        name,
        recoveryEmail,
        adultPin: adultPin.trim() || undefined,
      });
      onUpdated(res.user);
      setAdultPin('');
      setSuccess('Perfil y correo de recuperación actualizados correctamente.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al guardar cambios.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md bg-[#121721] border border-white/10 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Mi Cuenta y Recuperación</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs text-slate-400 space-y-1 pb-3 border-b border-white/[0.08]">
          <p>
            Cuenta: <span className="text-slate-200 font-mono-tabular">{user.email}</span>
          </p>
          <p>
            Plan:{' '}
            <span className="text-white font-medium">
              {PLAN_DEFINITIONS[user.planTier || 'basico'].name}
            </span>
          </p>
          <p>
            Acceso:{' '}
            <span className="text-emerald-400 font-medium">
              {user.serviceEnabled ? 'Servicio Habilitado' : 'Pendiente'}
            </span>
            <span className="mx-2" aria-hidden="true">
              ·
            </span>
            <span>Adultos +18: {user.adultEnabled ? 'Habilitado' : 'Deshabilitado'}</span>
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
            {error}
          </div>
        )}
        {success && (
          <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
              <User className="w-3.5 h-3.5" />
              Nombre completo
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white focus:outline-none focus:border-rose-500"
            />
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
              <Mail className="w-3.5 h-3.5" />
              Correo de recuperación de contraseña
            </label>
            <input
              type="email"
              required
              value={recoveryEmail}
              onChange={(e) => setRecoveryEmail(e.target.value)}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white focus:outline-none focus:border-rose-500"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Los enlaces de recuperación del servidor se enviarán a esta dirección.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Lock className="w-3.5 h-3.5" />
                {user.hasPin
                  ? 'Cambiar clave +18 (4 dígitos)'
                  : 'Crear clave +18 (4 dígitos · opcional)'}
              </label>
              {user.hasPin && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setError('');
                    setSuccess('');
                    setSaving(true);
                    try {
                      const res = await api.updateProfile(token, { removeAdultPin: true });
                      onUpdated(res.user);
                      setAdultPin('');
                      setSuccess('Clave de 4 dígitos eliminada. Adultos +18 queda libre sin clave.');
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : 'Error al quitar clave.');
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="text-[11px] font-medium text-rose-400 hover:text-rose-300 underline cursor-pointer"
                >
                  Quitar clave (dejar libre)
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showAdultPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={4}
                pattern="\d{4}"
                value={adultPin}
                onChange={(e) => setAdultPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder={
                  user.hasPin
                    ? '•••• (dejar vacío para mantener)'
                    : 'Opcional · si no pones clave entras libre'
                }
                className="w-full min-h-[42px] pl-3.5 pr-11 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular focus:outline-none focus:border-rose-500"
              />
              <button
                type="button"
                onClick={() => setShowAdultPin((prev) => !prev)}
                aria-label={showAdultPin ? 'Ocultar clave' : 'Ver clave'}
                title={showAdultPin ? 'Ocultar clave' : 'Ver clave'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-white cursor-pointer"
              >
                {showAdultPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-500/30 bg-rose-600/10 hover:bg-rose-600/20 text-xs font-medium text-rose-300 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Cerrar sesión
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Guardando...' : 'Guardar Cambios'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
