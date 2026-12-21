// Funil comercial: em que ponto cada interessado está e retornos automáticos em 2 e 7 dias sem resposta.
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';

export const ETAPAS = {
  interessado: 'Interessado',
  conversando: 'Conversando',
  inscrito: 'Inscrito (pagou a inscrição)',
  matriculado: 'Matriculado',
  aluno: 'Já é aluno',
  perdido: 'Desistiu',
};
const ABERTAS = ['interessado', 'conversando'];

const dados = arquivoJson('funil', { contatos: {} });

export function atualizarFunil(jid, nome, etapa, observacao = '') {
  if (!ETAPAS[etapa]) throw new Error('Etapa inválida.');
  const c = (dados.get().contatos[jid] ||= { criado: new Date().toISOString(), retornos: {} });
  const mudou = c.etapa !== etapa;
  c.etapa = etapa;
  if (nome) c.nome = nome;
  if (observacao) c.obs = String(observacao).slice(0, 300);
  c.atualizado = new Date().toISOString();
  dados.salvar();
  if (mudou) registrar('comercial', 'Funil atualizado', `${ETAPAS[etapa]}${observacao ? ' · ' + observacao : ''}`, nome || jid);
  return { ok: true, etapa: ETAPAS[etapa] };
}

// Chamado a cada mensagem: quem escreve de novo zera a contagem de retornos.
export function contatoEscreveu(jid, nome) {
  const c = dados.get().contatos[jid];
  if (!c) return;
  c.ultimaDoContato = Date.now();
  c.retornos = {};
  if (nome) c.nome = nome;
  dados.salvar();
}

export function listarFunil() {
  return Object.entries(dados.get().contatos)
    .map(([contato, c]) => ({ contato, nome: c.nome || '', etapa: c.etapa, etapaNome: ETAPAS[c.etapa], obs: c.obs || '', atualizado: c.atualizado, retornos: c.retornos || {} }))
    .sort((a, b) => (a.atualizado < b.atualizado ? 1 : -1));
}

export function moverNoFunil(contato, etapa) {
  const c = dados.get().contatos[contato];
  return atualizarFunil(contato, c?.nome, etapa);
}

// Contatos que precisam de retorno agora: 2 dias e 7 dias sem responder.
export function retornosPendentes() {
  const agora = Date.now();
  const lista = [];
  for (const [jid, c] of Object.entries(dados.get().contatos)) {
    if (!ABERTAS.includes(c.etapa) || !c.ultimaDoContato) continue;
    const dias = (agora - c.ultimaDoContato) / 86400e3;
    if (dias >= 7 && !c.retornos?.d7) lista.push({ jid, nome: c.nome, qual: 'd7' });
    else if (dias >= 2 && dias < 7 && !c.retornos?.d2) lista.push({ jid, nome: c.nome, qual: 'd2' });
  }
  return lista;
}

export function marcarRetorno(jid, qual) {
  const c = dados.get().contatos[jid];
  if (c) {
    c.retornos = { ...(c.retornos || {}), [qual]: true, ...(qual === 'd7' ? { d2: true } : {}) };
    dados.salvar();
  }
}

export function contagemFunil() {
  const cont = {};
  for (const c of Object.values(dados.get().contatos)) cont[c.etapa] = (cont[c.etapa] || 0) + 1;
  return cont;
}
