// Relógio da Central: a cada minuto confere lembretes da agenda, retornos do funil e o resumo das 7h.
import { modoDe, ajustes } from './funcoes.js';
import { statusWhatsapp, enviarTexto } from './whatsapp.js';
import { enviarLembretes, compromissosDoDia } from './agenda.js';
import { retornosPendentes, marcarRetorno, contagemFunil } from './funil.js';
import { gerarRetorno, statusAtendimento } from './atendente.js';
import { criarAprovacao, contatoComDiretor, listarAprovacoes, listarDiretor } from './filas.js';
import { listarComprovantes } from './tesouraria.js';
import { consultarRegistro, registrar } from './registro.js';
import { podeEnviarAgora, agoraSP, formatarSP } from './horarios.js';
import { arquivoJson } from './dados.js';
import { rodarCobranca } from './cobranca.js';
import { enviarPedidosAgendados } from './equipe.js';
import { contagemCRM, listarTarefas } from './crm.js';
import { listarPedidos, rodadaDaLoja } from './loja.js';
import { rodadaAcademica } from './academico.js';
import { rodarFila } from './envios.js';
import { enviarDocumento, enviarImagem } from './whatsapp.js';
import { lerDocumento, contarEnvioDocumento } from './documentos.js';
import { sistemaLigado, todosPendentes } from './sistema.js';

const marcas = arquivoJson('agendador', { resumoEnviadoEm: '' });
let rodando = false;

const enviar = (contato, texto) => enviarTexto(contato, texto, { doAtendente: true });

export async function tique() {
  if (rodando) return;
  rodando = true;
  try {
    const conectado = statusWhatsapp().situacao === 'conectado';
    if (conectado && modoDe('direcao.agenda') !== 'desligado') await enviarLembretes(enviar).catch((e) => console.error('[agenda]', e.message));
    if (conectado && modoDe('comercial.funil') !== 'desligado' && podeEnviarAgora()) await retornos().catch((e) => console.error('[funil]', e.message));
    if (conectado) {
      const h = agoraSP().hora;
      await rodadaDaLoja({ podeEnviar: podeEnviarAgora(), horaBoa: h >= 7 && h < 22 }).catch((e) => console.error('[loja]', e.message));
    }
    if (conectado) await enviarPedidosAgendados(enviar).catch((e) => console.error('[equipe]', e.message));
    if (conectado && modoDe('tesouraria.cobranca') !== 'desligado') await rodarCobranca(enviar).catch((e) => console.error('[cobranca]', e.message));
    if (conectado) await rodadaAcademica().catch((e) => console.error('[academico]', e.message));
    if (conectado) await rodarFila(enviarItem).catch((e) => console.error('[fila]', e.message));
    if (modoDe('direcao.resumo') !== 'desligado') await resumo(conectado).catch((e) => console.error('[resumo]', e.message));
    if (conectado && modoDe('direcao.resumo') !== 'desligado') await relatorioInadimplentes().catch((e) => console.error('[relatorio]', e.message));
    if (conectado) await alertaDeErro().catch(() => {});
  } finally {
    rodando = false;
  }
}

async function retornos() {
  const modo = modoDe('comercial.funil');
  for (const r of retornosPendentes().slice(0, 3)) {
    if (contatoComDiretor(r.jid)) continue;
    const texto = await gerarRetorno(r.jid, r.nome, r.qual);
    marcarRetorno(r.jid, r.qual);
    if (modo === 'rascunho') {
      criarAprovacao({ funcao: 'comercial.funil', departamento: 'comercial', contato: r.jid, nome: r.nome, texto, motivo: `Retorno de ${r.qual === 'd2' ? '2' : '7'} dias sem resposta` });
    } else {
      await enviar(r.jid, texto);
      registrar('comercial', `Retorno de ${r.qual === 'd2' ? '2' : '7'} dias enviado`, texto.slice(0, 160), r.nome || r.jid);
    }
  }
}

export function montarResumo() {
  const ontem = Date.now() - 24 * 3600e3;
  const ev = consultarRegistro({ limite: 5000 }).filter((e) => new Date(e.quando) > ontem);
  const conta = (acao) => ev.filter((e) => e.acao === acao).length;
  const pessoas = new Set(ev.filter((e) => e.acao === 'Respondeu no WhatsApp').map((e) => e.contato)).size;
  const hoje = compromissosDoDia(agoraSP().data);
  const f = contagemFunil();
  const aConferir = listarComprovantes('a_conferir').length;
  const dir = listarDiretor();
  const linhas = [
    `Bom dia, Prof. Isaías! Resumo da Central nas últimas 24 horas:`,
    ``,
    `- Atendimentos: ${conta('Respondeu no WhatsApp')} respostas para ${pessoas} pessoa(s)`,
    `- Funil: ${f.interessado || 0} interessados, ${f.conversando || 0} conversando, ${f.inscrito || 0} inscritos, ${f.matriculado || 0} matriculados`,
    `- Retornos enviados: ${conta('Retorno de 2 dias enviado') + conta('Retorno de 7 dias enviado')}`,
    `- Comprovantes para conferir: ${aConferir}`,
    `- Rascunhos esperando aprovação: ${listarAprovacoes().length}`,
    `- Alunos com mensalidade em aberto: ${contagemCRM().emAtraso}`,
    `- Cobranças enviadas: ${ev.filter((e) => e.acao.startsWith('Cobrança enviada')).length}`,
    `- Pedidos da loja pagos para enviar: ${listarPedidos('pago').length}`,
    `- Pendências só suas: ${dir.length}${dir.length ? ' (' + dir.slice(0, 3).map((d) => d.nome || d.contato.split('@')[0]).join(', ') + ')' : ''}`,
    ``,
    hoje.length ? `Sua agenda hoje:\n${hoje.map((c) => `- ${formatarSP(c.inicio, { hour: '2-digit', minute: '2-digit' })} ${c.nome || 'Contato'} (${c.tipo}${c.status === 'pendente' ? ', a confirmar' : ''})`).join('\n')}` : 'Nenhum compromisso marcado para hoje.',
  ];
  const tarefas = listarTarefas({ abertas: true }).filter((t) => !t.prazo || t.prazo <= agoraSP().data);
  if (tarefas.length) linhas.push('', `Tarefas para hoje:\n${tarefas.slice(0, 8).map((t) => `- ${t.texto}${t.prazo && t.prazo < agoraSP().data ? ' (atrasada)' : ''}`).join('\n')}`);
  const at = statusAtendimento();
  if (at.ultimoErro) linhas.push('', `Atenção: ${at.ultimoErro.mensagem}`);
  return linhas.join('\n');
}

