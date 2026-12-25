'use client';
import { createContext, useContext } from 'react';
import type { MakerOrg } from '@/components/AuthGate';

/** The manufacturer the portal pages work for (a person can belong to more than one). */
export const MakerContext = createContext<{ orgs: MakerOrg[]; org: MakerOrg | null }>({
  orgs: [],
  org: null,
});
export const useMaker = () => useContext(MakerContext);
