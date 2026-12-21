// v5.0: Captação (ramal de Admissões). Percebe quem se inscreveu pelo link do Sistema SEMINAD,
// mesmo sem ter passado pelo WhatsApp, e acompanha até a inscrição ser paga.
// Hoje: vigia as taxas de INSCRIÇÃO em aberto no Sistema (cadastro concluído e não pago) e percebe quando somem (pagas).
// Quando o TI liberar a lista de inscrições (inclusive as incompletas), usa também essa lista (endpoint inscricoes/).
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';
import { modoDe, ajustes } from './funcoes.js';
import { podeEnviarAgora } from './horarios.js';
import { sistemaLigado, todosPendentes, financeiro, api as apiSistema } from './sistema.js';
import { criarAprovacao, contatoComDiretor, encaminharAoDiretor } from './filas.js';
import { pessoaDoContato, garantirFicha, vincularSistema } from './crm.js';
import { atualizarFunil } from './funil.js';
import { abrirCaso, casoAberto, atualizarCaso } from './ramais.js';
import { historico } from './store.js';

const FUNCAO = 'comercial.captacao';
const dados = arquivoJson('captacao', {
  inscricoes: {}, // chave -> acompanhamento
  config: { lembretesDias: [1, 4], linkGrupoPresencial: '', horasIncompleta: 3 },
  ultimaVerificacao: null,
  endpointInscricoes: 'desconhecido', // desconhecido | existe | precisa_ti
  ultimoErro: null,
});

const so = (t) => String(t || '').replace(/\D/g, '');
const primeiro = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const hoje = () => new Date().toISOString();

export function configCaptacao() {
  return { ...dados.get().config };
}
export function salvarConfigCaptacao(p = {}) {
  const c = dados.get().config;
  if (typeof p.linkGrupoPresencial === 'string') c.linkGrupoPresencial = p.linkGrupoPresencial.trim().slice(0, 300);
  if (Array.isArray(p.lembretesDias)) c.lembretesDias = p.lembretesDias.map(Number).filter((n) => n > 0 && n <= 30).slice(0, 4);
  if (Number(p.horasIncompleta) > 0) c.horasIncompleta = Math.min(72, Number(p.horasIncompleta));
  dados.salvar();
  return configCaptacao();
}

export function painelCaptacao() {
  const d = dados.get();
  const lista = Object.values(d.inscricoes).sort((a, b) => (a.visto < b.visto ? 1 : -1));
  return { modo: modoDe(FUNCAO), config: d.config, ultimaVerificacao: d.ultimaVerificacao, endpointInscricoes: d.endpointInscricoes, ultimoErro: d.ultimoErro, inscricoes: lista.slice(0, 100) };
}

// Inscrições em aberto vindas da lista de parcelas do Sistema
async function inscricoesEmAberto() {
  const parcelas = await todosPendentes('all');
  return parcelas
    .filter((p) => /INSCRI[ÇC][ÃA]O/i.test(p.title || ''))
    .map((p) => ({
      chave: `parcela-${p.id}`,
      origem: 'parcela',
      parcelaId: p.id,
      alunoId: p.aluno?.id,
      nome: p.aluno?.nome || '',
      telefone: so(p.aluno?.telefone),
      titulo: p.title,
      valor: p.amount_display,
      vencimento: p.due_date,
      presencial: /PRESENCIAL|SJRP|MATRIZ/i.test(p.title || ''),
      etapa: 'aguardando_pagamento',
    }));
}

// Lista de inscrições do Sistema (inclusive as incompletas), quando o TI criar o endpoint
async function inscricoesDoSistema() {
  const d = dados.get();
  if (d.endpointInscricoes === 'precisa_ti' && Date.now() - new Date(d.ultimaTentativaEndpoint || 0).getTime() < 24 * 3600e3) return [];
  d.ultimaTentativaEndpoint = hoje();
  try {
    const r = await apiSistema('inscricoes/?page=1&page_size=100', { semCache: true });
    const itens = Array.isArray(r) ? r : r.results || r.items || r.data || [];
    d.endpointInscricoes = 'existe';
    return itens.map((x) => {
      const status = String(x.status || x.situacao || '').toLowerCase();
      const paga = /pag|paid|conclu/.test(status) && !/aguard|pend/.test(status);
      const incompleta = /incomplet|abandon|iniciad|started|draft/.test(status) || (x.etapa && Number(x.etapa) < 3);
      return {
        chave: `inscricao-${x.id}`,
        origem: 'inscricoes',
        alunoId: x.aluno_id || x.aluno?.id || null,
        nome: x.nome || x.aluno?.nome || '',
        telefone: so(x.telefone || x.whatsapp || x.aluno?.telefone),
        titulo: x.curso || x.curso_titulo || 'Curso de Teologia',
        presencial: /presencial/i.test(String(x.modalidade || x.curso || '')),
        etapaCadastro: x.etapa || null,
        criado: x.criado_em || x.created_at || null,
        atualizadoNoSistema: x.atualizado_em || x.updated_at || null,
        etapa: paga ? 'paga' : incompleta ? 'incompleta' : 'aguardando_pagamento',
      };
    });
  } catch (e) {
    if ([404, 405, 400].includes(e.status)) d.endpointInscricoes = 'precisa_ti';
    return [];
  }
}

