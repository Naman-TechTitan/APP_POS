import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Loader2, SlidersHorizontal } from 'lucide-react';
import {
  BUSINESS_TYPE_DEFINITIONS,
  getBusinessTypeDefinition,
  getDefaultModules,
  MODULE_CATALOG,
  STOCK_ONLY_MODULES,
  type AppModuleKey,
  type BusinessTypeKey,
} from '../config/businessConfig';
import { authFetch } from '../lib/firebase';
import type { StoreSettings } from '../types';

interface BusinessConfigSettingsCardProps {
  settings: StoreSettings;
  isOwner: boolean;
  onUpdated: () => Promise<void> | void;
}

export function BusinessConfigSettingsCard({
  settings,
  isOwner,
  onUpdated,
}: BusinessConfigSettingsCardProps) {
  const initialType = (settings.businessType || 'general_retail') as BusinessTypeKey;
  const initialInventory = settings.inventoryEnabled !== false;
  const initialModules = useMemo<AppModuleKey[]>(() => {
    if (Array.isArray(settings.enabledModules) && settings.enabledModules.length > 0) {
      return settings.enabledModules as AppModuleKey[];
    }
    return getDefaultModules(initialType, initialInventory);
  }, [settings.enabledModules, initialType, initialInventory]);

  const [businessType, setBusinessType] = useState<BusinessTypeKey>(initialType);
  const [inventoryEnabled, setInventoryEnabled] = useState<boolean>(initialInventory);
  const [enabledModules, setEnabledModules] = useState<AppModuleKey[]>(initialModules);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [confirmModeSwitch, setConfirmModeSwitch] = useState<null | 'to_billing_only' | 'to_stock'>(null);

  const selectedDef = getBusinessTypeDefinition(businessType);
  const dirty =
    businessType !== initialType ||
    inventoryEnabled !== initialInventory ||
    JSON.stringify([...enabledModules].sort()) !== JSON.stringify([...initialModules].sort());

  const handleBusinessTypeChange = (nextType: BusinessTypeKey) => {
    setBusinessType(nextType);
    setSavedMsg(null);
  };

  const applyInventoryToggle = (nextVal: boolean) => {
    setInventoryEnabled(nextVal);
    setEnabledModules((prev) => {
      const set = new Set<AppModuleKey>(prev);
      if (!nextVal) {
        STOCK_ONLY_MODULES.forEach((m) => set.delete(m));
      } else {
        set.add('inventory');
      }
      return Array.from(set);
    });
    setConfirmModeSwitch(null);
    setSavedMsg(null);
  };

  const handleToggleModule = (key: AppModuleKey) => {
    const meta = MODULE_CATALOG.find((m) => m.key === key);
    if (!meta || meta.locked) return;
    if (meta.requiresStock && !inventoryEnabled) return;
    setEnabledModules((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
    setSavedMsg(null);
  };

  const handleSave = async () => {
    if (!isOwner) return;
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await authFetch('/api/settings/business-config', {
        method: 'PATCH',
        body: JSON.stringify({
          businessType,
          inventoryEnabled,
          enabledModules,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to update business configuration.');
      }
      await onUpdated();
      setSavedMsg(
        inventoryEnabled !== initialInventory && inventoryEnabled
          ? 'Saved. Please reconcile stock quantities for items added during Billing Only mode.'
          : 'Business configuration saved.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-headline font-semibold text-sm text-slate-900 dark:text-white">
              Business Configuration
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Change your business type, switch between Billing Only and Stock Maintenance, or customize active modules.
            </p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] text-slate-500">Current Mode</div>
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            {selectedDef.shortLabel} · {inventoryEnabled ? 'Maintain Stock' : 'Billing Only'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div>
          <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
            Business Type
          </label>
          <select
            disabled={!isOwner}
            value={businessType}
            onChange={(e) => handleBusinessTypeChange(e.target.value as BusinessTypeKey)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
          >
            {BUSINESS_TYPE_DEFINITIONS.map((def) => (
              <option key={def.key} value={def.key}>
                {def.label}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-slate-500 mt-1">{selectedDef.description}</p>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 flex items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Inventory &amp; Stock Tracking
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {inventoryEnabled
                ? 'Active: deducts stock on every bill and shows low-stock alerts.'
                : 'Off (Billing Only): fast billing with zero stock checks or deductions.'}
            </p>
          </div>
          <button
            type="button"
            disabled={!isOwner}
            aria-pressed={inventoryEnabled}
            onClick={() => {
              if (!isOwner) return;
              setConfirmModeSwitch(inventoryEnabled ? 'to_billing_only' : 'to_stock');
            }}
            className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center shrink-0 ${
              inventoryEnabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
            } ${!isOwner ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
          >
            <span
              className={`w-4 h-4 rounded-full bg-white shadow transform transition-transform ${
                inventoryEnabled ? 'translate-x-[22px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Optional Modules */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Workspace Modules
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {MODULE_CATALOG.map((m) => {
            const active = enabledModules.includes(m.key);
            const disabled = !isOwner || Boolean(m.locked) || (Boolean(m.requiresStock) && !inventoryEnabled);
            return (
              <button
                key={m.key}
                type="button"
                disabled={disabled}
                onClick={() => handleToggleModule(m.key)}
                className={`text-left rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? 'border-blue-500/50 bg-blue-50/50 dark:bg-blue-500/10 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:border-slate-300 dark:hover:border-slate-700'}`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{m.label}</div>
                  {m.requiresStock && !inventoryEnabled && (
                    <div className="text-[10px] text-slate-400">Requires stock tracking</div>
                  )}
                </div>
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {savedMsg}
        </div>
      )}

      {isOwner && (
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Business Configuration
          </button>
        </div>
      )}

      {/* Confirmation Dialog for switching Stock Maintenance <-> Billing Only */}
      {confirmModeSwitch && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirmModeSwitch(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-headline text-base font-bold text-slate-900 dark:text-white">
                  {confirmModeSwitch === 'to_billing_only'
                    ? 'Switch to Billing Only mode?'
                    : 'Enable Stock Maintenance mode?'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {confirmModeSwitch === 'to_billing_only'
                    ? 'Stock deduction, stock validation, purchases, and low-stock alerts will stop immediately. Your existing stock records and movement history will be safely preserved in PostgreSQL and never deleted.'
                    : 'Inventory tracking, purchases, and automatic stock deduction will resume. Please review and reconcile stock quantities for any products added or sold while in Billing Only mode.'}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModeSwitch(null)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => applyInventoryToggle(confirmModeSwitch === 'to_stock')}
                className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                {confirmModeSwitch === 'to_billing_only' ? 'Switch to Billing Only' : 'Enable Stock Tracking'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
