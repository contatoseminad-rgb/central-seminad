// Equipe: quem trabalha com o Diretor. A Central (e o Claude) chama essas pessoas pelo WhatsApp
// para pedir serviços, acompanha as respostas e não trata essas conversas como atendimento de aluno.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { modoDe } from './funcoes.js';
import { criarAprovacao } from './filas.js';
import { lerMensagens } from './store.js';
import { podeEnviarAgora } from './horarios.js';

const dados = arquivoJson('equipe', { membros: [], pedidos: [] });
const so = (t) => String(t || '').replace(/\D/g, '');
const chave = (t) => {
  let d = so(t);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
};

export function listarEquipe() {
  return dados.get().membros;
}

export function salvarMembro(c = {}) {
  const d = dados.get();
  let m = c.id && d.membros.find((x) => x.id === c.id);
  if (c.apagar && m) {
    d.membros = d.membros.filter((x) => x.id !== m.id);
    dados.salvar();
    registrar('direcao', 'Pessoa removida da equipe', m.nome);
    return null;
  }
  if (!m) {
    if (!c.nome || so(c.whatsapp).length < 10) throw new Error('Informe o nome e o WhatsApp com DDD.');
    m = { id: novoId(), criado: new Date().toISOString(), ativo: true };
    d.membros.push(m);
  }
  for (const k of ['nome', 'funcao', 'assuntos', 'obs']) if (c[k] !== undefined) m[k] = String(c[k]).slice(0, k === 'assuntos' || k === 'obs' ? 400 : 80).trim();
  if (c.whatsapp !== undefined) {
    m.whatsapp = so(c.whatsapp);
    delete m.jid;
  }
  if (c.ativo !== undefined) m.ativo = !!c.ativo;
  dados.salvar();
  registrar('direcao', 'Equipe atualizada', `${m.nome}${m.funcao ? ' · ' + m.funcao : ''}`);
  return m;
}

// O contato que escreveu é alguém da equipe?
export function membroDoContato(jid, jidAlt) {
  const ks = [jid, jidAlt].filter(Boolean);
  return dados.get().membros.find((m) => ks.some((j) => (m.jid && m.jid === j) || (chave(m.whatsapp) && chave(String(j).split('@')[0]) === chave(m.whatsapp)))) || null;
}

function acharMembro(quem) {
  const q = String(quem || '').toLowerCase().trim();
  const ms = dados.get().membros.filter((m) => m.ativo !== false);
  return ms.find((m) => m.id === quem) || ms.find((m) => m.nome.toLowerCase() === q) || ms.find((m) => m.nome.toLowerCase().includes(q)) || ms.find((m) => (m.funcao || '').toLowerCase().includes(q)) || ms.find((m) => (m.assuntos || '').toLowerCase().includes(q));
}

// Chama a pessoa da equipe pelo WhatsApp com um pedido de serviço
export async function acionarMembro({ quem, pedido, prazo = '', pedidoPor = 'Diretor' }, enviar) {
  const m = acharMembro(quem);
  if (!m) throw new Error(`Não achei "${quem}" na equipe. Cadastre a pessoa em Equipe, no painel.`);
  if (!pedido || pedido.trim().length < 3) throw new Error('Escreva o que precisa ser feito.');
  const primeiro = m.nome.split(' ')[0];
  const texto = `Olá, ${primeiro}! Aqui é a Central SEMINAD, a pedido do Prof. Isaías.\n\n${pedido.trim()}${prazo ? `\n\nPrazo: ${prazo}` : ''}\n\nPor favor, responda por aqui confirmando. Obrigado!`;
  const p = { id: novoId(), membroId: m.id, nome: m.nome, pedido: pedido.trim().slice(0, 1000), prazo, pedidoPor, status: 'enviado', criado: new Date().toISOString() };
  const modo = modoDe('direcao.equipe');
  if (modo === 'desligado') throw new Error('A função "Acionar a equipe" está desligada em Funções › Direção.');
  if (modo === 'rascunho') {
    p.status = 'aguardando aprovação';
    criarAprovacao({ funcao: 'direcao.equipe', departamento: 'direcao', contato: m.whatsapp, nome: m.nome, texto, motivo: `Pedido para ${m.nome} (${m.funcao || 'equipe'})` });
  } else if (!podeEnviarAgora()) {
    // Fora do expediente: não incomoda ninguém. Sai sozinho no começo do próximo expediente.
    p.status = 'agendado';
    p.texto = texto;
    registrar('direcao', 'Pedido à equipe agendado para o expediente', `${m.nome}: ${pedido.slice(0, 100)}`, m.nome);
  } else {
    const r = await enviar(m.whatsapp, texto);
    if (r?.contato) m.jid = r.contato;
    registrar('direcao', 'Equipe acionada', `${m.nome}: ${pedido.slice(0, 100)}`, m.nome);
  }
  dados.get().pedidos.push(p);
  if (dados.get().pedidos.length > 500) dados.get().pedidos.splice(0, 100);
  dados.salvar();
  return { ok: true, para: m.nome, status: p.status, texto };
}

export function listarPedidos({ abertos = false } = {}) {
  return dados
    .get()
    .pedidos.filter((p) => !abertos || !['concluído', 'cancelado'].includes(p.status))
    .slice(-100)
    .reverse();
}

export function mudarPedido(id, status) {
  const p = dados.get().pedidos.find((x) => x.id === id);
  if (!p) throw new Error('Pedido não encontrado.');
  if (['aguardando aprovação', 'agendado', 'enviado', 'confirmado', 'concluído', 'cancelado'].includes(status)) p.status = status;
  dados.salvar();
  return p;
}

// Últimas mensagens que cada pessoa da equipe mandou (para o Claude acompanhar as respostas)
export function respostasDaEquipe() {
  return dados
    .get()
    .membros.filter((m) => m.jid)
    .map((m) => {
      const c = lerMensagens(m.jid, 8);
      return { nome: m.nome, funcao: m.funcao, mensagens: c ? c.mensagens : [] };
    })
    .filter((x) => x.mensagens.length);
}

// Chamado pelo agendador: envia os pedidos que ficaram para o expediente
export async function enviarPedidosAgendados(enviar) {
  if (!podeEnviarAgora()) return 0;
  let n = 0;
  for (const p of dados.get().pedidos.filter((x) => x.status === 'agendado')) {
    const m = dados.get().membros.find((x) => x.id === p.membroId);
    if (!m) continue;
    try {
      const r = await enviar(m.whatsapp, p.texto);
      if (r?.contato) m.jid = r.contato;
      p.status = 'enviado';
      delete p.texto;
      registrar('direcao', 'Equipe acionada', `${m.nome}: ${p.pedido.slice(0, 100)}`, m.nome);
      n++;
    } catch (e) {
      console.error('[equipe]', e.message);
    }
  }
  if (n) dados.salvar();
  return n;
}
