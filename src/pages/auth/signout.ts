import type { APIRoute } from 'astro';

export const POST: APIRoute = async (context) => {
  if (context.locals.supabase) {
    await context.locals.supabase.auth.signOut();
  }
  return context.redirect('/');
};
