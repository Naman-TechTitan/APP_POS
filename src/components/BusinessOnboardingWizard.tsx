import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Cake,
  Check,
  Gift,
  Loader2,
  LogOut,
  PackageCheck,
  ReceiptText,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  Utensils,
} from 'lucide-react';
import {
  BUSINESS_TYPE_DEFINITIONS,
  getBusinessTypeDefinition,
  getDefaultModules,
  MODULE_CATALOG,
  type BusinessTypeDefinition,
  type BusinessTypeKey,
} from '../config/businessConfig';

interface BusinessOnboardingWizardProps {
  businessName: string;
  onComplete: (payload: {
    businessType: BusinessTypeKey;
    inventoryEnabled: boolean;
    enabledModules: string[];
  }) => Promise<void>;
  onSignOut: () => void;
}

function BusinessIcon({ icon, className }: { icon: BusinessTypeDefinition['icon']; className?: string }) {
  switch (icon) {
    case 'utensils':
      return <Utensils className={className} />;
    case 'shopping-bag':
      return <ShoppingBag className={className} />;
    case 'gift':
      return <Gift className={className} />;
    case 'store':
      return <Store className={className} />;
    case 'shirt':
      return <Shirt className={className} />;
    case 'shopping-cart':
      return <ShoppingCart className={className} />;
    case 'cake':
      return <Cake className={className} />;
    case 'boxes':
      return <Boxes className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

export function BusinessOnboardingWizard({
  businessName,
  onComplete,
  onSignOut,
}: BusinessOnboardingWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [businessType, setBusinessType] = useState<BusinessTypeKey | null>(null);
  const [inventoryEnabled, setInventoryEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedDef = useMemo(
    () => (businessType ? getBusinessTypeDefinition(businessType) : null),
    [businessType]
  );

  const resolvedModules = useMemo(() => {
    if (!businessType || inventoryEnabled === null) return [];
    return getDefaultModules(businessType, inventoryEnabled);
  }, [businessType, inventoryEnabled]);

  const enabledItems = useMemo(
    () => MODULE_CATALOG.filter((m) => resolvedModules.includes(m.key)),
    [resolvedModules]
  );

  const hiddenItems = useMemo(
    () => MODULE_CATALOG.filter((m) => !resolvedModules.includes(m.key)),
    [resolvedModules]
  );

  const handleSelectBusiness = (def: BusinessTypeDefinition) => {
    setBusinessType(def.key);
    if (inventoryEnabled === null) {
      setInventoryEnabled(def.recommendedInventory);
    }
    setError(null);
  };

  const handleLaunch = async () => {
    if (!businessType || inventoryEnabled === null) return;
    setSaving(true);
    setError(null);
    try {
      await onComplete({
        businessType,
        inventoryEnabled,
        enabledModules: resolvedModules,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your setup. Please try again.');
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9] flex flex-col">
      {/* Compact top bar */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 sm:px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white flex items-center justify-center font-headline font-bold text-sm">
            SB
          </div>
          <div className="leading-tight">
            <div className="font-headline text-sm font-bold text-slate-900 dark:text-white">SmartBill Setup</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
              {businessName || 'New Business Workspace'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign out
        </button>
      </header>

      <main className="flex-1 flex items-start justify-center px-4 py-6 sm:py-10">
        <div className="w-full max-w-4xl space-y-6">
          {/* Progress indicator */}
          <div className="flex items-center justify-between gap-3">
            {[
              { n: 1 as const, label: 'Business Type' },
              { n: 2 as const, label: 'Stock Option' },
              { n: 3 as const, label: 'Review & Launch' },
            ].map((s, idx) => {
              const active = step === s.n;
              const done = step > s.n;
              return (
                <div key={s.n} className="flex items-center flex-1 last:flex-none">
                  <button
                    type="button"
                    disabled={s.n > step}
                    onClick={() => setStep(s.n)}
                    className={`flex items-center gap-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'text-blue-600 dark:text-blue-400'
                        : done
                          ? 'text-slate-800 dark:text-slate-200 cursor-pointer'
                          : 'text-slate-400 dark:text-slate-600 cursor-default'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold border ${
                        done
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : active
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-700 text-slate-400'
                      }`}
                    >
                      {done ? <Check className="w-3.5 h-3.5" /> : s.n}
                    </span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </button>
                  {idx < 2 && (
                    <div
                      className={`flex-1 h-px mx-3 ${
                        step > s.n ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Step 1 — Business Type */}
          {step === 1 && (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-7 space-y-5">
              <div className="space-y-1">
                <h1 className="font-headline text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  What type of business do you run?
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  We will automatically set up the menus, billing screen, and product fields your shop needs.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {BUSINESS_TYPE_DEFINITIONS.map((def) => {
                  const selected = businessType === def.key;
                  return (
                    <button
                      key={def.key}
                      type="button"
                      onClick={() => handleSelectBusiness(def)}
                      className={`text-left rounded-xl border p-4 transition-all cursor-pointer flex flex-col gap-2.5 ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-500/10 ring-1 ring-blue-600'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#111827]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                            selected
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <BusinessIcon icon={def.icon} className="w-4 h-4" />
                        </div>
                        {selected && (
                          <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">{def.label}</div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          {def.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={!businessType}
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Continue
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </section>
          )}

          {/* Step 2 — Stock / Inventory Option */}
          {step === 2 && selectedDef && (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-7 space-y-5">
              <div className="space-y-1">
                <h1 className="font-headline text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Do you want to track stock quantity?
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  Selected: <span className="font-semibold text-slate-800 dark:text-slate-200">{selectedDef.label}</span>. You can switch this mode anytime in Settings without losing data.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setInventoryEnabled(false)}
                  className={`text-left rounded-xl border p-5 transition-all cursor-pointer space-y-3 ${
                    inventoryEnabled === false
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-500/10 ring-1 ring-blue-600'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                        inventoryEnabled === false
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <ReceiptText className="w-5 h-5" />
                    </div>
                    {!selectedDef.recommendedInventory && (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        Recommended for {selectedDef.shortLabel}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-base font-bold text-slate-900 dark:text-white">No, Billing Only</div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Best when you just want fast, simple billing without counting stock every day.
                    </p>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 pt-1">
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      No opening stock or quantity required
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Never blocked by &ldquo;Out of Stock&rdquo; warnings
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Clean {selectedDef.catalogNavLabel.toLowerCase()}, bills, customers &amp; sales summary
                    </li>
                  </ul>
                </button>

                <button
                  type="button"
                  onClick={() => setInventoryEnabled(true)}
                  className={`text-left rounded-xl border p-5 transition-all cursor-pointer space-y-3 ${
                    inventoryEnabled === true
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-500/10 ring-1 ring-blue-600'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                        inventoryEnabled === true
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <PackageCheck className="w-5 h-5" />
                    </div>
                    {selectedDef.recommendedInventory && (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        Recommended for {selectedDef.shortLabel}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-base font-bold text-slate-900 dark:text-white">Yes, Maintain Stock</div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Track available quantities, supplier purchases, stock movements, and low-stock alerts.
                    </p>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 pt-1">
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Automatic stock deduction on every bill
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Purchase orders, suppliers &amp; stock valuation
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Low-stock alerts &amp; full movement history
                    </li>
                  </ul>
                </button>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={inventoryEnabled === null}
                  onClick={() => setStep(3)}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Review Setup
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </section>
          )}

          {/* Step 3 — Auto-Configure & Launch */}
          {step === 3 && selectedDef && inventoryEnabled !== null && (
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="font-headline text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                    Your SmartBill workspace is ready
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                    Review what we configured for <span className="font-semibold text-slate-800 dark:text-slate-200">{businessName}</span>.
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">Configuration</div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {selectedDef.label} · {inventoryEnabled ? 'Maintain Stock' : 'Billing Only'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Enabled in your workspace ({enabledItems.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {enabledItems.map((item) => (
                      <div key={item.key} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Hidden to keep it simple ({hiddenItems.length})
                  </div>
                  {hiddenItems.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Full billing and stock inventory tools are enabled.
                    </p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-slate-500 dark:text-slate-400">
                      {hiddenItems.map((item) => (
                        <li key={item.key} className="flex items-center gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 shrink-0" />
                          <span>{item.label}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                    You can enable or disable any module later under Settings → Business Configuration.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleLaunch()}
                  className="inline-flex items-center gap-2 h-10 px-6 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {saving ? 'Configuring workspace...' : 'Launch SmartBill'}
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
