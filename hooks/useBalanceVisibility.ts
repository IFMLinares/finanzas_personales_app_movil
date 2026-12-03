import { useEffect, useRef, useState } from 'react';
import { readBalanceVisibility, writeBalanceVisibility } from '@/services/balanceVisibility';

export function useBalanceVisibility() {
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const writing = useRef(false);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    readBalanceVisibility().then(value => {
      if (active) setVisible(value);
    }).catch(() => {
      if (active) setError('No se pudo leer tu preferencia. Los importes siguen ocultos.');
    }).finally(() => { if (active) setReady(true); });
    return () => { active = false; mounted.current = false; };
  }, []);

  const toggle = async () => {
    if (!ready || writing.current) return;
    writing.current = true;
    const next = !visible;
    setSaving(true);
    setError('');
    // Hide immediately; reveal only after the preference has been saved.
    setVisible(false);
    try {
      await writeBalanceVisibility(next);
      if (mounted.current) setVisible(next);
    } catch {
      if (mounted.current) setError('No se pudo guardar tu preferencia. Los importes están ocultos por ahora; vuelve a intentarlo antes de salir.');
    } finally {
      writing.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return { visible, ready, saving, error, toggle };
}
