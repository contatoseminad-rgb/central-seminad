// Comunicados em massa: o Diretor escreve, a Central mostra para quem vai e só envia depois do "pode mandar".
// Públicos: grupos (posta no próprio grupo), participantes (no privado de cada membro dos grupos),
// presencial (todos os grupos presenciais), inadimplentes, ead/todos (precisa do endpoint do TI) e números avulsos.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { listarGrupos } from './whatsapp.js';
import { sistemaLigado, todosPendentes, listarAlunos, alunoPeloTelefone } from './sistema.js';
import { enfileirar, cancelarLote } from './envios.js';
import { todosGruposPresenciais } from './academico.js';
import { lerDocumento } from './documentos.js';
import { ajustes } from './funcoes.js';
import { listarEquipe } from './equipe.js';
import { todasPessoas } from './crm.js';

const dados = arquivoJson('comunicados', { lista: [] });
const so = (t) => String(t || '').replace(/\D/g, '');
const sem = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const chaveTel = (t) => {
  let d = so(t);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
};
const comDDI = (t) => {
  const d = so(t);
  if (String(t).trim().startsWith('+')) return '+' + d; // número do exterior: mantém como veio
  return d.length <= 11 ? '55' + d : d;
};

export const PUBLICOS = {
  grupos: 'Postar nos grupos cujo nome contém o filtro',
  participantes: 'No privado de cada pessoa dos grupos cujo nome contém o filtro',
  presencial: 'No privado de todos os alunos dos grupos presenciais',
  inadimplentes: 'Alunos com parcela vencida no sistema',
  ead: 'Todos os alunos EAD (precisa do endpoint do TI)',
  todos: 'Todos os alunos do sistema (precisa do endpoint do TI)',
  numeros: 'Lista de números informada',
};

export function listarComunicados() {
  return [...dados.get().lista].reverse().slice(0, 50);
}

function casa() {
  const s = new Set([chaveTel(ajustes().whatsappDiretor)]);
  for (const m of listarEquipe()) s.add(chaveTel(m.whatsapp));
  return s;
}

async function montarDestinos(c) {
  const fora = casa();
  const filtros = String(c.filtro || '').split(/[,;]/).map(sem).map((x) => x.trim()).filter(Boolean);
  const casaGrupo = (g) => !filtros.length || filtros.some((f) => sem(g.nome).includes(f));
  if (c.publico === 'grupos') {
    const gs = (await listarGrupos({ novo: true })).filter(casaGrupo);
    return gs.map((g) => ({ destino: g.id, nome: `Grupo ${g.nome}`, grupo: true }));
  }
  // Quem nunca recebe comunicado: marcas de não enviar, não cobrar, cancelados/rescindidos e números ignorados
  const bloqTel = new Set();
  const bloqJid = new Set();
  for (const f of todasPessoas()) {
    if (!(f.tags || []).some((t) => /nao-enviar|nao-cobrar|matricula-cancelada|contrato-rescindido/.test(t))) continue;
    const k = chaveTel(f.telefone);
    if (k) bloqTel.add(k);
    if (f.contato) bloqJid.add(f.contato);
  }
  for (const x of String(ajustes().ignorados || '').split(/[,;\n]/)) {
    const k = chaveTel(x);
    if (k) bloqTel.add(k);
  }
  const bloqueado = (p) => bloqJid.has(p.destino) || bloqTel.has(chaveTel(p.telefone));
  let pessoas = [];
  if (c.publico === 'participantes' || c.publico === 'presencial') {
    const gs = c.publico === 'presencial' ? await todosGruposPresenciais() : (await listarGrupos({ novo: true })).filter(casaGrupo);
    for (const g of gs) for (const p of g.participantes) pessoas.push({ destino: p.jid, telefone: p.telefone, nome: '' });
  } else if (c.publico === 'inadimplentes') {
    for (const p of await todosPendentes('overdue')) if (p.aluno?.telefone) pessoas.push({ destino: comDDI(p.aluno.telefone), telefone: p.aluno.telefone, nome: p.aluno.nome });
  } else if (c.publico === 'ead' || c.publico === 'todos') {
    for (const a of await listarAlunos({ tipo: c.publico === 'ead' ? 'seminad_ead' : '' })) if (a.telefone && a.ativo !== false) pessoas.push({ destino: comDDI(a.telefone), telefone: a.telefone, nome: a.nome });
  } else if (c.publico === 'numeros') {
    for (const n of String(c.numeros || '').split(/[\s,;]+/)) if (so(n).length >= 10) pessoas.push({ destino: comDDI(n), telefone: n, nome: '' });
  } else throw new Error('Público inválido.');
  const vistos = new Set();
  return pessoas.filter((p) => {
    const k = chaveTel(p.telefone) || p.destino;
    if (fora.has(k) || vistos.has(k) || bloqueado(p)) return false;
    vistos.add(k);
    return true;
  });
}

