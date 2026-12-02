import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

// SECURITY: Frontend uses ONLY the public anon key; all writes to protected tables
// (attendance, audit_log, token rotation) run inside Supabase Edge Functions with service_role.
export const supabase = createClient(
  supabaseUrl ?? 'https://placeholder.supabase.co',
  supabaseAnonKey ?? 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  },
);

/**
 * Invokes a Supabase Edge Function and normalizes JSON error messages from non-2xx responses.
 */
export async function callEdgeFunction<TResponse>(
  functionName: string,
  body: Record<string, unknown>,
): Promise<TResponse> {
  const { data, error } = await supabase.functions.invoke<TResponse>(functionName, {
    body,
  });

  if (error) {
    let message = error.message || 'Edge Function request failed.';
    const maybeContext = (error as { context?: Response }).context;
    if (maybeContext && typeof maybeContext.json === 'function') {
      try {
        const parsed = (await maybeContext.json()) as { error?: string; message?: string };
        if (parsed?.error) {
          message = parsed.error;
        } else if (parsed?.message) {
          message = parsed.message;
        }
      } catch {
        // Fallback to default error message
      }
    } else if (
      error.name === 'FunctionsFetchError' ||
      message.includes('Failed to send a request to the Edge Function')
    ) {
      message = `Could not reach Edge Function "${functionName}". Make sure Supabase Edge Functions are deployed to your project.`;
    }
    throw new Error(message);
  }

  return data as TResponse;
}