function textoLembrete(item, nomes, vez) {
  const ola = `Olá, ${nomes}!`;
  if (item.etapa === 'incompleta')
    return `${ola} Aqui é da secretaria do SEMINAD. Vi que você começou sua inscrição no Curso de Teologia e ela ficou pela metade. Posso te ajudar a concluir? Se surgiu alguma dúvida, é só me dizer por aqui.`;
  if (vez === 0)
    return `${ola} Aqui é da secretaria do SEMINAD. Que alegria ver seu cadastro no Curso de Teologia! Falta só o pagamento da inscrição${item.valor ? ` (${item.valor})` : ''} para liberarmos seu acesso. Quer que eu te envie o link de pagamento?`;
  return `${ola} Passando para lembrar que sua inscrição no Curso de Teologia do SEMINAD ainda aguarda o pagamento. Se precisar do link ou tiver alguma dúvida, estou por aqui. Estude a Bíblia com propósito.`;
}

function textoBoasVindas(item, nomes) {
  const grupo = item.presencial && dados.get().config.linkGrupoPresencial ? ` Este é o grupo da sua turma: ${dados.get().config.linkGrupoPresencial}` : '';
  return `Olá, ${nomes}! Aqui é da secretaria do SEMINAD. Recebemos a confirmação da sua inscrição no Curso de Teologia. Seja muito bem-vindo(a)!${grupo} Em breve a secretaria libera seu acesso e te passa os próximos passos. Estude a Bíblia com propósito.`;
}

// Conversa recente com a pessoa (alguém já está atendendo): não puxa assunto, só anota
function conversaAtiva(jid) {
  const m = historico(jid, 1)[0];
  return m && Date.now() - m.horario < 24 * 3600e3;
}

let whatsappDeTeste = null;
export function _usarWhatsappDeTeste(w) {
  whatsappDeTeste = w;
}

async function contatar(grupo, texto, { motivo, caso, mesmoComConversa = false }) {
  const { resolverDestino, enviarTexto } = whatsappDeTeste || (await import('./whatsapp.js'));
  const jid = await resolverDestino(grupo[0].telefone);
  const ficha = pessoaDoContato(jid) || garantirFicha(jid, grupo[0].nome);
  if (ficha) {
    if ((ficha.tags || []).some((t) => /nao-enviar|nao-cobrar/.test(t))) return { pulado: 'marca de não enviar' };
    if (grupo[0].alunoId && !ficha.sistemaId) vincularSistema(ficha.id, { sistemaId: grupo[0].alunoId, identificador: grupo[0].telefone, nome: grupo[0].nome });
  }
  if (contatoComDiretor(jid)) return { pulado: 'conversa com o Diretor' };
  if (ajustes().ignorados && ajustes().ignorados.split(/[,;\n]/).some((x) => so(x).length >= 8 && jid.includes(so(x).slice(-8)))) return { pulado: 'número ignorado' };
  if (!mesmoComConversa && conversaAtiva(jid)) {
    if (casoAberto(jid)) atualizarCaso(jid, { nota: `Captação: ${motivo}` });
    return { pulado: 'conversa em andamento', jid };
  }
  if (caso && !casoAberto(jid)) abrirCaso(jid, { ramal: 'admissoes', bilhete: caso, nome: grupo[0].nome });
  if (modoDe(FUNCAO) === 'rascunho') {
    criarAprovacao({ funcao: FUNCAO, departamento: 'comercial', contato: jid, nome: grupo.map((g) => g.nome).join(' e '), texto, motivo });
    return { rascunho: true, jid };
  }
  await enviarTexto(jid, texto, { doAtendente: true });
  registrar('comercial', `Captação: ${motivo}`, texto.slice(0, 160), grupo.map((g) => g.nome).join(' e '));
  return { enviado: true, jid };
}

