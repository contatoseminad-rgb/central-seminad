// CRM do SEMINAD: uma ficha para cada pessoa (interessado, aluno, ex-aluno, parceiro...),
// ligada ao WhatsApp, com curso, mensalidade, histórico e tarefas.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { agoraSP } from './horarios.js';
import { telefoneGuardado } from './lids.js';

export const TIPOS = { interessado: 'Interessado', aluno: 'Aluno', ex_aluno: 'Ex-aluno', parceiro: 'Parceiro', professor: 'Professor', outro: 'Outro' };
const dados = arquivoJson('crm', { pessoas: {}, tarefas: [] });

const so = (t) => String(t || '').replace(/\D/g, '');
function telefoneNormal(t) {
  let d = so(t);
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d;
}

// Mesmo telefone: mesmo DDD e mesmos 8 últimos dígitos (o WhatsApp às vezes tira o 9 da frente)
function mesmoTelefone(a, b) {
  const n = (t) => {
    let d = so(t);
    if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
    return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
  };
  const x = n(a);
  return !!x && x === n(b);
}

// ---------- Busca e vínculo com o WhatsApp ----------
export function pessoaDoContato(jid, nome) {
  const p = Object.values(dados.get().pessoas);
  const porJid = p.find((x) => x.contato === jid);
  if (porJid) return porJid;
  // v5.0: contato com código @lid usa o telefone traduzido
  const dig = jid.endsWith('@s.whatsapp.net') ? so(jid.split('@')[0]) : so(telefoneGuardado(jid) || '');
  if (dig.length >= 10) {
    const porTel = p.find((x) => x.telefone && mesmoTelefone(x.telefone, dig));
    if (porTel) return porTel;
  }
  return null;
}

// v5.0: liga a ficha ao cadastro do Sistema SEMINAD (depois que o aluno se identificou)
export function vincularSistema(pessoaId, { sistemaId, identificador, nome, email, telefone, contato }) {
  const p = dados.get().pessoas[pessoaId];
  if (!p) return null;
  p.sistemaId = sistemaId;
  p.identificadorSistema = String(identificador || '');
  p.tipo = 'aluno';
  if (nome && !p.nome) p.nome = nome;
  if (email && !p.email) p.email = email;
  if (telefone && !p.telefone) p.telefone = telefoneNormal(telefone);
  if (contato) p.contato = contato;
  p.atualizado = new Date().toISOString();
  dados.salvar();
  return p;
}

// Garante uma ficha para quem escreve no WhatsApp (cria como interessado)
export function garantirFicha(jid, nome) {
  let p = pessoaDoContato(jid, nome);
  if (p) {
    if (!p.contato) p.contato = jid;
    if (!p.nome && nome) p.nome = nome;
    dados.salvar();
    return p;
  }
  const dig = jid.endsWith('@s.whatsapp.net') ? so(jid.split('@')[0]) : so(telefoneGuardado(jid) || '');
  p = novaPessoa({ nome: nome || '', telefone: dig, contato: jid, tipo: 'interessado', origem: 'WhatsApp' });
  return p;
}

function novaPessoa(campos) {
  const id = novoId();
  const p = {
    id,
    nome: '',
    telefone: '',
    contato: null,
    email: '',
    tipo: 'interessado',
    curso: '',
    modalidade: '',
    situacao: '',
    mensalidade: { valor: 0, dia: 10, ultimoMesPago: null, ativo: false },
    tags: [],
    obs: '',
    origem: '',
    historico: [],
    criado: new Date().toISOString(),
    atualizado: new Date().toISOString(),
    ...campos,
  };
  dados.get().pessoas[id] = p;
  dados.salvar();
  return p;
}

export function anotar(id, texto) {
  const p = dados.get().pessoas[id];
  if (!p) return;
  p.historico.push({ quando: new Date().toISOString(), texto: String(texto).slice(0, 500) });
  if (p.historico.length > 300) p.historico.splice(0, p.historico.length - 300);
  p.atualizado = new Date().toISOString();
  dados.salvar();
}

// ---------- Mensalidades ----------
function mesAnterior(ym) {
  const [a, m] = ym.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}
function proximoMes(ym) {
  const [a, m] = ym.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}
export function mesAtual() {
  return agoraSP().data.slice(0, 7);
}

