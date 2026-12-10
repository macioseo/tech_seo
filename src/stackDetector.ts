export interface StackItem {
  name: string;
  category: string;
  confidence: number;
}

export async function detectStackHttp(targetUrl: string): Promise<StackItem[]> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(targetUrl, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': 'TechSEO-CWV-Auditor/1.0' },
    });
    clearTimeout(timer);

    const h: Record<string, string> = {};
    res.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
    const html = (await res.text()).slice(0, 60_000).toLowerCase();

    const out: StackItem[] = [];
    const add = (name: string, category: string, confidence: number) => {
      if (!out.some((x) => x.name === name)) out.push({ name, category, confidence });
    };

    if (h['cf-ray'] || h['server']?.includes('cloudflare')) add('Cloudflare', 'CDN', 95);
    if (h['x-amz-cf-id'] || h['via']?.includes('CloudFront')) add('AWS CloudFront', 'CDN', 95);
    if (h['x-vercel-id'] || h['server']?.includes('Vercel')) add('Vercel', 'Hospedagem', 95);
    if (h['server']?.includes('nginx')) add('Nginx', 'Servidor', 90);
    if (h['server']?.includes('litespeed')) add('LiteSpeed', 'Servidor', 90);

    if (html.includes('/_next/') || html.includes('__next_data__')) add('Next.js', 'Framework', 95);
    if (html.includes('wp-content') || html.includes('wp-includes')) add('WordPress', 'CMS', 95);
    if (html.includes('elementor')) add('Elementor', 'CMS', 90);
    if (html.includes('woocommerce')) add('WooCommerce', 'E-commerce', 95);
    if (html.includes('cdn.shopify.com') || h['x-shopify-stage']) add('Shopify', 'E-commerce', 95);
    if (html.includes('vtexassets') || html.includes('vteximg') || h['x-vtex-cache-status']) add('VTEX', 'E-commerce', 95);
    if (html.includes('webflow')) add('Webflow', 'CMS', 90);
    if (html.includes('googletagmanager.com')) add('Google Tag Manager', 'Tag Manager', 95);

    return out;
  } catch {
    return [];
  }
}