// Cria o comunicado e devolve a prévia. Nada é enviado aqui.
export async function criarComunicado({ texto, publico, filtro = '', numeros = '', documento = '', titulo = '' }) {
  if (!String(texto || '').trim()) throw new Error('Escreva o texto do comunicado.');
  if (!PUBLICOS[publico]) throw new Error(`Público inválido. Use: ${Object.keys(PUBLICOS).join(', ')}.`);
  if (documento) lerDocumento(documento); // confere se existe
  const c = { id: novoId(), titulo: titulo || String(texto).split('\n')[0].slice(0, 60), texto: String(texto).slice(0, 4000), publico, filtro, numeros, documento, status: 'aguardando', criado: new Date().toISOString() };
  const destinos = await montarDestinos(c);
  if (!destinos.length) throw new Error('Nenhum destinatário encontrado para esse público. Confira o filtro ou o nome dos grupos.');
  c.total = destinos.length;
  c.amostra = destinos.slice(0, 8).map((d) => d.nome || d.telefone || d.destino);
  dados.get().lista.push(c);
  dados.salvar();
  registrar('secretaria', 'Comunicado aguardando aprovação', `${c.titulo} · ${c.total} destino(s)`);
  return { id: c.id, publico: PUBLICOS[publico], total: c.total, exemplos: c.amostra, texto: c.texto, documento: c.documento || null, aviso: 'Nada foi enviado. Confirme com o Diretor e chame confirmar_comunicado.' };
}

// Personaliza {nome} e coloca na fila de envio (respeita horário e ritmo seguro)
export async function confirmarComunicado(id) {
  const c = dados.get().lista.find((x) => x.id === id);
  if (!c) throw new Error('Comunicado não encontrado.');
  if (c.status !== 'aguardando') throw new Error(`Este comunicado já está ${c.status}.`);
  const destinos = await montarDestinos(c);
  const itens = [];
  for (const d of destinos) {
    let nome = d.nome;
    if (!nome && !d.grupo && d.telefone && sistemaLigado() && /\{nome\}/i.test(c.texto)) nome = (await alunoPeloTelefone(d.telefone))?.nome || '';
    const primeiro = String(nome || '').split(' ')[0];
    const texto = c.texto.replace(/,?\s*\{nome\}/gi, primeiro ? (m) => m.replace(/\{nome\}/i, primeiro) : '').trim();
    itens.push({ destino: d.destino, nome: d.nome || d.telefone || '', texto, documento: c.documento || '', comunicado: c.id });
  }
  const { lote } = enfileirar(itens, `Comunicado: ${c.titulo}`);
  Object.assign(c, { status: 'enviando', lote, confirmado: new Date().toISOString(), total: itens.length });
  dados.salvar();
  return { ok: true, naFila: itens.length, aviso: 'Enviando aos poucos (uma mensagem a cada 10 segundos), só entre o horário de envio definido em Ajustes.' };
}

export function cancelarComunicado(id) {
  const c = dados.get().lista.find((x) => x.id === id);
  if (!c) throw new Error('Comunicado não encontrado.');
  const r = c.lote ? cancelarLote(c.lote) : { cancelados: 0 };
  c.status = 'cancelado';
  dados.salvar();
  return { ok: true, ...r };
}

export async function gruposDisponiveis() {
  return (await listarGrupos({ novo: true })).map((g) => ({ id: g.id, nome: g.nome, participantes: g.participantes.length }));
}
