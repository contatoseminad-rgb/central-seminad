// v5.1: Confirmação de pagamento. De hora em hora compara as parcelas em aberto no Sistema SEMINAD.
// Quando uma parcela some da lista E o número de parcelas pagas do aluno aumenta no Sistema,
// o pagamento foi registrado pelo próprio Sistema: a Central agradece ao aluno pelo WhatsApp.
// Parcela que some sem aumentar as pagas (cancelada, abonada) não gera mensagem, só registro.
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';
import { modoDe, ajustes } from './funcoes.js';
import { podeEnviarAgora } from './horarios.js';
import { sistemaLigado, todosPendentes, financeiro } from './sistema.js';
import { criarAprovacao, contatoComDiretor } from './filas.js';
import { pessoaDoContato } from './crm.js';

const FUNCAO = 'tesouraria.confirmacao';
const dados = arquivoJson('confirmacao', {
  abertas: {}, // parcelaId -> { alunoId, nome, telefone, titulo, valor, vencimento }
  pagas: {}, // alunoId -> paid_count conhecido
  aAvisar: [], // avisos que esperam o horário de envio
  iniciado: false,
  ultimaVerificacao: null,
  ultimoErro: null,
});

const so = (t) => String(t || '').replace(/\D/g, '');
const primeiro = (n) => {
  const p = String(n || '').trim().split(/\s+/)[0] || '';
  return p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : '';
};
const dataBR = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');

let whatsappDeTeste = null;
export function _usarWhatsappDeTeste(w) {
  whatsappDeTeste = w;
}

export function textoConfirmacao(nome, parcelas) {
  const n = primeiro(nome);
  const lista = parcelas.map((p) => `- ${p.titulo}${p.vencimento ? ` (venc. ${dataBR(p.vencimento)})` : ''}`).join('\n');
  const uma = parcelas.length === 1;
  return `Graça e paz${n ? `, ${n}` : ''}! 🙏 Aqui é a Milla, da Secretaria do SEMINAD.\n\nO sistema do SEMINAD registrou o pagamento ${uma ? 'da sua parcela' : 'das suas parcelas'}:\n${lista}\n\nMuito obrigado pela pontualidade e pela confiança! Qualquer dúvida, estou por aqui.\n\nEstude a Bíblia com propósito.`;
}

async function contaPagas(alunoId) {
  const f = await financeiro(alunoId);
  return { pagas: Number(f.paid_count ?? 0), abertas: new Set((f.open_installments || []).map((p) => p.id)) };
}

async function avisar(item) {
  const { resolverDestino, enviarTexto } = whatsappDeTeste || (await import('./whatsapp.js'));
  const destino = String(item.telefone).trim().startsWith('+') ? item.telefone : so(item.telefone);
  const jid = await resolverDestino(destino);
  const ficha = pessoaDoContato(jid);
  if (ficha && (ficha.tags || []).some((t) => /nao-enviar/.test(t))) return 'marca de não enviar';
  if (contatoComDiretor(jid)) return 'conversa com o Diretor';
  if (ajustes().ignorados && ajustes().ignorados.split(/[,;\n]/).some((x) => so(x).length >= 8 && jid.includes(so(x).slice(-8)))) return 'número ignorado';
  const texto = textoConfirmacao(item.nome, item.parcelas);
  if (modoDe(FUNCAO) === 'rascunho') {
    criarAprovacao({ funcao: FUNCAO, departamento: 'tesouraria', contato: jid, nome: item.nome, texto, motivo: 'Pagamento registrado no Sistema' });
    return 'rascunho';
  }
  await enviarTexto(jid, texto, { doAtendente: true });
  registrar('tesouraria', 'Pagamento registrado no Sistema: aluno avisado', item.parcelas.map((p) => p.titulo).join(' · ').slice(0, 200), item.nome);
  return 'enviado';
}

