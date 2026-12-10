import { useCallback, useEffect, useState } from 'react';
import { request } from '../api';

export function useResource<T>(path: string) {
  const [result, setResult] = useState<{ path: string; data: T }>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void request<T>(path).then(
      (value) => {
        if (active) setResult({ path, data: value });
      },
      (err: Error) => {
        if (active) setError(err.message);
      },
    );
    return () => {
      active = false;
    };
  }, [path, revision]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const update = useCallback(
    (apply: (data: T) => T) => {
      setResult((value) => (value?.path === path ? { path, data: apply(value.data) } : value));
    },
    [path],
  );
  return {
    data: result?.path === path ? result.data : undefined,
    error,
    reload,
    update,
  };
}
