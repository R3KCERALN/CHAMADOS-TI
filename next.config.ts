import type { NextConfig } from 'next';
const config: NextConfig = {
  output: process.env.BUILD_STANDALONE === 'true' ? 'standalone' : undefined,
  poweredByHeader: false,
  images: { unoptimized: true },
  experimental: { serverActions: { bodySizeLimit: '128kb' } },
  // Preserva o createRequire do pdfkit no pacote, sem embutir o caminho da máquina de build.
  serverExternalPackages: ['pdfkit'],
  // pdfkit carrega as fontes padrão por #standard-fonts/*, que a Vercel não rastreia sozinha:
  // sem isso a geração de PDF falha em produção com MODULE_NOT_FOUND.
  outputFileTracingIncludes: {
    '/gestor/relatorio': ['./node_modules/pdfkit/js/standard-fonts/**/*'],
    '/gestor/relatorios/pdf': ['./node_modules/pdfkit/js/standard-fonts/**/*'],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          ...(process.env.APP_ENV === 'production'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]
            : []),
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      // Also covers the 405/OPTIONS answers Next generates for the read-only API.
      { source: '/api/v1/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'",
          },
        ],
      },
    ];
  },
};
export default config;
