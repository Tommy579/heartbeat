import type { APIRoute } from 'astro';

export const GET: APIRoute = async (context) => {
  const code = context.url.searchParams.get('code');
  const tokenHash = context.url.searchParams.get('token_hash');
  const type = context.url.searchParams.get('type');
  const nextParam = context.url.searchParams.get('next');
  const safeNext =
    nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : null;

  if (context.locals.supabase) {
    if (code) {
      const { error } = await context.locals.supabase.auth.exchangeCodeForSession(code);
      if (error) return context.redirect('/login?error=callback');
    } else if (tokenHash && type) {
      const { error } = await context.locals.supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: type as 'signup' | 'recovery' | 'email' | 'magiclink' | 'invite' | 'email_change',
      });
      if (error) return context.redirect('/login?error=callback');
    }
  }

  if (type === 'recovery' || safeNext === '/reset-password') {
    return context.redirect('/reset-password');
  }

  return context.redirect(safeNext ?? '/dashboard');
};