// Quantas mensalidades vencidas e não pagas, e qual a mais antiga
export function situacaoFinanceira(p) {
  const m = p.mensalidade || {};
  if (!m.ativo || !m.valor) return { ativo: false, atrasadas: 0, proximoVencimento: null };
  const hoje = agoraSP().data;
  const dia = String(Math.min(Math.max(Number(m.dia) || 10, 1), 28)).padStart(2, '0');
  let mes = m.ultimoMesPago ? proximoMes(m.ultimoMesPago) : mesAtual();
  const vencidas = [];
  for (let i = 0; i < 36; i++) {
    const venc = `${mes}-${dia}`;
    if (venc >= hoje) break;
    vencidas.push({ mes, vencimento: venc });
    mes = proximoMes(mes);
  }
  return {
    ativo: true,
    valor: m.valor,
    atrasadas: vencidas.length,
    maisAntiga: vencidas[0] || null,
    proximoVencimento: `${mes}-${dia}`,
    venceHoje: `${mes}-${dia}` === hoje,
    mesEmAberto: mes,
  };
}

// Resumo curto da ficha para o atendente saber com quem fala (sem expor dados além do necessário)
export function resumoParaAtendente(jid) {
  const p = pessoaDoContato(jid);
  if (!p) return null;
  const sf = situacaoFinanceira(p);
  return {
    id: p.id,
    tipo: TIPOS[p.tipo] || p.tipo,
    curso: p.curso || null,
    modalidade: p.modalidade || null,
    mensalidadesEmAberto: sf.ativo ? sf.atrasadas : null,
    tags: p.tags?.length ? p.tags : undefined,
    obs: p.obs ? p.obs.slice(0, 200) : undefined,
  };
}

export function registrarPagamento(id, mes = null, motivo = 'manual') {
  const p = dados.get().pessoas[id];
  if (!p) throw new Error('Pessoa não encontrada.');
  const sf = situacaoFinanceira(p);
  const alvo = mes || sf.maisAntiga?.mes || sf.mesEmAberto || mesAtual();
  if (!p.mensalidade.ultimoMesPago || alvo > p.mensalidade.ultimoMesPago) p.mensalidade.ultimoMesPago = alvo;
  p.cobranca = { mes: null, enviados: [] };
  anotar(id, `Mensalidade de ${alvo} registrada como paga (${motivo}).`);
  registrar('tesouraria', 'Mensalidade registrada como paga', `${alvo} · ${motivo}`, p.nome || p.telefone);
  return ficha(id);
}

// ---------- Leitura ----------
function resumo(p) {
  const sf = situacaoFinanceira(p);
  return {
    id: p.id,
    nome: p.nome,
    telefone: p.telefone,
    contato: p.contato,
    tipo: p.tipo,
    tipoNome: TIPOS[p.tipo] || p.tipo,
    curso: p.curso,
    modalidade: p.modalidade,
    situacao: p.situacao,
    tags: p.tags,
    atrasadas: sf.atrasadas,
    mensalidade: p.mensalidade,
    atualizado: p.atualizado,
  };
}

export function buscarPessoas({ texto = '', tipo = '', emAtraso = false, tag = '', limite = 200 } = {}) {
  const t = texto.toLowerCase();
  const dig = so(texto);
  return Object.values(dados.get().pessoas)
    .filter((p) => !tipo || p.tipo === tipo)
    .filter((p) => !tag || p.tags.includes(tag))
    .filter((p) => !t || `${p.nome} ${p.email} ${p.curso} ${p.obs} ${p.tags.join(' ')}`.toLowerCase().includes(t) || (dig.length >= 4 && p.telefone.includes(dig)))
    .map(resumo)
    .filter((r) => !emAtraso || r.atrasadas > 0)
    .sort((a, b) => (a.atualizado < b.atualizado ? 1 : -1))
    .slice(0, limite);
}

export function ficha(id) {
  const p = dados.get().pessoas[id];
  if (!p) return null;
  return { ...p, financeiro: situacaoFinanceira(p), tarefas: dados.get().tarefas.filter((t) => t.pessoaId === id) };
}

export function todasPessoas() {
  return Object.values(dados.get().pessoas);
}

export function contagemCRM() {
  const c = { total: 0, emAtraso: 0 };
  for (const p of Object.values(dados.get().pessoas)) {
    c.total++;
    c[p.tipo] = (c[p.tipo] || 0) + 1;
    if (situacaoFinanceira(p).atrasadas > 0) c.emAtraso++;
  }
  return c;
}

