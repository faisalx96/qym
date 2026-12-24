import { useState } from 'react';
import {
  useSavePerformanceTargetToken,
  type PerformanceTarget,
  type PerformanceTokenName,
} from '@/api/performance';
import { saveTokenErrorWords } from '@/features/performance/components/new/errors';
import { environmentWords } from './words';

export function useSignIn(
  slug: string,
  destination: string | PerformanceTarget | null,
  tokenNeeded: PerformanceTokenName | null = null,
) {
  const target = typeof destination === 'string' ? null : destination;
  const targetId = typeof destination === 'string' ? destination : destination?.id;
  const write = useSavePerformanceTargetToken(slug);
  const [refresh, setRefresh] = useState('');
  const [access, setAccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<PerformanceTokenName | null>(null);
  const needsRefresh = saved !== 'refresh_token';
  // Only the Environments dialog accepts a refresh token on its own.
  const needsAccess = saved === 'refresh_token' || (!target && !saved);
  const disabled = (needsRefresh && !refresh.trim()) || (needsAccess && !access.trim());

  async function save() {
    if (!targetId || busy || disabled) return false;
    const values = { refresh_token: refresh.trim(), access_token: access.trim() };
    const put = (name: PerformanceTokenName) =>
      write.mutateAsync({ targetId, name, body: { token: values[name] } });
    setRefresh('');
    setAccess('');
    setBusy(true);
    setError('');
    let first = saved;
    try {
      // The requested token wakes the worker. Write it last, including on retry.
      if (!first && values.access_token) {
        const name = tokenNeeded === 'access_token' ? 'refresh_token' : 'access_token';
        await put(name);
        first = name;
      }
      await put(first === 'refresh_token' ? 'access_token' : 'refresh_token');
      setSaved(null);
      return true;
    } catch (refused) {
      setSaved(first);
      if (first === 'access_token')
        setError('Access token saved. Paste the refresh token from the same sign-in and try again.');
      else if (first === 'refresh_token')
        setError('Refresh token saved. Paste the access token from the same sign-in and try again.');
      else
        setError(
          target
            ? environmentWords(saveTokenErrorWords(refused))
            : 'Could not save the tokens. Paste both again.',
        );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { refresh, setRefresh, access, setAccess, busy, error, saved, disabled, save };
}
