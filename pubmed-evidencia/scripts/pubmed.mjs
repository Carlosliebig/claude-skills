#!/usr/bin/env node
/**
 * pubmed-evidencia — búsqueda gratuita en PubMed (NCBI E-utilities) con respaldo en Europe PMC.
 * Sin dependencias. Node 18+.
 *
 * Uso:
 *   node pubmed.mjs search "consulta en inglés" [--max 10] [--from 2022] [--to 2026]
 *                         [--reviews] [--rct] [--medline] [--no-fallback] [--md]
 *   node pubmed.mjs abstract <PMID>
 *   node pubmed.mjs verify <PMID|DOI> [<PMID|DOI> ...]
 *
 * Variable opcional: NCBI_API_KEY (sube el límite de 3 a 10 consultas por segundo).
 */

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const TOOL = 'pubmed-evidencia-skill';
const API_KEY = process.env.NCBI_API_KEY || '';
const THIS_YEAR = new Date().getFullYear();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function eutils(endpoint, params) {
  const qs = new URLSearchParams({ ...params, tool: TOOL });
  if (API_KEY) qs.set('api_key', API_KEY);
  const url = `${EUTILS}/${endpoint}?${qs}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url);
    if (res.status === 429) { await sleep(1000 * attempt); continue; }
    if (!res.ok) throw new Error(`NCBI ${endpoint} HTTP ${res.status}`);
    await sleep(API_KEY ? 110 : 350); // respetar el límite de NCBI
    return params.retmode === 'json' ? res.json() : res.text();
  }
  throw new Error(`NCBI ${endpoint}: demasiadas solicitudes (429)`);
}

function parseArgs(argv) {
  const opts = { max: 10, from: 2022, to: THIS_YEAR, reviews: false, rct: false, medline: false, fallback: true, md: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--max') opts.max = Math.min(parseInt(argv[++i], 10) || 10, 100);
    else if (a === '--from') opts.from = parseInt(argv[++i], 10);
    else if (a === '--to') opts.to = parseInt(argv[++i], 10);
    else if (a === '--reviews') opts.reviews = true;
    else if (a === '--rct') opts.rct = true;
    else if (a === '--medline') opts.medline = true;
    else if (a === '--no-fallback') opts.fallback = false;
    else if (a === '--md') opts.md = true;
    else rest.push(a);
  }
  return { opts, rest };
}

function authorsShort(names) {
  if (!names.length) return 'Sin autor';
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')}, et al.`;
}

function citation(r) {
  const parts = [`${authorsShort(r.authors)} (${r.year}). ${r.title.replace(/\.$/, '')}. ${r.journal}.`];
  if (r.doi) parts.push(`https://doi.org/${r.doi}`);
  if (r.pmid) parts.push(`PMID: ${r.pmid}`);
  return parts.join(' ');
}

async function pubmedSummaries(ids) {
  if (!ids.length) return [];
  const data = await eutils('esummary.fcgi', { db: 'pubmed', id: ids.join(','), retmode: 'json' });
  const out = [];
  for (const id of data.result?.uids || []) {
    const d = data.result[id];
    const aid = (t) => d.articleids?.find((x) => x.idtype === t)?.value || null;
    const r = {
      pmid: id,
      doi: aid('doi'),
      pmcid: aid('pmc'),
      title: d.title || '',
      authors: (d.authors || []).filter((a) => a.authtype === 'Author').map((a) => a.name),
      journal: d.fulljournalname || d.source || '',
      year: parseInt((d.pubdate || d.epubdate || '').slice(0, 4), 10) || null,
      pubtypes: d.pubtype || [],
      source: 'pubmed',
      url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
    };
    r.citation = citation(r);
    out.push(r);
  }
  return out;
}

function buildPubmedTerm(query, o) {
  let t = `(${query}) AND ("${o.from}/01/01"[dp] : "${o.to}/12/31"[dp])`;
  if (o.reviews) t += ' AND (systematic review[pt] OR meta-analysis[pt])';
  if (o.rct) t += ' AND randomized controlled trial[pt]';
  if (o.medline) t += ' AND medline[sb]';
  return t;
}

async function searchPubmed(query, o) {
  const term = buildPubmedTerm(query, o);
  const s = await eutils('esearch.fcgi', { db: 'pubmed', term, retmax: String(o.max), sort: 'relevance', retmode: 'json' });
  const ids = s.esearchresult?.idlist || [];
  const total = parseInt(s.esearchresult?.count || '0', 10);
  const notFound = s.esearchresult?.errorlist?.phrasesnotfound || [];
  const ignored = s.esearchresult?.warninglist?.phrasesignored || [];
  const query_warnings = [];
  if (notFound.length) query_warnings.push(`PubMed ignoró términos no encontrados: ${notFound.join(', ')}`);
  if (ignored.length) query_warnings.push(`PubMed ignoró: ${ignored.join(', ')}`);
  return { term, total, query_warnings, results: await pubmedSummaries(ids) };
}