// Uma rodada
export async function verificarPagamentos() {
  if (!sistemaLigado() || modoDe(FUNCAO) === 'desligado') return { pulado: true };
  const d = dados.get();
  const lista = await todosPendentes('all');
  const atuais = {};
  for (const p of lista) {
    if (!p.id || !p.aluno?.id) continue;
    atuais[p.id] = { alunoId: p.aluno.id, nome: p.aluno.nome || '', telefone: p.aluno.telefone || '', titulo: p.title || `Parcela ${p.id}`, valor: p.amount_display || '', vencimento: p.due_date || '' };
  }
  // Base de parcelas pagas de quem tem parcela em aberto (no máximo 15 consultas novas por rodada)
  let consultas = 0;
  for (const a of new Set(Object.values(atuais).map((x) => x.alunoId))) {
    if (d.pagas[a] !== undefined || consultas >= 15) continue;
    try {
      d.pagas[a] = (await contaPagas(a)).pagas;
    } catch { /* tenta na próxima */ }
    consultas++;
  }
  const relatorio = { sumiram: 0, pagas: 0, semMensagem: 0 };
  if (d.iniciado) {
    const sumiram = {};
    for (const [id, x] of Object.entries(d.abertas)) if (!atuais[id]) (sumiram[x.alunoId] ||= []).push({ id: Number(id), ...x });
    for (const [alunoId, parcelas] of Object.entries(sumiram)) {
      relatorio.sumiram += parcelas.length;
      const antes = d.pagas[alunoId];
      let agora;
      try {
        agora = await contaPagas(alunoId);
      } catch {
        for (const p of parcelas) atuais[p.id] = d.abertas[p.id]; // tenta de novo na próxima rodada
        continue;
      }
      const pagas = parcelas.filter((p) => !agora.abertas.has(p.id));
      const aumento = antes === undefined ? 0 : agora.pagas - antes;
      d.pagas[alunoId] = agora.pagas;
      if (aumento > 0 && pagas.length) {
        const confirmadas = pagas.slice(0, aumento);
        relatorio.pagas += confirmadas.length;
        if (confirmadas[0].telefone) d.aAvisar.push({ nome: confirmadas[0].nome, telefone: confirmadas[0].telefone, parcelas: confirmadas.map((p) => ({ titulo: p.titulo, vencimento: p.vencimento })), quando: new Date().toISOString() });
        else registrar('tesouraria', 'Pagamento registrado no Sistema (aluno sem telefone)', confirmadas.map((p) => p.titulo).join(' · ').slice(0, 200), confirmadas[0].nome);
      } else {
        relatorio.semMensagem += parcelas.length;
        registrar('tesouraria', 'Parcela saiu da lista sem pagamento novo (cancelada ou abonada)', parcelas.map((p) => p.titulo).join(' · ').slice(0, 200), parcelas[0].nome);
      }
    }
  }
  d.abertas = atuais;
  d.iniciado = true;
  d.ultimaVerificacao = new Date().toISOString();
  // Envia os avisos só no horário de envio; avisos com mais de 3 dias são descartados
  if (podeEnviarAgora()) {
    const fila = d.aAvisar;
    d.aAvisar = [];
    for (const item of fila) {
      if (Date.now() - new Date(item.quando).getTime() > 3 * 86400e3) continue;
      try {
        const r = await avisar(item);
        if (r === 'enviado' || r === 'rascunho') await new Promise((ok) => setTimeout(ok, whatsappDeTeste ? 0 : 8000));
      } catch (e) {
        registrar('tesouraria', 'Aviso de pagamento falhou', e.message.slice(0, 160), item.nome);
      }
    }
  }
  dados.salvar();
  return relatorio;
}

export function painelConfirmacao() {
  const d = dados.get();
  return { modo: modoDe(FUNCAO), acompanhando: Object.keys(d.abertas).length, aguardandoHorario: d.aAvisar.length, ultimaVerificacao: d.ultimaVerificacao, ultimoErro: d.ultimoErro };
}

let timer = null;
export function iniciarConfirmacao() {
  if (timer) return;
  const rodar = async () => {
    try {
      const { statusWhatsapp } = await import('./whatsapp.js');
      if (statusWhatsapp().situacao !== 'conectado') return;
      await verificarPagamentos();
      dados.get().ultimoErro = null;
    } catch (e) {
      dados.get().ultimoErro = { quando: new Date().toISOString(), mensagem: e.message };
      dados.salvar();
      console.error('[confirmacao]', e.message);
    }
  };
  setTimeout(rodar, 4 * 60 * 1000);
  timer = setInterval(rodar, 60 * 60 * 1000);
}
