import React from 'react';
import { Stack } from 'expo-router';
import { useAuth } from '@/contexts/AuthContext';

export default function VehiclesLayout() {
  const { user, isLoading } = useAuth();
  // The root AuthProvider owns redirects. Do not mount requests until authentication resolves.
  if (isLoading || !user) return null;
  return <Stack key={String(user.id ?? user.email)} screenOptions={{ headerShown: false }} />;
}