async function searchEuropePmc(query, o) {
  let q = `(${query}) AND PUB_YEAR:[${o.from} TO ${o.to}]`;
  if (o.reviews) q += ' AND (PUB_TYPE:"systematic-review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"review")';
  if (o.rct) q += ' AND PUB_TYPE:"randomized controlled trial"';
  const qs = new URLSearchParams({ query: q, format: 'json', pageSize: String(o.max), resultType: 'core', sort: 'RELEVANCE' });
  const res = await fetch(`${EPMC}?${qs}`);
  if (!res.ok) throw new Error(`Europe PMC HTTP ${res.status}`);
  const data = await res.json();
  const results = (data.resultList?.result || []).map((d) => {
    const r = {
      pmid: d.pmid || null,
      doi: d.doi || null,
      pmcid: d.pmcid || null,
      title: d.title || '',
      authors: (d.authorList?.author || []).map((a) => a.fullName || a.collectiveName).filter(Boolean),
      journal: d.journalInfo?.journal?.title || d.bookOrReportDetails?.publisher || (d.source === 'PPR' ? 'Preprint' : ''),
      year: parseInt(d.pubYear, 10) || null,
      pubtypes: d.pubTypeList?.pubType || [],
      source: d.source === 'PPR' ? 'europepmc-preprint' : 'europepmc',
      url: d.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${d.pmid}/` : (d.doi ? `https://doi.org/${d.doi}` : `https://europepmc.org/article/${d.source}/${d.id}`),
    };
    r.citation = citation(r);
    return r;
  });
  return { term: q, total: data.hitCount || 0, results };
}

async function cmdSearch(argv) {
  const { opts, rest } = parseArgs(argv);
  const query = rest.join(' ').trim();
  if (!query) throw new Error('Falta la consulta. Uso: search "consulta" [--max N] [--from AAAA]');
  let out = { success: true, query, filters: opts, engine: 'pubmed', ...(await searchPubmed(query, opts)) };
  if (out.results.length === 0 && opts.fallback) {
    try {
      out = { ...out, engine: 'europepmc (respaldo: PubMed devolvió 0)', ...(await searchEuropePmc(query, opts)) };
    } catch (e) {
      out.query_warnings = [...(out.query_warnings || []), `PubMed devolvió 0 y el respaldo Europe PMC falló (${e.message}). Probar otros términos o reintentar más tarde.`];
    }
  }
  out.result_count = out.results.length;
  out.results.forEach((r) => {
    r.warnings = [];
    if (!r.pmid) r.warnings.push('sin PMID');
    if (!r.doi) r.warnings.push('sin DOI');
    if (r.year && r.year < opts.from) r.warnings.push(`anterior a ${opts.from}`);
    if (r.source === 'europepmc-preprint') r.warnings.push('preprint: no revisado por pares');
  });
  return out;
}

async function cmdAbstract(argv) {
  const pmid = (argv[0] || '').replace(/\D/g, '');
  if (!pmid) throw new Error('Uso: abstract <PMID>');
  const text = await eutils('efetch.fcgi', { db: 'pubmed', id: pmid, rettype: 'abstract', retmode: 'text' });
  const [meta] = await pubmedSummaries([pmid]);
  return { success: true, pmid, citation: meta?.citation || null, abstract: text.trim() };
}

async function cmdVerify(argv) {
  if (!argv.length) throw new Error('Uso: verify <PMID|DOI> [...]');
  const checks = [];
  for (const raw of argv) {
    const id = raw.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    let pmid = null;
    if (/^\d{1,9}$/.test(id)) pmid = id;
    else if (/^10\.\S+\/\S+$/.test(id)) {
      const s = await eutils('esearch.fcgi', { db: 'pubmed', term: `"${id}"[doi]`, retmode: 'json' });
      pmid = s.esearchresult?.idlist?.[0] || null;
    }
    if (!pmid) { checks.push({ input: raw, found: false, note: 'No está en PubMed. Revisar en ResearchGate o en la revista antes de citar.' }); continue; }
    const [r] = await pubmedSummaries([pmid]);
    if (!r || !r.title) checks.push({ input: raw, found: false, note: 'PMID inexistente' });
    else checks.push({ input: raw, found: true, ...r, warnings: r.year && r.year < 2022 ? [`publicado en ${r.year}: anterior a 2022`] : [] });
  }
  return { success: true, checks };
}

function toMarkdown(out) {
  if (out.checks) return out.checks.map((c) => (c.found ? `✅ ${c.input} → ${c.citation}${c.warnings.length ? ` ⚠️ ${c.warnings.join(', ')}` : ''}` : `❌ ${c.input}: ${c.note}`)).join('\n');
  if (out.abstract) return `${out.citation}\n\n${out.abstract}`;
  const warn = (out.query_warnings || []).map((w) => `⚠️ ${w}\n`).join('');
  const head = `**${out.query}** — ${out.result_count} de ${out.total} resultados (${out.engine}, ${out.filters.from}–${out.filters.to})\n${warn}`;
  return head + out.results.map((r, i) => `${i + 1}. ${r.citation}${r.warnings.length ? ` ⚠️ ${r.warnings.join(', ')}` : ''}`).join('\n');
}

const [, , cmd, ...argv] = process.argv;
const md = argv.includes('--md');
const args = argv.filter((a) => a !== '--md');
try {
  let out;
  if (cmd === 'search') out = await cmdSearch(argv);
  else if (cmd === 'abstract') out = await cmdAbstract(args);
  else if (cmd === 'verify') out = await cmdVerify(args);
  else throw new Error('Comandos: search | abstract | verify');
  console.log(md ? toMarkdown(out) : JSON.stringify(out, null, 2));
} catch (e) {
  console.log(JSON.stringify({ success: false, error: e.message }));
  process.exit(1);
}
