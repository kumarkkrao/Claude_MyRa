export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8787';
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
export const ALLOW_DEV_TOKEN = process.env.EXPO_PUBLIC_ALLOW_DEV_TOKEN === 'true' || __DEV__;