// ---------- Escrita ----------
const CAMPOS = ['nome', 'telefone', 'email', 'tipo', 'curso', 'modalidade', 'situacao', 'obs', 'tags'];
export function salvarPessoa(campos = {}, autor = 'Diretor') {
  let p = campos.id ? dados.get().pessoas[campos.id] : null;
  const limpos = {};
  for (const c of CAMPOS) if (campos[c] !== undefined) limpos[c] = c === 'tags' ? [].concat(campos.tags).map(String).filter(Boolean).slice(0, 20) : String(campos[c]).slice(0, 2000);
  if (limpos.telefone) limpos.telefone = telefoneNormal(limpos.telefone);
  if (limpos.tipo && !TIPOS[limpos.tipo]) delete limpos.tipo;
  if (!p) {
    if (!limpos.nome && !limpos.telefone) throw new Error('Informe ao menos o nome ou o telefone.');
    p = novaPessoa({ ...limpos, origem: autor });
    registrar('secretaria', 'Ficha criada no CRM', p.nome || p.telefone, autor);
  } else {
    Object.assign(p, limpos);
    p.atualizado = new Date().toISOString();
  }
  if (campos.mensalidade) {
    const m = campos.mensalidade;
    if (m.valor !== undefined) p.mensalidade.valor = Math.max(0, Number(String(m.valor).replace(',', '.')) || 0);
    if (m.dia !== undefined) p.mensalidade.dia = Math.min(Math.max(Number(m.dia) || 10, 1), 28);
    if (m.ultimoMesPago !== undefined) p.mensalidade.ultimoMesPago = /^\d{4}-\d{2}$/.test(m.ultimoMesPago) ? m.ultimoMesPago : null;
    if (m.ativo !== undefined) p.mensalidade.ativo = !!m.ativo;
  }
  if (campos.nota) anotar(p.id, `${autor}: ${campos.nota}`);
  dados.salvar();
  return ficha(p.id);
}

export function apagarPessoa(id) {
  const p = dados.get().pessoas[id];
  if (!p) return;
  delete dados.get().pessoas[id];
  dados.get().tarefas = dados.get().tarefas.filter((t) => t.pessoaId !== id);
  dados.salvar();
  registrar('secretaria', 'Ficha apagada do CRM', p.nome || p.telefone);
}

// ---------- Tarefas ----------
export function novaTarefa({ pessoaId = null, texto, prazo = null, responsavel = 'Diretor' }) {
  if (!texto) throw new Error('Descreva a tarefa.');
  const t = { id: novoId(), pessoaId, texto: String(texto).slice(0, 500), prazo: prazo || null, responsavel, feita: false, criada: new Date().toISOString() };
  dados.get().tarefas.push(t);
  dados.salvar();
  if (pessoaId) anotar(pessoaId, `Tarefa criada: ${t.texto}`);
  return t;
}
export function listarTarefas({ abertas = true } = {}) {
  const pessoas = dados.get().pessoas;
  return dados
    .get()
    .tarefas.filter((t) => !abertas || !t.feita)
    .map((t) => ({ ...t, pessoa: t.pessoaId ? pessoas[t.pessoaId]?.nome || '' : '' }))
    .sort((a, b) => String(a.prazo || '9999').localeCompare(String(b.prazo || '9999')));
}
export function concluirTarefa(id, feita = true) {
  const t = dados.get().tarefas.find((x) => x.id === id);
  if (!t) throw new Error('Tarefa não encontrada.');
  t.feita = !!feita;
  t.concluida = feita ? new Date().toISOString() : null;
  dados.salvar();
  if (t.pessoaId && feita) anotar(t.pessoaId, `Tarefa concluída: ${t.texto}`);
  return listarTarefas();
}

// ---------- Planilhas ----------
function separar(linha, sep) {
  const out = [];
  let atual = '';
  let aspas = false;
  for (const ch of linha) {
    if (ch === '"') aspas = !aspas;
    else if (ch === sep && !aspas) {
      out.push(atual);
      atual = '';
    } else atual += ch;
  }
  out.push(atual);
  return out.map((s) => s.trim());
}
const ALIAS = {
  nome: ['nome', 'aluno', 'name', 'nome completo'],
  telefone: ['telefone', 'celular', 'whatsapp', 'fone', 'phone', 'contato'],
  email: ['email', 'e-mail'],
  tipo: ['tipo'],
  curso: ['curso', 'programa'],
  modalidade: ['modalidade'],
  situacao: ['situacao', 'situação', 'status'],
  valor: ['valor', 'mensalidade', 'valor mensalidade'],
  dia: ['vencimento', 'dia', 'dia vencimento', 'dia de vencimento'],
  pago: ['pago ate', 'pago até', 'ultimo mes pago', 'último mês pago', 'ultimo pago'],
  tags: ['tags', 'etiquetas'],
  obs: ['obs', 'observacao', 'observação', 'observacoes'],
};

