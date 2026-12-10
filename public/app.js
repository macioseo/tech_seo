const form = document.getElementById('instant-form');
const urlInput = document.getElementById('target-url');
const urlError = document.getElementById('url-error');
const btnAudit = document.getElementById('btn-audit');
const statusLive = document.getElementById('status-live');
const resultSection = document.getElementById('resultado');
const stackBar = document.getElementById('stack-bar');
const cardsGrid = document.getElementById('cards-grid');
const historyCharts = document.getElementById('history-charts');
const queueForm = document.getElementById('queue-form');
const btnQueue = document.getElementById('btn-queue');
const queueStatus = document.getElementById('queue-status');
const historyTbody = document.getElementById('history-tbody');

const THRESHOLDS = {
  LCP: { good: 2500, poor: 4000 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  FCP: { good: 1800, poor: 3000 },
  TTFB: { good: 800, poor: 1800 },
};

function rate(m, v) {
  if (v === undefined || v === null || Number.isNaN(v)) return 'na';
  const t = THRESHOLDS[m];
  if (v <= t.good) return 'good';
  if (v <= t.poor) return 'ni';
  return 'poor';
}

function fmt(m, v) {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (m === 'CLS') return Number(v).toFixed(3).replace('.', ',');
  return v >= 1000 ? `${(v / 1000).toFixed(2).replace('.', ',')} s` : `${Math.round(v)} ms`;
}

function colorFor(r) {
  return r === 'good' ? '#0f9d58' : r === 'ni' ? '#e37400' : r === 'poor' ? '#c5221f' : '#6b7280';
}

function validateUrlField() {
  const val = urlInput.value.trim();
  let msg = '';
  if (!val) msg = 'Informe uma URL para auditar.';
  else if (!/^https?:\/\/[^ "]+$/i.test(val)) msg = 'URL inválida. Use o formato https://www.site.com/';
  urlError.textContent = msg;
  urlInput.setAttribute('aria-invalid', msg ? 'true' : 'false');
  return !msg;
}

urlInput.addEventListener('blur', () => {
  if (urlInput.value.trim()) validateUrlField();
});
urlInput.addEventListener('input', () => {
  if (urlInput.getAttribute('aria-invalid') === 'true') validateUrlField();
});

function renderDeviceCard(title, crux, psi, links) {
  const card = document.createElement('article');
  card.className = 'card';

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center';
  const h = document.createElement('h3');
  h.style.margin = '0';
  h.textContent = `${title} · ${crux.available ? `CrUX (${crux.scope})` : 'Sem CrUX'}`;
  const ref = document.createElement('div');
  ref.style.fontSize = '0.85rem';
  const a1 = document.createElement('a');
  a1.href = links.cwvio;
  a1.target = '_blank';
  a1.rel = 'noopener';
  a1.textContent = 'corewebvitals.io';
  const a2 = document.createElement('a');
  a2.href = links.cruxvis;
  a2.target = '_blank';
  a2.rel = 'noopener';
  a2.textContent = 'cruxvis';
  ref.append(a1, ' · ', a2);
  head.append(h, ref);

  const grid = document.createElement('div');
  grid.className = 'cwv-grid';

  for (const m of ['LCP', 'INP', 'CLS', 'FCP', 'TTFB']) {
    const c = crux.metrics?.[m];
    const psiVal = m === 'LCP' ? psi?.lcp : m === 'CLS' ? psi?.cls : m === 'FCP' ? psi?.fcp : undefined;
    const val = c?.p75 ?? psiVal;
    const r = rate(m, val);
    const box = document.createElement('div');
    box.className = 'm-box';
    box.innerHTML = `
      <div class="m-top"><span>${m}</span><span style="color:${colorFor(r)}">${r.toUpperCase()}</span></div>
      <div class="m-val" style="color:${colorFor(r)}">${fmt(m, val)}</div>
      <div class="hint">${c?.p75 !== undefined ? 'Campo p75' : 'PSI Lab'}${psiVal !== undefined && c?.p75 !== undefined ? ` · PSI: ${fmt(m, psiVal)}` : ''}</div>
      <div class="bar">
        <div style="width:${c?.good ?? 0}%;background:#0f9d58"></div>
        <div style="width:${c?.ni ?? 0}%;background:#e37400"></div>
        <div style="width:${c?.poor ?? 0}%;background:#c5221f"></div>
      </div>
    `;
    grid.appendChild(box);
  }

  card.append(head, grid);
  return card;
}

function renderHistoryCard(title, hist) {
  const card = document.createElement('article');
  card.className = 'card';
  const h = document.createElement('h3');
  h.style.margin = '0 0 0.75rem';
  h.textContent = `Histórico CrUX (${hist.periods?.length || 0} semanas) — ${title}`;
  card.appendChild(h);

  if (!hist.available) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Sem histórico CrUX disponível para esta URL/origem.';
    card.appendChild(p);
    return card;
  }

  const grid = document.createElement('div');
  grid.className = 'cwv-grid';
  for (const m of ['LCP', 'INP', 'CLS']) {
    const pts = hist.series?.[m]?.p75s || [];
    const valid = pts.filter((v) => v !== null);
    const last = valid[valid.length - 1];
    const r = rate(m, last);
    const box = document.createElement('div');
    box.className = 'm-box';
    const w = 280, hSvg = 80, pad = 8;
    const maxY = Math.max(THRESHOLDS[m].poor * 1.15, ...valid, m === 'CLS' ? 0.3 : 1000);
    const poly = pts.map((v, i) => {
      if (v === null) return null;
      const x = pad + (i / Math.max(1, pts.length - 1)) * (w - pad * 2);
      const y = pad + (1 - Math.min(1, v / maxY)) * (hSvg - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).filter(Boolean).join(' ');

    box.innerHTML = `
      <div class="m-top"><span>${m} (p75)</span><span style="color:${colorFor(r)}">${fmt(m, last)}</span></div>
      <svg viewBox="0 0 ${w} ${hSvg}" width="100%" height="80" aria-label="Tendência ${m}">
        <polyline fill="none" stroke="${colorFor(r)}" stroke-width="2.5" points="${poly}" />
      </svg>
    `;
    grid.appendChild(box);
  }
  card.appendChild(grid);
  return card;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!validateUrlField()) {
    urlInput.focus();
    return;
  }

  btnAudit.disabled = true;
  statusLive.textContent = 'Consultando CrUX (40 semanas), PSI e stack...';
  try {
    const res = await fetch('/api/cwv/instant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientName: document.getElementById('client-name').value.trim() || 'Geral',
        url: urlInput.value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Falha na auditoria.');

    resultSection.hidden = false;
    stackBar.innerHTML = '<strong>Stack detectada:</strong> ';
    if (data.stack?.length) {
      data.stack.forEach((s) => {
        const span = document.createElement('span');
        span.className = 'tag';
        span.textContent = `${s.name} (${s.category})`;
        stackBar.appendChild(span);
      });
    } else {
      stackBar.append('Não identificada');
    }

    cardsGrid.replaceChildren(
      renderDeviceCard('Mobile (PHONE)', data.crux.PHONE, data.psi.mobile, { cruxvis: data.links.cruxvis.PHONE, cwvio: data.links.cwvio.PHONE }),
      renderDeviceCard('Desktop', data.crux.DESKTOP, data.psi.desktop, { cruxvis: data.links.cruxvis.DESKTOP, cwvio: data.links.cwvio.DESKTOP }),
    );
    historyCharts.replaceChildren(
      renderHistoryCard('Mobile', data.history.PHONE),
      renderHistoryCard('Desktop', data.history.DESKTOP),
    );
    statusLive.textContent = 'Auditoria instantânea concluída e salva no Supabase.';
    loadHistory();
  } catch (err) {
    statusLive.textContent = err.message;
  } finally {
    btnAudit.disabled = false;
  }
});

queueForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const lines = document.getElementById('queue-urls').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) {
    queueStatus.textContent = 'Cole pelo menos 1 URL.';
    return;
  }
  btnQueue.disabled = true;
  queueStatus.textContent = 'Enfileirando no Supabase...';
  try {
    const res = await fetch('/api/cwv/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientName: document.getElementById('client-name').value.trim() || 'Geral',
        urls: lines,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao enfileirar.');
    queueStatus.textContent = `${data.queued.length} URL(s) enfileirada(s) para o worker forense!`;
    loadHistory();
  } catch (err) {
    queueStatus.textContent = err.message;
  } finally {
    btnQueue.disabled = false;
  }
});

async function loadHistory() {
  try {
    const res = await fetch('/api/cwv/audits');
    const data = await res.json();
    const list = data.audits || [];
    if (!list.length) {
      historyTbody.innerHTML = '<tr><td colspan="7">Nenhuma auditoria registrada ainda.</td></tr>';
      return;
    }
    historyTbody.replaceChildren(...list.map((a) => {
      const tr = document.createElement('tr');
      const m = a.crux_phone?.metrics || {};
      const cruxTxt = a.crux_phone?.available
        ? `${fmt('LCP', m.LCP?.p75)} · ${fmt('INP', m.INP?.p75)} · ${fmt('CLS', m.CLS?.p75)}`
        : '—';
      const stackTxt = (a.stack_detected || []).map((s) => s.name).join(', ') || '—';
      const cols = [
        new Date(a.created_at).toLocaleDateString('pt-BR'),
        a.client_name,
        a.url,
        a.mode,
        a.status,
        cruxTxt,
        stackTxt,
      ];
      cols.forEach((txt) => {
        const td = document.createElement('td');
        td.textContent = txt;
        tr.appendChild(td);
      });
      return tr;
    }));
  } catch {
    historyTbody.innerHTML = '<tr><td colspan="7">Erro ao carregar histórico.</td></tr>';
  }
}

loadHistory();
