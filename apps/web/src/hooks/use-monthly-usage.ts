'use client';

import { useQuery } from '@tanstack/react-query';
import { useAppSettings } from '@/context/app-settings';
import { api } from '@/lib/api';

export function useMonthlyUsage(enabled: boolean, refetchInterval: number | false = false) {
  const { settings } = useAppSettings();
  return useQuery({
    queryKey: ['usage', 'monthly', settings.timezone],
    queryFn: api.usageMonthly,
    enabled,
    staleTime: 30_000,
    refetchInterval,
    retry: false,
  });
}
