import { useEffect, useState } from 'react';
import { Check, Layers, Loader2, Plus, Trash2 } from 'lucide-react';
import { INDUSTRY_TEMPLATES, type CustomFieldDataType } from '../config/industries';
import { authFetch } from '../lib/firebase';

interface AttributeDef {
  id: number;
  key: string;
  label: string;
  dataType: CustomFieldDataType;
  optionsJson: string[];
  unit: string;
  isFilterable: boolean;
  isVariantAxis: boolean;
  isSystem: boolean;
}

const DATA_TYPES: Array<{ value: CustomFieldDataType; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'multi_select', label: 'Multi-select' },
  { value: 'date', label: 'Date' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'measurement', label: 'Measurement' },
  { value: 'image', label: 'Image URL' },
];

export function IndustrySettingsPanel({
  canEdit,
  onUpdated,
}: {
  canEdit: boolean;
  onUpdated?: () => void;
}) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>(['general_retail']);
  const [customLabel, setCustomLabel] = useState('');
  const [attributes, setAttributes] = useState<AttributeDef[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // New custom field form
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<CustomFieldDataType>('text');
  const [newOptions, setNewOptions] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [newFilterable, setNewFilterable] = useState(true);
  const [newVariantAxis, setNewVariantAxis] = useState(false);
  const [addingField, setAddingField] = useState(false);

  const loadProfile = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/industry/profile');
      if (!res.ok) return;
      const json = await res.json();
      setSelectedKeys(Array.isArray(json.industryKeys) && json.industryKeys.length > 0 ? json.industryKeys : ['general_retail']);
      setCustomLabel(json.customLabel || '');
      setAttributes(Array.isArray(json.attributes) ? json.attributes : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProfile();
  }, []);

  const toggleIndustry = (key: string) => {
    if (!canEdit) return;
    setSelectedKeys((prev) => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  };

  const handleSaveIndustries = async () => {
    setErrMsg(null);
    setSavedMsg(null);
    setSaving(true);
    try {
      const res = await authFetch('/api/industry/profile', {
        method: 'PUT',
        body: JSON.stringify({ industryKeys: selectedKeys, customLabel: customLabel.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrMsg(json?.error || 'Could not save business type.');
        return;
      }
      setSavedMsg('Business type updated without affecting existing records.');
      await loadProfile();
      onUpdated?.();
      setTimeout(() => setSavedMsg(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleAddField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setErrMsg(null);
    setAddingField(true);
    try {
      const res = await authFetch('/api/industry/attributes', {
        method: 'POST',
        body: JSON.stringify({
          label: newLabel.trim(),
          dataType: newType,
          options:
            newType === 'dropdown' || newType === 'multi_select'
              ? newOptions
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
              : [],
          unit: newType === 'measurement' ? newUnit.trim() : '',
          isFilterable: newFilterable,
          isVariantAxis: newVariantAxis,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrMsg(json?.error || 'Failed to add custom field.');
        return;
      }
      setNewLabel('');
      setNewOptions('');
      setNewUnit('');
      setNewVariantAxis(false);
      await loadProfile();
      onUpdated?.();
    } finally {
      setAddingField(false);
    }
  };

  const handleDeleteField = async (id: number) => {
    const res = await authFetch(`/api/industry/attributes/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadProfile();
      onUpdated?.();
    }
  };

  return (
    <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white leading-tight">
              Business Type &amp; Custom Product Fields
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Select one or more industries. Changing business type adapts POS &amp; catalog fields without losing existing data.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSaveIndustries()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            Save Business Type
          </button>
        )}
      </div>

      {errMsg && (
        <div className="text-xs px-3 py-2 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400">
          {errMsg}
        </div>
      )}
      {savedMsg && (
        <div className="text-xs px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400">
          {savedMsg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading industry settings...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {INDUSTRY_TEMPLATES.map((tpl) => {
              const active = selectedKeys.includes(tpl.key);
              return (
                <button
                  key={tpl.key}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleIndustry(tpl.key)}
                  className={`text-left px-2.5 py-2 rounded-lg border text-xs transition-colors cursor-pointer disabled:cursor-default ${
                    active
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">{tpl.shortLabel}</span>
                    {active && <Check className="w-3 h-3 shrink-0" />}
                  </div>
                  <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {tpl.label}
                  </div>
                </button>
              );
            })}
          </div>

          {selectedKeys.includes('custom') && (
            <div className="max-w-xs">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Custom Business Type Name</label>
              <input
                type="text"
                disabled={!canEdit}
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="e.g. Stationery, Gift Shop, Agro"
                className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
              />
            </div>
          )}

          {/* Custom Product Fields Manager */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Active Product Fields ({attributes.length})
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {attributes.map((a) => (
                <div
                  key={a.id}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-[11px]"
                >
                  <span className="font-medium text-slate-800 dark:text-slate-200">{a.label}</span>
                  <span className="text-slate-400">({a.dataType}{a.unit ? `·${a.unit}` : ''})</span>
                  {canEdit && !a.isSystem && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteField(a.id)}
                      className="text-slate-400 hover:text-red-500 cursor-pointer"
                      title="Delete custom field"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {canEdit && (
              <form onSubmit={(e) => void handleAddField(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end pt-1">
                <div className="sm:col-span-3">
                  <label className="text-[11px] text-slate-500">New Field Label</label>
                  <input
                    type="text"
                    required
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="e.g. Shade, Expiry, Fit"
                    className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] text-slate-500">Type</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as CustomFieldDataType)}
                    className="mt-0.5 w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
                  >
                    {DATA_TYPES.map((dt) => (
                      <option key={dt.value} value={dt.value}>
                        {dt.label}
                      </option>
                    ))}
                  </select>
                </div>
                {(newType === 'dropdown' || newType === 'multi_select') && (
                  <div className="sm:col-span-3">
                    <label className="text-[11px] text-slate-500">Options (comma-separated)</label>
                    <input
                      type="text"
                      value={newOptions}
                      onChange={(e) => setNewOptions(e.target.value)}
                      placeholder="S, M, L, XL"
                      className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
                    />
                  </div>
                )}
                {newType === 'measurement' && (
                  <div className="sm:col-span-2">
                    <label className="text-[11px] text-slate-500">Unit</label>
                    <input
                      type="text"
                      value={newUnit}
                      onChange={(e) => setNewUnit(e.target.value)}
                      placeholder="cm, kg, ml"
                      className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
                    />
                  </div>
                )}
                <div className="sm:col-span-2 flex items-center gap-3 h-8 text-[11px]">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={newFilterable} onChange={(e) => setNewFilterable(e.target.checked)} />
                    Filter
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={newVariantAxis} onChange={(e) => setNewVariantAxis(e.target.checked)} />
                    Variant
                  </label>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={addingField}
                    className="w-full h-8 inline-flex items-center justify-center gap-1 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {addingField ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    Add Field
                  </button>
                </div>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  );
}
