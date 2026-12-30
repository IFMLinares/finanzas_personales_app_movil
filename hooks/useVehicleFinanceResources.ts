import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { vehicleFinance } from '@/services/vehicleFinanceService';
import { createRequestGate, vehicleError } from '@/utils/vehicleProfiles';
import { ExpenseOption, FinanceResources, linkableExpense } from '@/utils/vehicleFinance';

export interface FinanceResourcesController {
  parent: number;
  resources: FinanceResources;
  loading: boolean;
  error: string;
  next: string | null;
  loadExpenses: () => void;
  loadMore: () => void;
  retry: () => void;
  refreshResources: () => Promise<FinanceResources>;
  cancel: () => void;
  includeExpense: (expense: ExpenseOption) => void;
}

export function useVehicleFinanceResources(parent: number, enabled: boolean): FinanceResourcesController {
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const [resources, setResources] = useState<FinanceResources>({ accounts: [], categories: [], expenses: [] });
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const gate = useMemo(createRequestGate, []);
  const active = useRef(false);
  const initialized = useRef(false);
  const expensesLoaded = useRef(false);
  const seen = useRef(new Set<string>());
  const pendingExpense = useRef<ExpenseOption | null>(null);

  const publish = useCallback((value: FinanceResources) => {
    setResources(previous => {
      // If there's a pending expense that can now be linked, merge it
      const pending = pendingExpense.current;
      if (pending && !value.expenses?.some(e => e.id === pending.id)) {
        if (linkableExpense(pending, value)) {
          return { ...value, expenses: [...(value.expenses || []), pending] };
        }
      }
      return value;
    });
  }, []);

  const refresh = useCallback(() => {
    gate.cancel();
    if (!active.current || !enabled) return;
    const request = gate.begin();
    if (!request) return;
    expensesLoaded.current = false;
    seen.current.clear();
    setLoading(true);
    setError('');
    setNext(null);
    setResources({ accounts: [], categories: [], expenses: [] });
    api.resources(request.signal)
      .then(owned => {
        if (!request.isCurrent() || !active.current) return;
        publish(owned);
      })
      .catch(cause => {
        if (!request.isCurrent() || !active.current) return;
        setError(vehicleError(cause));
      })
      .finally(() => {
        if (request.isCurrent() && active.current) setLoading(false);
        request.finish();
      });
  }, [api, enabled, gate, publish]);

  const loadMore = useCallback(() => {
    if (!next || seen.current.has(next)) return;
    const request = gate.begin();
    if (!request) return;
    const path = next;
    setLoading(true);
    setError('');
    const currentResources = resources;
    api.expenses(currentResources, path, request.signal)
      .then(page => {
        if (!request.isCurrent() || !active.current) return;
        seen.current.add(path);
        const merged = [...new Map([...(currentResources.expenses || []), ...page.results].map(item => [item.id, item])).values()];
        publish({ ...currentResources, expenses: merged });
        setNext(page.next && !seen.current.has(page.next) ? page.next : null);
      })
      .catch(cause => {
        if (!request.isCurrent() || !active.current) return;
        setError(vehicleError(cause));
      })
      .finally(() => {
        if (request.isCurrent() && active.current) setLoading(false);
        request.finish();
      });
  }, [api, gate, publish, resources, next]);

  const loadExpenses = useCallback(() => {
    if (expensesLoaded.current) return;
    gate.cancel();
    if (!active.current || !enabled) return;
    const request = gate.begin();
    if (!request) return;
    setLoading(true);
    setError('');
    let currentResources = resources;
    const load = async () => {
      if (!currentResources.accounts.length || !currentResources.categories.length) {
        currentResources = await api.resources(request.signal);
        if (!request.isCurrent() || !active.current) return;
        publish(currentResources);
      }
      const page = await api.expenses(currentResources, undefined, request.signal);
      if (!request.isCurrent() || !active.current) return;
      const merged = [...new Map([...(currentResources.expenses || []), ...page.results].map(item => [item.id, item])).values()];
      publish({ ...currentResources, expenses: merged });
      setNext(page.next && !seen.current.has(page.next) ? page.next : null);
      expensesLoaded.current = true;
    };
    load()
      .catch(cause => {
        if (!request.isCurrent() || !active.current) return;
        setError(vehicleError(cause));
        expensesLoaded.current = false;
      })
      .finally(() => {
        if (request.isCurrent() && active.current) setLoading(false);
        request.finish();
      });
  }, [api, enabled, gate, publish, resources]);

  const retry = useCallback(() => {
    setError('');
    if (next) loadMore();
    else refresh();
  }, [next, loadMore, refresh]);

  const refreshResources = useCallback(async () => {
    gate.cancel();
    if (!active.current || !enabled) throw new Error('Vuelve al formulario del vehículo para cargar el gasto creado.');
    const request = gate.begin();
    if (!request) throw new Error('No se pudo iniciar la actualización de recursos financieros.');
    setLoading(true);
    setError('');
    try {
      const owned = await api.resources(request.signal);
      if (!request.isCurrent() || !active.current) throw new Error('La actualización dejó de estar activa. Vuelve a intentarlo.');
      publish(owned);
      return owned;
    } catch (cause) {
      if (request.isCurrent() && active.current) setError(vehicleError(cause));
      throw cause;
    } finally {
      if (request.isCurrent() && active.current) setLoading(false);
      request.finish();
    }
  }, [api, enabled, gate, publish]);

  const cancel = useCallback(() => {
    gate.cancel();
    setLoading(false);
  }, [gate]);

  useEffect(() => {
    if (enabled && !initialized.current) {
      initialized.current = true;
      refresh();
    }
  }, [enabled, refresh]);

  useFocusEffect(useCallback(() => {
    active.current = true;
    return () => {
      active.current = false;
      gate.cancel();
    };
  }, [gate]));

  const includeExpense = useCallback((expense: ExpenseOption) => {
    pendingExpense.current = expense;
    setResources(previous => linkableExpense(expense, previous)
      ? { ...previous, expenses: [...new Map([...(previous.expenses || []), expense].map(item => [item.id, item])).values()] }
      : previous);
  }, []);
  return { parent, resources, loading, error, next, loadExpenses, loadMore, retry, refreshResources, cancel, includeExpense };
}
