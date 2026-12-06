import type { APIRoute } from 'astro';

export const PUBLIC_ROUTES = ['/', '/terms', '/privacy', '/mentions-legales'];

export const GET: APIRoute = async (context) => {
  const baseUrl = (context.locals.env?.siteUrl ?? context.url.origin).replace(/\/$/, '');
  const urls = PUBLIC_ROUTES.map(
    (path) => `  <url>\n    <loc>${baseUrl}${path}</loc>\n  </url>`,
  ).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;

  return new Response(xml, {
    status: 200,
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
};
