import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { getSupabaseAdmin } from './supabaseClient.js';
import { buildExternalLinks, fetchCruxHistory, fetchCruxRecord, fetchPsiReference } from './cruxClient.js';
import { detectStackHttp } from './stackDetector.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

loadDotEnv();

const PORT = Number(process.env.PORT || 3000);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res: http.ServerResponse, status: number, body: any) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function normalizeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && reqUrl.pathname === '/api/health') {
    const sb = getSupabaseAdmin();
    return sendJson(res, 200, {
      ok: true,
      service: 'tech-seo-platform',
      supabaseConfigured: Boolean(sb),
      cruxConfigured: Boolean(process.env.CRUX_API_KEY),
    });
  }

  // Auditoria instantânea online: CrUX + CrUX History (40 semanas) + PSI + Stack
  if (req.method === 'POST' && reqUrl.pathname === '/api/cwv/instant') {
    try {
      const body = await readBody(req);
      const targetUrl = normalizeHttpUrl(body.url || '');
      if (!targetUrl) return sendJson(res, 400, { error: 'Informe uma URL válida com http:// ou https://.' });

      const clientName = String(body.clientName || 'Geral').trim().slice(0, 80);
      const template = String(body.template || 'Página').trim().slice(0, 60);
      const apiKey = process.env.CRUX_API_KEY;

      const [cruxPhone, cruxDesktop, histPhone, histDesktop, psiMobile, psiDesktop, stack] = await Promise.all([
        fetchCruxRecord(targetUrl, 'PHONE', apiKey),
        fetchCruxRecord(targetUrl, 'DESKTOP', apiKey),
        fetchCruxHistory(targetUrl, 'PHONE', apiKey),
        fetchCruxHistory(targetUrl, 'DESKTOP', apiKey),
        fetchPsiReference(targetUrl, 'mobile', apiKey),
        fetchPsiReference(targetUrl, 'desktop', apiKey),
        detectStackHttp(targetUrl),
      ]);

      const scopeP = cruxPhone.scope === 'origin' ? 'origin' : 'url';
      const scopeD = cruxDesktop.scope === 'origin' ? 'origin' : 'url';
      const links = {
        cruxvis: {
          PHONE: buildExternalLinks(targetUrl, 'PHONE', scopeP).cruxvis,
          DESKTOP: buildExternalLinks(targetUrl, 'DESKTOP', scopeD).cruxvis,
        },
        cwvio: {
          PHONE: buildExternalLinks(targetUrl, 'PHONE', scopeP).cwvio,
          DESKTOP: buildExternalLinks(targetUrl, 'DESKTOP', scopeD).cwvio,
        },
      };

      let auditId: string | null = null;
      const sb = getSupabaseAdmin();
      if (sb) {
        const { data } = await sb
          .from('tech_seo_audits')
          .insert({
            client_name: clientName,
            url: targetUrl,
            template,
            mode: 'instant',
            status: 'completed',
            crux_phone: cruxPhone,
            crux_desktop: cruxDesktop,
            history_phone: histPhone,
            history_desktop: histDesktop,
            psi_mobile: psiMobile,
            psi_desktop: psiDesktop,
            stack_detected: stack,
            completed_at: new Date().toISOString(),
          })
          .select('id')
          .single();
        auditId = data?.id || null;
      }

      return sendJson(res, 200, {
        id: auditId,
        clientName,
        url: targetUrl,
        template,
        crux: { PHONE: cruxPhone, DESKTOP: cruxDesktop },
        history: { PHONE: histPhone, DESKTOP: histDesktop },
        psi: { mobile: psiMobile, desktop: psiDesktop },
        stack,
        links,
      });
    } catch (e: any) {
      return sendJson(res, 500, { error: e.message || 'Erro interno ao auditar URL.' });
    }
  }

  // Enfileira URLs no Supabase para Auditoria Forense Completa (worker dedicado/local)
  if (req.method === 'POST' && reqUrl.pathname === '/api/cwv/queue') {
    try {
      const sb = getSupabaseAdmin();
      if (!sb) return sendJson(res, 503, { error: 'Supabase não configurado no servidor.' });
      const body = await readBody(req);
      const clientName = String(body.clientName || 'Geral').trim().slice(0, 80);
      const rawUrls: string[] = Array.isArray(body.urls) ? body.urls : [body.url];
      const validUrls = rawUrls.map(normalizeHttpUrl).filter(Boolean).slice(0, 10) as string[];
      if (!validUrls.length) return sendJson(res, 400, { error: 'Nenhuma URL válida informada.' });

      const rows = validUrls.map((u, idx) => ({
        client_name: clientName,
        url: u,
        template: `Template ${idx + 1}`,
        mode: 'forensic',
        status: 'queued',
      }));

      const { data, error } = await sb.from('tech_seo_audits').insert(rows).select('id, url, status, created_at');
      if (error) return sendJson(res, 500, { error: error.message });
      return sendJson(res, 201, { queued: data });
    } catch (e: any) {
      return sendJson(res, 500, { error: e.message || 'Erro ao enfileirar auditoria.' });
    }
  }

  // Lista histórico de auditorias salvas no Supabase
  if (req.method === 'GET' && reqUrl.pathname === '/api/cwv/audits') {
    const sb = getSupabaseAdmin();
    if (!sb) return sendJson(res, 200, { audits: [] });
    const { data, error } = await sb
      .from('tech_seo_audits')
      .select('id, client_name, url, template, mode, status, crux_phone, psi_mobile, stack_detected, created_at')
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) return sendJson(res, 500, { error: error.message });
    return sendJson(res, 200, { audits: data || [] });
  }

  // Arquivos estáticos de public/
  const rel = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
  const safePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!safePath.startsWith(PUBLIC_DIR) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Não encontrado');
  }
  const ext = path.extname(safePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(safePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Tech SEO Platform rodando na porta ${PORT}`);
});
