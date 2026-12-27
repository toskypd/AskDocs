import { proxy } from '@/lib/proxy';

// The widget script is served by the API; proxying it keeps one public address for everything.
export const dynamic = 'force-dynamic';
export const GET = proxy;