export function importarPlanilha(texto) {
  const linhas = String(texto).replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (linhas.length < 2) throw new Error('A planilha precisa de uma linha de títulos e ao menos uma pessoa.');
  const sep = (linhas[0].match(/;/g) || []).length >= (linhas[0].match(/,/g) || []).length ? ';' : ',';
  const titulos = separar(linhas[0], sep).map((t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const col = {};
  for (const [campo, nomes] of Object.entries(ALIAS)) {
    const i = titulos.findIndex((t) => nomes.map((n) => n.normalize('NFD').replace(/[̀-ͯ]/g, '')).includes(t));
    if (i >= 0) col[campo] = i;
  }
  if (col.nome === undefined && col.telefone === undefined) throw new Error('Não achei as colunas "nome" ou "telefone" na primeira linha.');
  let criadas = 0;
  let atualizadas = 0;
  for (const linha of linhas.slice(1)) {
    const v = separar(linha, sep);
    const pega = (c) => (col[c] !== undefined ? v[col[c]] || '' : undefined);
    const tel = pega('telefone') ? telefoneNormal(pega('telefone')) : '';
    const existente = Object.values(dados.get().pessoas).find((p) => (tel && p.telefone && mesmoTelefone(p.telefone, tel)) || (pega('email') && p.email && p.email.toLowerCase() === pega('email').toLowerCase()));
    const valor = pega('valor');
    const pagoRaw = pega('pago');
    let pago;
    if (pagoRaw) {
      const m = pagoRaw.match(/(\d{1,2})[/-](\d{4})/) || pagoRaw.match(/(\d{4})-(\d{2})/);
      if (m) pago = m[1].length === 4 ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1].padStart(2, '0')}`;
    }
    const tipoRaw = (pega('tipo') || '').toLowerCase().replace('-', '_').replace(' ', '_');
    const campos = {
      id: existente?.id,
      nome: pega('nome'),
      telefone: tel || undefined,
      email: pega('email'),
      tipo: TIPOS[tipoRaw] ? tipoRaw : existente?.tipo || (valor ? 'aluno' : 'interessado'),
      curso: pega('curso'),
      modalidade: pega('modalidade'),
      situacao: pega('situacao'),
      obs: pega('obs'),
      tags: pega('tags') ? pega('tags').split(/[|/]/).map((s) => s.trim()) : undefined,
    };
    for (const k of Object.keys(campos)) if (campos[k] === undefined || campos[k] === '') delete campos[k];
    if (valor || pega('dia') || pago) {
      campos.mensalidade = {};
      if (valor) campos.mensalidade.valor = String(valor).replace(/[^\d,.]/g, '').replace(/\.(?=\d{3})/g, '').replace(',', '.');
      if (pega('dia')) campos.mensalidade.dia = Number(so(String(pega('dia')).split(/[/-]/)[0]).slice(0, 2)) || 10;
      if (pago) campos.mensalidade.ultimoMesPago = pago;
      campos.mensalidade.ativo = true;
    }
    if (!campos.nome && !campos.telefone && !existente) continue;
    salvarPessoa(campos, 'Importação');
    existente ? atualizadas++ : criadas++;
  }
  registrar('secretaria', 'Planilha importada no CRM', `${criadas} novas, ${atualizadas} atualizadas`);
  return { criadas, atualizadas };
}

export function exportarPlanilha() {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = [['nome', 'telefone', 'email', 'tipo', 'curso', 'modalidade', 'situacao', 'valor', 'vencimento', 'pago ate', 'atrasadas', 'tags', 'obs'].join(';')];
  for (const p of Object.values(dados.get().pessoas)) {
    const sf = situacaoFinanceira(p);
    linhas.push(
      [p.nome, p.telefone, p.email, TIPOS[p.tipo] || p.tipo, p.curso, p.modalidade, p.situacao, p.mensalidade.valor || '', p.mensalidade.dia || '', p.mensalidade.ultimoMesPago || '', sf.atrasadas, p.tags.join('|'), p.obs]
        .map(esc)
        .join(';')
    );
  }
  return '﻿' + linhas.join('\r\n');
}

export function _mesAnterior(ym) {
  return mesAnterior(ym);
}
