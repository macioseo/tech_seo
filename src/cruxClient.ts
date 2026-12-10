const CRUX_BASE = 'https://chromeuxreport.googleapis.com/v1/records';

function fmtPeriod(p?: { year: number; month: number; day: number }): string {
  if (!p) return '';
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function parseMetric(m: any) {
  if (!m) return {};
  const bins = m.histogram || [];
  const p75Raw = m.percentiles?.p75;
  return {
    p75: p75Raw !== undefined ? Number(p75Raw) : undefined,
    good: bins[0]?.density !== undefined ? Math.round(bins[0].density * 1000) / 10 : undefined,
    ni: bins[1]?.density !== undefined ? Math.round(bins[1].density * 1000) / 10 : undefined,
    poor: bins[2]?.density !== undefined ? Math.round(bins[2].density * 1000) / 10 : undefined,
  };
}

async function postJson(url: string, body: any) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (e: any) {
    return { ok: false, status: 0, data: { error: { message: e.message } } };
  }
}

export function buildExternalLinks(targetUrl: string, device: 'PHONE' | 'DESKTOP', scope: 'url' | 'origin') {
  const enc = encodeURIComponent(targetUrl);
  return {
    cruxvis: `https://cruxvis.withgoogle.com/#/?view=cwvsummary&url=${enc}&identifier=${scope}&device=${device}&periodStart=0&periodEnd=-1&display=p75s`,
    cwvio: `https://www.corewebvitals.io/tools/crux-history?url=${enc}&device=${device}&scope=${scope}`,
  };
}

export async function fetchCruxRecord(targetUrl: string, formFactor: 'PHONE' | 'DESKTOP', apiKey?: string) {
  if (!apiKey) return { available: false, scope: 'none', formFactor, reason: 'CRUX_API_KEY não configurada.', metrics: {} };

  const origin = new URL(targetUrl).origin;
  const metricsList = [
    'largest_contentful_paint',
    'interaction_to_next_paint',
    'cumulative_layout_shift',
    'first_contentful_paint',
    'experimental_time_to_first_byte',
  ];

  let scope: 'url' | 'origin' = 'url';
  let resp = await postJson(`${CRUX_BASE}:queryRecord?key=${encodeURIComponent(apiKey)}`, { url: targetUrl, formFactor, metrics: metricsList });

  if (!resp.ok && resp.status === 404) {
    scope = 'origin';
    resp = await postJson(`${CRUX_BASE}:queryRecord?key=${encodeURIComponent(apiKey)}`, { origin, formFactor, metrics: metricsList });
  }

  if (!resp.ok || !resp.data?.record) {
    return { available: false, scope: 'none', formFactor, reason: resp.data?.error?.message || `HTTP ${resp.status}`, metrics: {} };
  }

  const rec = resp.data.record;
  const raw = rec.metrics || {};
  const map: Record<string, string> = {
    LCP: 'largest_contentful_paint',
    INP: 'interaction_to_next_paint',
    CLS: 'cumulative_layout_shift',
    FCP: 'first_contentful_paint',
    TTFB: 'experimental_time_to_first_byte',
  };
  const metrics: Record<string, any> = {};
  for (const [k, field] of Object.entries(map)) {
    if (raw[field]) metrics[k] = parseMetric(raw[field]);
  }

  return {
    available: true,
    scope,
    formFactor,
    collectionPeriod: rec.collectionPeriod ? { first: fmtPeriod(rec.collectionPeriod.firstDate), last: fmtPeriod(rec.collectionPeriod.lastDate) } : undefined,
    metrics,
  };
}

export async function fetchCruxHistory(targetUrl: string, formFactor: 'PHONE' | 'DESKTOP', apiKey?: string) {
  if (!apiKey) return { available: false, scope: 'none', formFactor, periods: [], series: {} };

  const origin = new URL(targetUrl).origin;
  const metricsList = ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift'];

  let scope: 'url' | 'origin' = 'url';
  let resp = await postJson(`${CRUX_BASE}:queryHistoryRecord?key=${encodeURIComponent(apiKey)}`, {
    url: targetUrl, formFactor, collectionPeriodCount: 40, metrics: metricsList,
  });

  if (!resp.ok && resp.status === 404) {
    scope = 'origin';
    resp = await postJson(`${CRUX_BASE}:queryHistoryRecord?key=${encodeURIComponent(apiKey)}`, {
      origin, formFactor, collectionPeriodCount: 40, metrics: metricsList,
    });
  }

  if (!resp.ok || !resp.data?.record) {
    return { available: false, scope: 'none', formFactor, periods: [], series: {} };
  }

  const rec = resp.data.record;
  const periods = (rec.collectionPeriods || []).map((p: any) => ({ first: fmtPeriod(p.firstDate), last: fmtPeriod(p.lastDate) }));
  const raw = rec.metrics || {};
  const map: Record<string, string> = {
    LCP: 'largest_contentful_paint',
    INP: 'interaction_to_next_paint',
    CLS: 'cumulative_layout_shift',
  };

  const series: Record<string, any> = {};
  for (const [k, field] of Object.entries(map)) {
    const m = raw[field];
    if (!m) continue;
    series[k] = {
      p75s: (m.percentilesTimeseries?.p75s || []).map((v: any) => (v === null || v === undefined ? null : Number(v))),
    };
  }

  return { available: true, scope, formFactor, periods, series };
}

export async function fetchPsiReference(targetUrl: string, strategy: 'mobile' | 'desktop', apiKey?: string) {
  if (!apiKey) return null;
  try {
    const u = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(targetUrl)}&strategy=${strategy}&category=performance&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(u);
    if (!res.ok) return null;
    const data: any = await res.json();
    const lhr = data?.lighthouseResult;
    if (!lhr) return null;
    const audits = lhr.audits || {};
    return {
      score: Math.round((lhr.categories?.performance?.score ?? 0) * 100),
      lcp: Math.round(audits['largest-contentful-paint']?.numericValue ?? 0),
      cls: Number((audits['cumulative-layout-shift']?.numericValue ?? 0).toFixed(3)),
      tbt: Math.round(audits['total-blocking-time']?.numericValue ?? 0),
      fcp: Math.round(audits['first-contentful-paint']?.numericValue ?? 0),
    };
  } catch {
    return null;
  }
}
