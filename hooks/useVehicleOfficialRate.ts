import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { vehicleFinance } from '@/services/vehicleFinanceService';
import { createRequestGate, vehicleError } from '@/utils/vehicleProfiles';
import { FinancialDraft, validateOfficialRate } from '@/utils/vehicleFinance';


export interface OfficialRateState {
  rate: string | null;
  publicationDate: string | null;
  providerUpdatedAt: string | null;
  fetchedAt: string | null;
  loading: boolean;
  error: string;
  refresh: () => void;
  markTouched: () => void;
}

function rateError(cause: unknown): string {
  const response = (cause as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  if (response?.status === 503) {
    return typeof response.data?.detail === 'string'
      ? response.data.detail
      : 'No se pudo obtener la tasa oficial del BCV. Intente nuevamente.';
  }
  return vehicleError(cause);
}

export function useVehicleOfficialRate(
  parent: number,
  draft: FinancialDraft,
  onChange: (draft: FinancialDraft) => void,
  enabled: boolean,
): OfficialRateState {
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<{ rate: string; publicationDate: string; providerUpdatedAt: string; fetchedAt: string } | null>(null);
  const [focusGen, setFocusGen] = useState(0);

  const touched = useRef(false);
  const autoFilled = useRef(false);
  const previousMode = useRef(draft.mode);
  const refreshToken = useRef(0);
  const gate = useMemo(createRequestGate, []);
  const active = useRef(false);

  const apply = useCallback((rate: string, publicationDate: string, providerUpdatedAt: string, fetchedAt: string, token: number) => {
    if (!active.current) return;
    if (!enabled) return;
    if (token !== refreshToken.current) return;
    if (touched.current) return;
    const current = latestDraft.current;
    if (current.mode === 'no_cost') return;
    onChange({ ...current, ves_per_usd: rate });
    setMeta({ rate, publicationDate, providerUpdatedAt, fetchedAt });
  }, [onChange, enabled]);

  const fetchRate = useCallback(async (token: number) => {
    const request = gate.begin();
    if (!request) return;
    setLoading(true);
    setError('');
    try {
      const result = await api.officialUsd(request.signal);
      if (!request.isCurrent() || !active.current) return;
      const validated = validateOfficialRate(result);
      apply(validated.rate, validated.publication_date, validated.provider_updated_at, validated.fetched_at, token);
    } catch (cause) {
      if (!request.isCurrent() || !active.current) return;
      setError(rateError(cause));
      if (token === refreshToken.current) autoFilled.current = false;
    } finally {
      if (request.isCurrent() && active.current) setLoading(false);
      request.finish();
    }
  }, [api, apply, gate]);

  useEffect(() => {
    if (previousMode.current !== draft.mode) {
      previousMode.current = draft.mode;
      gate.cancel();
      touched.current = false;
      autoFilled.current = false;
      refreshToken.current = 0;
    }
    if (!active.current || !enabled) {
      gate.cancel();
      autoFilled.current = false;
      return;
    }
    if (draft.mode === 'no_cost') {
      gate.cancel();
      return;
    }
    if (
      (draft.mode === 'new_expense' || draft.mode === 'existing_expense') &&
      !draft.ves_per_usd &&
      !touched.current &&
      !autoFilled.current
    ) {
      autoFilled.current = true;
      void fetchRate(refreshToken.current).catch(() => {});
    }
  }, [enabled, draft.mode, draft.ves_per_usd, focusGen, fetchRate, gate]);

  useFocusEffect(useCallback(() => {
    active.current = true;
    autoFilled.current = false;
    setFocusGen(g => g + 1);
    return () => {
      active.current = false;
      gate.cancel();
    };
  }, [gate]));

  const refresh = useCallback(() => {
    if (!active.current || !enabled) return;
    const token = ++refreshToken.current;
    gate.cancel();
    touched.current = false;
    void fetchRate(token).catch(() => {});
  }, [fetchRate, enabled, gate]);

  const markTouched = useCallback(() => {
    touched.current = true;
  }, []);

  return {
    rate: meta?.rate ?? null,
    publicationDate: meta?.publicationDate ?? null,
    providerUpdatedAt: meta?.providerUpdatedAt ?? null,
    fetchedAt: meta?.fetchedAt ?? null,
    loading,
    error,
    refresh,
    markTouched,
  };
}