async function resumo(conectado) {
  const { hora, data } = agoraSP();
  if (hora !== 7 || marcas.get().resumoEnviadoEm === data) return;
  const numero = ajustes().whatsappDiretor;
  if (!numero) return;
  marcas.get().resumoEnviadoEm = data;
  marcas.salvar();
  const texto = montarResumo();
  if (modoDe('direcao.resumo') === 'rascunho' || !conectado) {
    criarAprovacao({ funcao: 'direcao.resumo', departamento: 'direcao', contato: numero, nome: 'Seu WhatsApp pessoal', texto, motivo: 'Resumo diário das 7h' });
  } else {
    await enviar(numero, texto);
    registrar('direcao', 'Resumo diário enviado', '', 'Diretor');
  }
}

export function iniciarAgendador() {
  setInterval(() => tique().catch((e) => console.error('[agendador]', e.message)), 60 * 1000);
}


// ---------- v4.7: envio da fila, relatório de inadimplentes (dias 5 e 15) e alerta de erro ----------
async function enviarItem(it) {
  if (it.documento) {
    const d = lerDocumento(it.documento);
    if (d.mimetype === 'application/pdf') await enviarDocumento(it.destino, { buffer: d.buffer, nomeArquivo: `${d.titulo}.pdf`, legenda: it.texto });
    else await enviarImagem(it.destino, { buffer: d.buffer, mimetype: d.mimetype, legenda: it.texto });
    contarEnvioDocumento(d.id);
  } else await enviarTexto(it.destino, it.texto, { doAtendente: true });
  registrar('secretaria', it.origem || 'Envio da fila', it.texto.slice(0, 120), it.nome || it.destino);
}

const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export async function montarRelatorioInadimplentes() {
  const lista = await todosPendentes('overdue');
  const porAluno = new Map();
  let total = 0;
  for (const p of lista) {
    total += p.amount_minor || 0;
    const k = p.aluno?.id ?? p.aluno?.nome;
    const x = porAluno.get(k) || { nome: p.aluno?.nome || 'Sem nome', parcelas: 0, valor: 0, maiorAtraso: 0 };
    x.parcelas++;
    x.valor += p.amount_minor || 0;
    x.maiorAtraso = Math.max(x.maiorAtraso, p.dias_atraso || 0);
    porAluno.set(k, x);
  }
  const alunos = [...porAluno.values()].sort((a, b) => b.maiorAtraso - a.maiorAtraso);
  return [
    `Prof. Isaías, relatório de inadimplência de ${agoraSP().data.split('-').reverse().join('/')}:`,
    `- ${lista.length} parcela(s) vencida(s) de ${alunos.length} aluno(s), somando ${brl(total)}.`,
    '',
    ...alunos.slice(0, 25).map((a) => `- ${a.nome}: ${a.parcelas} parcela(s), ${brl(a.valor)}, ${a.maiorAtraso} dia(s) de atraso`),
    alunos.length > 25 ? `- e mais ${alunos.length - 25} aluno(s).` : '',
    '',
    'Para mandar o link de pagamento a alguém, é só me pedir por aqui.',
  ].filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n');
}

async function relatorioInadimplentes() {
  const { hora, data } = agoraSP();
  const diaMes = Number(data.slice(8));
  if (![5, 15].includes(diaMes) || hora < 9 || marcas.get().relatorioEm === data || !sistemaLigado()) return;
  const numero = ajustes().whatsappDiretor;
  if (!numero) return;
  marcas.get().relatorioEm = data;
  marcas.salvar();
  await enviar(numero, await montarRelatorioInadimplentes());
  registrar('tesouraria', 'Relatório de inadimplência enviado ao Diretor');
}

// Se o cérebro der erro (sem crédito, chave inválida), avisa o Diretor no WhatsApp (no máximo a cada 6 horas)
async function alertaDeErro() {
  const e = statusAtendimento().ultimoErro;
  if (!e?.quando || Date.now() - new Date(e.quando).getTime() > 30 * 60000) return;
  const m = marcas.get();
  if (m.alertaEm && Date.now() - m.alertaEm < 6 * 3600e3) return;
  const numero = ajustes().whatsappDiretor;
  if (!numero) return;
  m.alertaEm = Date.now();
  marcas.salvar();
  await enviar(numero, `Atenção, Prof. Isaías: a Central está com dificuldade para responder. Motivo: ${e.mensagem} Enquanto isso, as mensagens ficam guardadas e a tarefa reserva tenta responder.`);
}
