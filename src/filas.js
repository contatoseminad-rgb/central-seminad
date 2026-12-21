// Duas filas para o Diretor: respostas em rascunho esperando aprovação e conversas que precisam dele.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';

const filas = arquivoJson('filas', { aprovacoes: [], diretor: [] });

// ---------- Aprovações (modo rascunho) ----------
export function criarAprovacao({ funcao, departamento, contato, nome, texto, motivo }) {
  const lista = filas.get().aprovacoes;
  const existente = lista.find((a) => a.contato === contato && a.funcao === funcao);
  if (existente) Object.assign(existente, { texto, criado: new Date().toISOString(), motivo });
  else lista.push({ id: novoId(), funcao, departamento, contato, nome, texto, motivo, criado: new Date().toISOString() });
  filas.salvar();
  registrar(departamento, 'Rascunho para aprovar', texto.slice(0, 120), nome || contato);
}

export function listarAprovacoes() {
  return [...filas.get().aprovacoes].reverse();
}

export function tirarAprovacao(id) {
  const lista = filas.get().aprovacoes;
  const i = lista.findIndex((a) => a.id === id);
  if (i < 0) return null;
  const [a] = lista.splice(i, 1);
  filas.salvar();
  return a;
}

// ---------- Precisa do Diretor ----------
export function encaminharAoDiretor({ departamento, contato, nome, resumo }) {
  const lista = filas.get().diretor;
  if (!lista.some((d) => d.contato === contato && !d.resolvido)) {
    lista.push({ id: novoId(), departamento, contato, nome, resumo, criado: new Date().toISOString(), resolvido: false });
    filas.salvar();
  }
  registrar(departamento, 'Encaminhado ao Diretor', resumo, nome || contato);
}

export function listarDiretor() {
  return filas.get().diretor.filter((d) => !d.resolvido).reverse();
}

export function contatoComDiretor(contato) {
  return filas.get().diretor.some((d) => d.contato === contato && !d.resolvido);
}

export function resolverDiretor(id) {
  const d = filas.get().diretor.find((x) => x.id === id);
  if (d) {
    d.resolvido = true;
    d.resolvidoEm = new Date().toISOString();
    filas.salvar();
    registrar(d.departamento, 'Pendência resolvida, devolvida à Central', d.resumo, d.nome || d.contato);
  }
  return listarDiretor();
}