// Uma rodada: atualiza a lista, percebe pagamentos e manda os lembretes que estiverem no dia
export async function verificarInscricoes({ forcar = false } = {}) {
  const d = dados.get();
  if (!sistemaLigado()) return { erro: 'Sistema SEMINAD não conectado.' };
  if (modoDe(FUNCAO) === 'desligado' && !forcar) return { desligado: true };
  let abertas = [];
  try {
    abertas = [...(await inscricoesEmAberto()), ...(await inscricoesDoSistema())];
    d.ultimoErro = null;
  } catch (e) {
    d.ultimoErro = { quando: hoje(), mensagem: e.message };
    dados.salvar();
    return { erro: e.message };
  }
  const resumo = { novas: [], pagas: [], lembretes: [], pulados: [] };
  const presentes = new Set(abertas.map((x) => x.chave));

  // novas e atualizadas
  for (const x of abertas) {
    const atual = d.inscricoes[x.chave];
    if (!atual) {
      d.inscricoes[x.chave] = { ...x, visto: hoje(), status: x.etapa, lembretes: [] };
      if (x.etapa !== 'paga') {
        resumo.novas.push(x.nome);
        registrar('comercial', x.etapa === 'incompleta' ? 'Captação: inscrição incompleta percebida' : 'Captação: inscrição aguardando pagamento', `${x.titulo || ''}${x.valor ? ' · ' + x.valor : ''}`, x.nome);
      }
    } else Object.assign(atual, { ...x, visto: atual.visto, lembretes: atual.lembretes, status: atual.status === 'paga' ? 'paga' : x.etapa });
  }

  // pagas: a parcela de inscrição sumiu da lista de abertas (confere no financeiro do aluno) ou o sistema diz "paga"
  const pagasAgora = [];
  for (const item of Object.values(d.inscricoes)) {
    if (item.status === 'paga' || item.status === 'encerrada') continue;
    let paga = item.etapa === 'paga';
    if (!paga && item.origem === 'parcela' && !presentes.has(item.chave)) {
      try {
        const f = await financeiro(item.alunoId);
        paga = !(f.open_installments || []).some((p) => p.id === item.parcelaId);
      } catch {
        paga = false;
      }
      if (!paga) continue;
    }
    if (!paga) continue;
    item.status = 'paga';
    item.pagaEm = hoje();
    resumo.pagas.push(item.nome);
    registrar('comercial', 'Captação: inscrição paga', item.titulo || '', item.nome);
    pagasAgora.push(item);
  }
  // boas-vindas (uma por telefone) e depois o aviso ao Diretor para liberar o acesso
  const pagasPorTelefone = new Map();
  for (const item of pagasAgora) {
    const k = item.telefone || item.chave;
    if (!pagasPorTelefone.has(k)) pagasPorTelefone.set(k, []);
    pagasPorTelefone.get(k).push(item);
  }
  for (const [, itens] of pagasPorTelefone) {
    const nomes = [...new Set(itens.map((x) => primeiro(x.nome)))].join(' e ');
    let jid = null;
    if (itens[0].telefone && podeEnviarAgora()) {
      try {
        const r = await contatar(itens, textoBoasVindas(itens[0], nomes), { motivo: 'boas-vindas após pagamento da inscrição', mesmoComConversa: true });
        jid = r.jid || null;
        if (r.pulado) resumo.pulados.push(`${nomes}: ${r.pulado}`);
      } catch (e) {
        resumo.pulados.push(`${nomes}: ${e.message}`);
      }
    }
    if (!jid && itens[0].telefone) jid = `55${itens[0].telefone.replace(/^55/, '')}@s.whatsapp.net`;
    for (const item of itens) if (jid) atualizarFunil(jid, item.nome, 'inscrito', item.titulo || '');
    if (jid && casoAberto(jid)) atualizarCaso(jid, { proximoPasso: 'inscrição paga; aguardando liberação do acesso' });
    // contato próprio da Captação: a pendência não trava o atendimento da pessoa no WhatsApp
    encaminharAoDiretor({ departamento: 'comercial', contato: `captacao:${itens[0].telefone || itens[0].chave}`, nome: itens.map((x) => x.nome).join(' e '), resumo: `Inscrição paga: ${itens.map((x) => `${x.nome} (${x.titulo || 'Curso de Teologia'})`).join('; ')}. Liberar o acesso${itens.some((x) => x.presencial) ? ' e incluir no grupo da turma' : ''}.` });
  }

  // lembretes de quem ainda não pagou (agrupa quem usa o mesmo telefone, como familiares)
  if (podeEnviarAgora()) {
    const porTelefone = new Map();
    for (const item of Object.values(d.inscricoes)) {
      if (!['aguardando_pagamento', 'incompleta'].includes(item.status) || !item.telefone) continue;
      const dias = d.config.lembretesDias;
      const vez = (item.lembretes || []).length;
      if (vez >= dias.length) continue;
      // inscrição antiga (vencimento já passou) conta desde o vencimento: o primeiro contato sai já na próxima rodada
      const venc = item.vencimento ? new Date(`${item.vencimento}T12:00:00-03:00`).getTime() : Infinity;
      const desde = Math.min(new Date(item.origem === 'inscricoes' && item.criado ? item.criado : item.visto).getTime(), venc);
      const espera = item.status === 'incompleta' && vez === 0 ? d.config.horasIncompleta * 3600e3 : dias[vez] * 86400e3;
      const ultimo = vez ? new Date(item.lembretes[vez - 1]).getTime() : desde;
      if (Date.now() - ultimo < espera) continue;
      if (!porTelefone.has(item.telefone)) porTelefone.set(item.telefone, []);
      porTelefone.get(item.telefone).push({ item, vez });
    }
    for (const [, lista] of [...porTelefone].slice(0, 5)) {
      const itens = lista.map((x) => x.item);
      const nomes = [...new Set(itens.map((x) => primeiro(x.nome)))].join(' e ');
      const texto = textoLembrete(itens[0], nomes, lista[0].vez);
      const caso = `Captação: ${itens.map((x) => `${x.nome}, ${x.titulo || 'inscrição'}${x.valor ? ' ' + x.valor : ''}${x.parcelaId ? ` (parcela ${x.parcelaId})` : ''}`).join('; ')}. Cadastro feito pelo link; falta pagar a inscrição. Se pedirem, gere o link da parcela de inscrição.`;
      try {
        const r = await contatar(itens, texto, { motivo: lista[0].vez ? 'lembrete de inscrição não paga' : 'primeiro contato com inscrição não paga', caso });
        if (r.pulado) {
          resumo.pulados.push(`${nomes}: ${r.pulado}`);
          if (r.pulado !== 'conversa em andamento') continue;
        }
        for (const x of itens) x.lembretes = [...(x.lembretes || []), hoje()];
        if (r.jid) atualizarFunil(r.jid, itens[0].nome, 'conversando', 'Inscrição pelo link, aguardando pagamento');
        resumo.lembretes.push(nomes);
      } catch (e) {
        resumo.pulados.push(`${nomes}: ${e.message}`);
      }
    }
  }

  // limpeza: inscrições pagas ou paradas há mais de 60 dias saem do acompanhamento
  for (const [k, item] of Object.entries(d.inscricoes)) {
    const idade = Date.now() - new Date(item.pagaEm || item.visto).getTime();
    if (idade > 60 * 86400e3) delete d.inscricoes[k];
  }
  d.ultimaVerificacao = hoje();
  dados.salvar();
  return resumo;
}

export function marcarInscricao(chave, status) {
  const item = dados.get().inscricoes[chave];
  if (!item) throw new Error('Inscrição não encontrada.');
  if (!['encerrada', 'aguardando_pagamento', 'paga'].includes(status)) throw new Error('Situação inválida.');
  item.status = status;
  dados.salvar();
  return item;
}

// Roda de hora em hora (e 2 minutos depois de ligar)
let timer = null;
export function iniciarCaptacao() {
  if (timer) return;
  const rodar = async () => {
    try {
      const { statusWhatsapp } = await import('./whatsapp.js');
      if (statusWhatsapp().situacao !== 'conectado') return;
      await verificarInscricoes();
    } catch (e) {
      console.error('[captacao]', e.message);
    }
  };
  setTimeout(rodar, 2 * 60 * 1000);
  timer = setInterval(rodar, 60 * 60 * 1000);
}
