// Guarda conversas e mensagens em um arquivo JSON simples (data/conversas.json).
// Leve de propósito: para volumes maiores, troque por um banco (SQLite) sem mexer no resto.
import fs from 'node:fs';
import path from 'node:path';

const PASTA = process.env.PASTA_DADOS || path.resolve('data');
const ARQUIVO = path.join(PASTA, 'conversas.json');
const LIMITE_POR_CONVERSA = Number(process.env.LIMITE_MENSAGENS_POR_CONVERSA || 300);

fs.mkdirSync(PASTA, { recursive: true });

let dados = { conversas: {} };
try {
  dados = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'));
} catch {
  /* primeiro uso */
}

let salvarAgendado = null;
function salvar() {
  if (salvarAgendado) return;
  salvarAgendado = setTimeout(() => {
    salvarAgendado = null;
    const tmp = ARQUIVO + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(dados));
    fs.renameSync(tmp, ARQUIVO);
  }, 1000);
}

export function registrarMensagem({ jid, nome, id, deMim, texto, horario }) {
  const c = (dados.conversas[jid] ||= { jid, nome: null, naoLidas: 0, mensagens: [] });
  if (nome && !deMim) c.nome = nome;
  if (c.mensagens.some((m) => m.id === id)) return;
  c.mensagens.push({ id, deMim, texto, horario });
  c.mensagens.sort((a, b) => a.horario - b.horario);
  if (c.mensagens.length > LIMITE_POR_CONVERSA) c.mensagens.splice(0, c.mensagens.length - LIMITE_POR_CONVERSA);
  c.atualizadoEm = Math.max(c.atualizadoEm || 0, horario);
  c.naoLidas = deMim ? 0 : c.naoLidas + 1; // respondeu = conversa lida
  salvar();
}

export function listarConversas({ limite = 20, apenasNaoLidas = false } = {}) {
  return Object.values(dados.conversas)
    .filter((c) => !apenasNaoLidas || c.naoLidas > 0)
    .sort((a, b) => (b.atualizadoEm || 0) - (a.atualizadoEm || 0))
    .slice(0, limite)
    .map((c) => ({
      contato: c.jid,
      nome: c.nome,
      naoLidas: c.naoLidas,
      ultimaMensagem: c.mensagens.at(-1)?.texto ?? null,
      atualizadoEm: c.atualizadoEm ? new Date(c.atualizadoEm).toISOString() : null,
    }));
}

export function encontrarConversa(busca) {
  if (dados.conversas[busca]) return dados.conversas[busca];
  const digitos = String(busca).replace(/\D/g, '');
  const termo = String(busca).toLowerCase();
  return Object.values(dados.conversas).find(
    (c) => (digitos.length >= 8 && c.jid.includes(digitos)) || (c.nome && c.nome.toLowerCase().includes(termo))
  );
}

export function lerMensagens(jid, limite = 30) {
  const c = dados.conversas[jid];
  if (!c) return null;
  c.naoLidas = 0;
  salvar();
  return {
    contato: c.jid,
    nome: c.nome,
    mensagens: c.mensagens.slice(-limite).map((m) => ({
      quem: m.deMim ? 'SEMINAD' : c.nome || 'Contato',
      texto: m.texto,
      horario: new Date(m.horario).toISOString(),
    })),
  };
}

// Troca o texto de uma mensagem já guardada (ex.: áudio transcrito, comprovante lido)
export function atualizarTexto(jid, id, texto) {
  const m = dados.conversas[jid]?.mensagens.find((x) => x.id === id);
  if (m) {
    m.texto = texto;
    salvar();
  }
}

// Últimas mensagens de uma conversa, sem marcar como lida (usado pelo atendente automático)
export function historico(jid, limite = 20) {
  return (dados.conversas[jid]?.mensagens || []).slice(-limite).filter((m) => m.texto);
}

export function buscarMensagens(termo, limite = 30) {
  const t = termo.toLowerCase();
  const achados = [];
  for (const c of Object.values(dados.conversas)) {
    for (const m of c.mensagens) {
      if (m.texto && m.texto.toLowerCase().includes(t)) {
        achados.push({ contato: c.jid, nome: c.nome, quem: m.deMim ? 'SEMINAD' : 'Contato', texto: m.texto, horario: m.horario });
      }
    }
  }
  return achados
    .sort((a, b) => b.horario - a.horario)
    .slice(0, limite)
    .map((a) => ({ ...a, horario: new Date(a.horario).toISOString() }));
}

// Todas as conversas com as últimas mensagens (usado para achar quem espera resposta)
export function conversasBrutas() {
  return Object.values(dados.conversas);
}
