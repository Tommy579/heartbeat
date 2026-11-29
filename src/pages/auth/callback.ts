import type { APIRoute } from 'astro';

export const GET: APIRoute = async (context) => {
  const code = context.url.searchParams.get('code');
  const tokenHash = context.url.searchParams.get('token_hash');
  const type = context.url.searchParams.get('type');

  if (context.locals.supabase) {
    if (code) {
      await context.locals.supabase.auth.exchangeCodeForSession(code);
    } else if (tokenHash && type) {
      await context.locals.supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: type as 'signup' | 'recovery' | 'email' | 'magiclink' | 'invite' | 'email_change',
      });
    }
  }
  return context.redirect('/dashboard');
};
