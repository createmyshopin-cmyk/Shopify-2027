export const runtime = 'nodejs';

/**
 * Lightweight health probe for load balancers and deployment checks.
 * Does not call external services — only confirms the app process is up.
 */
export async function GET() {
  return Response.json(
    {
      ok: true,
      service: 'ai-shopify-template-builder',
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
