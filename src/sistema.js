// Ligação com o Sistema SEMINAD (API Externa): alunos, notas/boletim, financeiro e link de pagamento (Stripe ou Asaas).
// Mensalidades e inscrições SEMPRE por aqui. Dados de aluno só são mostrados ao próprio aluno (telefone do WhatsApp confere).
import { valorConexao } from './conexoes.js';

const PADRAO = 'https://seminadfull-production.up.railway.app/api/v1/external/';
const so = (t) => String(t || '').replace(/\D/g, '');
const chave = (t) => {
  let d = so(String(t).split('@')[0]);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
};

export function sistemaLigado() {
  return !!valorConexao('seminad', 'token');
}

function base() {
  let u = String(valorConexao('seminad', 'url') || PADRAO).trim();
  if (!/\/api\/v1\/external\/?$/.test(u)) u = u.replace(/\/+$/, '') + (/\/api\//.test(u) ? '' : '/api/v1/external');
  return u.replace(/\/+$/, '') + '/';
}

const cache = new Map(); // respostas recentes (60 s) para não repetir chamadas na mesma conversa
export async function api(caminho, { metodo = 'GET', corpo, semCache = false } = {}) {
  const token = valorConexao('seminad', 'token');
  if (!token) throw new Error('O Sistema SEMINAD não está conectado (Conexões › Sistema SEMINAD).');
  const url = base() + caminho.replace(/^\//, '');
  if (metodo === 'GET' && !semCache) {
    const c = cache.get(url);
    if (c && Date.now() - c.t < 60000) return c.j;
  }
  const r = await fetch(url, { method: metodo, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(
      r.status === 401 ? 'O token do Sistema SEMINAD é inválido ou foi revogado. Gere outro em Administrador › API.' : r.status === 403 ? `O token do sistema não tem permissão para isso (${j.detail || 'escopo'}). Marque todos os escopos ao criar o token.` : r.status === 404 ? j.detail || 'Não encontrado no sistema.' : j.detail || `O sistema respondeu ${r.status}.`
    );
    e.status = r.status;
    throw e;
  }
  if (metodo === 'GET') cache.set(url, { t: Date.now(), j });
  return j;
}

export async function buscarAluno(identificador) {
  try {
    return await api(`alunos/buscar/?identificador=${encodeURIComponent(String(identificador).trim())}`);
  } catch (e) {
    if (e.status === 404 || e.status === 409) return null; // 409: mais de um aluno com esse nome
    throw e;
  }
}

// Acha o aluno pelo número do WhatsApp (com e sem 55, com e sem o 9)
export async function alunoDoWhatsapp(jid) {
  let d = so(String(jid).split('@')[0]);
  if (d.length < 10) return null;
  const local = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  const tentativas = [local, '55' + local];
  if (local.length === 10) tentativas.push(local.slice(0, 2) + '9' + local.slice(2));
  if (local.length === 11) tentativas.push(local.slice(0, 2) + local.slice(3));
  // v5.1: o Sistema compara o telefone escrito do jeito que foi cadastrado; tenta também os formatos mais comuns
  for (const n of [...tentativas]) {
    if (n.length !== 10 && n.length !== 11) continue;
    const dd = n.slice(0, 2), r = n.slice(2), a = r.slice(0, r.length - 4), b = r.slice(-4);
    tentativas.push(`(${dd}) ${a}-${b}`, `${dd} ${a}-${b}`, `${dd} ${a} ${b}`, `(${dd})${a}-${b}`, `${dd}${a}-${b}`);
  }
  for (const t of [...new Set(tentativas)]) {
    const a = await buscarAluno(t);
    if (a && chave(a.telefone) === chave(local)) return a;
  }
  return null;
}

export const aluno = (id) => api(`alunos/${encodeURIComponent(id)}/`);
export const notas = (id) => api(`alunos/${encodeURIComponent(id)}/notas/`);
export const financeiro = (id) => api(`alunos/${encodeURIComponent(id)}/financeiro/`, { semCache: true });
export const pendentes = ({ status = 'overdue', page = 1, page_size = 100 } = {}) => api(`financeiro/pendentes/?status=${status}&page=${page}&page_size=${page_size}`, { semCache: true });

// Aceita os formatos de resposta mais comuns da API (results, items, data, parcelas ou lista direta)
export function listaDe(r) {
  if (Array.isArray(r)) return r;
  for (const k of ['results', 'items', 'data', 'parcelas', 'installments', 'pendentes']) if (Array.isArray(r?.[k])) return r[k];
  if (r?.data && typeof r.data === 'object') return listaDe(r.data);
  return [];
}
function normalizarParcela(p) {
  const al = p.aluno || p.student || p.aluno_info || {};
  return {
    ...p,
    aluno: { id: al.id ?? p.aluno_id ?? p.student_id, nome: al.nome || al.name || p.aluno_nome || p.student_name, telefone: al.telefone || al.phone || al.whatsapp || p.telefone },
    title: p.title || p.titulo || p.descricao,
    due_date: p.due_date || p.vencimento || p.data_vencimento,
    amount_display: p.amount_display || p.valor_display || p.valor || p.amount,
    status: p.status,
  };
}

export async function todosPendentes(status = 'all') {
  const todos = [];
  for (let page = 1; page <= 20; page++) {
    const r = await pendentes({ status, page });
    const itens = listaDe(r);
    todos.push(...itens.map(normalizarParcela));
    const total = r.total_pages || r.num_pages || r.pages || (r.count && r.page_size ? Math.ceil(r.count / r.page_size) : 0);
    if (!itens.length || (total ? page >= total : !r.next)) break;
  }
  return todos;
}

export async function gerarLink(alunoId, parcelaId, metodo = 'pix') {
  if (!['pix', 'boleto', 'card'].includes(metodo)) throw new Error('Forma de pagamento inválida (pix, boleto ou card).');
  const r = await api(`alunos/${encodeURIComponent(alunoId)}/financeiro/parcelas/${encodeURIComponent(parcelaId)}/link-pagamento/`, { metodo: 'POST', corpo: { payment_method: metodo } });
  return r.checkout_url;
}

// ---------- Versões resumidas, prontas para o atendente ----------
export function resumoAluno(a) {
  if (!a) return null;
  const cursos = Object.entries(a.cursos || {}).flatMap(([tipo, l]) => (l || []).map((c) => `${c.titulo} (${{ seminad_ead: 'EAD', seminad_pres: 'Presencial', extracurriculares: 'Extracurricular', salas_ebd: 'EBD' }[tipo] || tipo})`));
  return { id: a.id, nome: a.nome, email: a.email, codigo: a.codigo_sistema, ativo: a.ativo, suspenso: a.suspenso, cursos };
}

export function resumoNotas(n) {
  return {
    aluno: n.student_name,
    cursos: (n.courses || []).map((c) => ({
      curso: c.title,
      progresso: `${c.progress_percent}% (${c.completed_lessons}/${c.total_lessons} aulas)`,
      media: c.summary?.general_average_label,
      frequencia: c.summary?.general_frequency_label,
      aprovadas: c.summary?.approved_count,
      pendentes: c.summary?.pending_count,
      reprovadas: c.summary?.failed_count,
      avaliacoes: (c.modules || []).flatMap((m) => (m.rows || []).map((r) => `${m.title}: ${r.title} = ${r.note_value ?? '-'} (${r.status_label})`)).slice(0, 30),
    })),
  };
}

export function resumoFinanceiro(f) {
  return {
    emAberto: f.open_count,
    pagas: f.paid_count,
    parcelas: (f.open_installments || []).map((p) => ({ parcelaId: p.id, titulo: p.title, situacao: p.status_label, vencimento: p.due_date?.split('-').reverse().join('/'), valor: p.amount_display, formas: (p.checkout_options || []).map((o) => `${o.method_label}: ${o.amount_display}`).join(' · '), metodos: (p.checkout_options || []).map((o) => o.method) })),
  };
}

// ---------- Lista de alunos (endpoint pedido ao TI) ----------
// Espera GET alunos/?curso_tipo=seminad_ead|seminad_pres&page=N com os campos de "Buscar aluno" mais "ultimo_acesso".
// Enquanto o TI não criar, devolve um erro claro (codigo: 'precisa_ti').
export async function listarAlunos({ tipo = '' } = {}) {
  const todos = [];
  for (let page = 1; page <= 50; page++) {
    let r;
    try {
      r = await api(`alunos/?page=${page}&page_size=100${tipo ? `&curso_tipo=${encodeURIComponent(tipo)}` : ''}`, { semCache: true });
    } catch (e) {
      if ([404, 405, 400].includes(e.status)) {
        const x = new Error('O sistema do SEMINAD ainda não tem a lista de alunos para a Central (o TI precisa criar o endpoint GET /alunos/).');
        x.codigo = 'precisa_ti';
        throw x;
      }
      throw e;
    }
    const itens = listaDe(r);
    todos.push(...itens);
    const total = r.total_pages || (r.count && r.page_size ? Math.ceil(r.count / r.page_size) : 0);
    if (!itens.length || (total ? page >= total : !r.next)) break;
  }
  return tipo ? todos.filter((a) => !a.cursos || (a.cursos[tipo] || []).length) : todos;
}

// Data do último acesso, aceitando os nomes de campo mais prováveis
export function ultimoAcesso(a) {
  const v = a?.ultimo_acesso || a?.last_access || a?.last_login || a?.ultimo_login || a?.ultima_atividade;
  return v ? new Date(v) : null;
}

const cacheBusca = new Map();
// Busca pelo telefone com cache de 6 horas (rotinas semanais varrem muitos números)
export async function alunoPeloTelefone(tel) {
  const k = chave(tel);
  if (!k) return null;
  const c = cacheBusca.get(k);
  if (c && Date.now() - c.t < 6 * 3600e3) return c.a;
  let a = null;
  try {
    a = await alunoDoWhatsapp(tel);
  } catch {
    a = null;
  }
  cacheBusca.set(k, { t: Date.now(), a });
  return a;
}
