// Modo Diretor: quando o Prof. Isaías escreve (ou manda áudio) do número pessoal dele para o WhatsApp da Central,
// a mensagem não é tratada como atendimento: vira COMANDO para o secretário geral, que executa e responde.
// Usa o cérebro API do Claude (créditos do Console).
import Anthropic from '@anthropic-ai/sdk';
import { valorConexao } from './conexoes.js';
import { ajustes, modoDe, definirModo, pausarTudo, painelFuncoes } from './funcoes.js';
import { historico } from './store.js';
import { registrar } from './registro.js';

const so = (t) => String(t || '').replace(/\D/g, '');
const chave = (t) => {
  let d = so(String(t).split('@')[0]);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
};

export function ehDiretor(jid, jidAlt) {
  const dir = chave(ajustes().whatsappDiretor);
  if (!dir) return false;
  return [jid, jidAlt].filter(Boolean).some((j) => chave(j) === dir);
}

const FERRAMENTAS = [
  { name: 'resumo_agora', description: 'Resumo da Central agora: atendimentos, pendências, agenda, funil, cobranças, loja e tarefas.', input_schema: { type: 'object', properties: {} } },
  { name: 'pendencias', description: 'Lista o que está em "Precisa do Diretor" e os rascunhos aguardando aprovação.', input_schema: { type: 'object', properties: {} } },
  { name: 'agenda', description: 'Compromissos do Diretor num dia (aaaa-mm-dd; vazio = hoje) e os próximos horários livres.', input_schema: { type: 'object', properties: { data: { type: 'string' } } } },
  { name: 'buscar_pessoas', description: 'Busca no CRM por nome, telefone, e-mail ou curso. em_atraso=true lista quem tem mensalidade em aberto.', input_schema: { type: 'object', properties: { texto: { type: 'string' }, em_atraso: { type: 'boolean' } } } },
  { name: 'ficha', description: 'Ficha completa de uma pessoa do CRM (id vindo de buscar_pessoas).', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'anotar_ou_tarefa', description: 'Cria uma tarefa (com prazo aaaa-mm-dd opcional) e, se houver pessoa, anota na ficha dela.', input_schema: { type: 'object', properties: { texto: { type: 'string' }, prazo: { type: 'string' }, pessoa_id: { type: 'string' } }, required: ['texto'] } },
  { name: 'tarefas', description: 'Lista as tarefas abertas.', input_schema: { type: 'object', properties: {} } },
  { name: 'concluir_tarefa', description: 'Marca uma tarefa como feita.', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'registrar_pagamento', description: 'Dá baixa numa mensalidade (só por ordem do Diretor). mes = aaaa-mm (vazio = a mais antiga em aberto).', input_schema: { type: 'object', properties: { pessoa_id: { type: 'string' }, mes: { type: 'string' } }, required: ['pessoa_id'] } },
  { name: 'acionar_equipe', description: 'Manda pelo WhatsApp um pedido de serviço para alguém da equipe (quem = nome, função ou assunto). Fora do expediente fica agendado.', input_schema: { type: 'object', properties: { quem: { type: 'string' }, pedido: { type: 'string' }, prazo: { type: 'string' } }, required: ['quem', 'pedido'] } },
  { name: 'enviar_whatsapp', description: 'Envia uma mensagem do WhatsApp da Central para alguém (nome de quem já conversou ou número com DDD). Só use quando o Diretor mandar, com o texto que ele aprovou ou ditou.', input_schema: { type: 'object', properties: { destino: { type: 'string' }, texto: { type: 'string' } }, required: ['destino', 'texto'] } },
  { name: 'venda_loja_infinitepay', description: 'Registra uma venda feita na Loja Online da InfinitePay; a Central chama o comprador para o frete.', input_schema: { type: 'object', properties: { nome: { type: 'string' }, telefone: { type: 'string' }, livro: { type: 'string' }, quantidade: { type: 'number' }, valor_pago: { type: 'number' } }, required: ['nome', 'telefone', 'livro'] } },
  { name: 'pedidos_loja', description: 'Lista os pedidos da loja e a situação de cada um.', input_schema: { type: 'object', properties: {} } },
  { name: 'financeiro', description: 'Entradas, saídas e saldo do mês (aaaa-mm; vazio = mês atual) e quem recebe lembrete de mensalidade hoje.', input_schema: { type: 'object', properties: { mes: { type: 'string' } } } },
  { name: 'aluno_no_sistema', description: 'Consulta um aluno no Sistema SEMINAD por CPF, telefone, código ou usuário: cadastro, cursos, parcelas em aberto e, se pedir, o boletim.', input_schema: { type: 'object', properties: { identificador: { type: 'string' }, com_notas: { type: 'boolean' } }, required: ['identificador'] } },
  { name: 'inadimplentes_no_sistema', description: 'Lista as parcelas em aberto de todos os alunos no Sistema SEMINAD. situacao: overdue (vencidas), due (vencem em 30 dias) ou all.', input_schema: { type: 'object', properties: { situacao: { type: 'string', enum: ['overdue', 'due', 'all'] } } } },
  { name: 'link_mensalidade', description: 'Gera o link de pagamento de uma parcela no Sistema SEMINAD e, se enviar_ao_aluno for true, manda pelo WhatsApp para o telefone do cadastro.', input_schema: { type: 'object', properties: { aluno_id: { type: 'number' }, parcela_id: { type: 'number' }, forma: { type: 'string', enum: ['pix', 'boleto', 'card'] }, enviar_ao_aluno: { type: 'boolean' } }, required: ['aluno_id', 'parcela_id', 'forma'] } },
  { name: 'audio_falado', description: 'Envia uma mensagem de VOZ natural (texto vira áudio) para uma pessoa. destino = número com DDD ou nome de quem já conversou; voz secretaria (feminina profissional e calorosa, padrão), suave, firme ou masculina.', input_schema: { type: 'object', properties: { destino: { type: 'string' }, texto: { type: 'string' }, voz: { type: 'string', enum: ['secretaria', 'suave', 'firme', 'masculina'] } }, required: ['destino', 'texto'] } },
  { name: 'grupos_whatsapp', description: 'Lista os grupos do WhatsApp da Secretaria com o número de participantes.', input_schema: { type: 'object', properties: {} } },
  { name: 'criar_comunicado', description: 'Prepara um comunicado em massa e devolve a prévia (quantos recebem e exemplos). NÃO envia. publico: grupos (posta nos grupos cujo nome contém filtro), participantes (privado de cada membro desses grupos), presencial (todos os grupos presenciais), inadimplentes, ead, todos, numeros. Use {nome} no texto para o primeiro nome do aluno. documento = id ou título de um PDF/imagem da biblioteca para ir junto. Mostre a prévia ao Diretor e só confirme quando ele disser que pode mandar.', input_schema: { type: 'object', properties: { texto: { type: 'string' }, publico: { type: 'string', enum: ['grupos', 'participantes', 'presencial', 'inadimplentes', 'ead', 'todos', 'numeros'] }, filtro: { type: 'string' }, numeros: { type: 'string' }, documento: { type: 'string' } }, required: ['texto', 'publico'] } },
  { name: 'confirmar_comunicado', description: 'Envia (coloca na fila segura) um comunicado já preparado. Só depois do "pode mandar" do Diretor.', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'cancelar_comunicado', description: 'Cancela um comunicado (o que ainda não saiu não é enviado).', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'documentos', description: 'Lista os documentos da biblioteca (programação, escala, calendário etc.).', input_schema: { type: 'object', properties: {} } },
  { name: 'enviar_documento', description: 'Envia um documento da biblioteca (id, título ou categoria como "programacao") para uma pessoa (número com DDD ou nome de quem já conversou), com legenda opcional.', input_schema: { type: 'object', properties: { documento: { type: 'string' }, destino: { type: 'string' }, legenda: { type: 'string' } }, required: ['documento', 'destino'] } },
  { name: 'previa_rotina_academica', description: 'Mostra, sem enviar, quem receberia uma rotina: presencial (lembrete de aula de hoje ou do dia informado 1=seg, 4=qui, 6=sáb), ausentes (EAD sem acesso) ou dp (disciplinas reprovadas e datas da programação).', input_schema: { type: 'object', properties: { rotina: { type: 'string', enum: ['presencial', 'ausentes', 'dp'] }, dia: { type: 'number' } }, required: ['rotina'] } },
  { name: 'relatorio_inadimplentes', description: 'Relatório de inadimplência agora: parcelas vencidas por aluno, valor e dias de atraso.', input_schema: { type: 'object', properties: {} } },
  { name: 'funcoes', description: 'Vê as funções da Central e muda o modo de uma (desligado, rascunho, automatico), ou pausa/retoma tudo.', input_schema: { type: 'object', properties: { acao: { type: 'string', enum: ['ver', 'mudar', 'pausar', 'retomar'] }, funcao: { type: 'string' }, modo: { type: 'string', enum: ['desligado', 'rascunho', 'automatico'] } }, required: ['acao'] } },
];

async function executar(nome, a, enviar) {
  try {
    if (nome === 'resumo_agora') return (await import('./agendador.js')).montarResumo();
    if (nome === 'pendencias') {
      const f = await import('./filas.js');
      return { precisaDoDiretor: f.listarDiretor().slice(0, 20), rascunhos: f.listarAprovacoes().slice(0, 20).map(({ id, nome, texto, motivo }) => ({ id, nome, texto: texto.slice(0, 200), motivo })) };
    }
    if (nome === 'agenda') {
      const ag = await import('./agenda.js');
      const { agoraSP } = await import('./horarios.js');
      return { compromissos: ag.compromissosDoDia(a.data || agoraSP().data), livres: ag.horariosLivres({ maximo: 6 }) };
    }
    const crm = await import('./crm.js');
    if (nome === 'buscar_pessoas') return crm.buscarPessoas({ texto: a.texto || '', emAtraso: !!a.em_atraso, limite: 25 });
    if (nome === 'ficha') return crm.ficha(a.id) || { erro: 'Não encontrada' };
    if (nome === 'anotar_ou_tarefa') {
      if (a.pessoa_id) crm.anotar(a.pessoa_id, `Diretor: ${a.texto}`);
      return crm.novaTarefa({ pessoaId: a.pessoa_id || null, texto: a.texto, prazo: a.prazo || null, responsavel: 'Diretor' });
    }
    if (nome === 'tarefas') return crm.listarTarefas({ abertas: true });
    if (nome === 'concluir_tarefa') return crm.concluirTarefa(a.id, true);
    if (nome === 'registrar_pagamento') return crm.registrarPagamento(a.pessoa_id, a.mes || null, 'ordem do Diretor pelo WhatsApp');
    if (nome === 'acionar_equipe') return (await import('./equipe.js')).acionarMembro({ quem: a.quem, pedido: a.pedido, prazo: a.prazo || '', pedidoPor: 'Diretor (WhatsApp)' }, enviar);
    if (nome === 'enviar_whatsapp') {
      const { encontrarConversa } = await import('./store.js');
      const conhecida = /[a-zA-Z]/.test(a.destino) && !a.destino.includes('@') ? encontrarConversa(a.destino) : null;
      if (/[a-zA-Z]/.test(a.destino) && !conhecida) return { erro: `Não achei "${a.destino}" nas conversas. Peça o número com DDD.` };
      const r = await enviar(conhecida ? conhecida.jid : a.destino, a.texto);
      registrar('direcao', 'Mensagem enviada por ordem do Diretor', a.texto.slice(0, 120), conhecida?.nome || a.destino);
      return r;
    }
    if (nome === 'audio_falado') {
      const { encontrarConversa } = await import('./store.js');
      const conhecida = /[a-zA-Z]/.test(a.destino) && !a.destino.includes('@') ? encontrarConversa(a.destino) : null;
      return (await import('./whatsapp.js')).enviarAudioFalado(conhecida ? conhecida.jid : a.destino, a.texto, a.voz || 'secretaria');
    }
    if (['grupos_whatsapp', 'criar_comunicado', 'confirmar_comunicado', 'cancelar_comunicado'].includes(nome)) {
      const c = await import('./comunicados.js');
      if (nome === 'grupos_whatsapp') return c.gruposDisponiveis();
      if (nome === 'criar_comunicado') return c.criarComunicado(a);
      if (nome === 'confirmar_comunicado') return c.confirmarComunicado(a.id);
      return c.cancelarComunicado(a.id);
    }
    if (nome === 'documentos') return (await import('./documentos.js')).listarDocumentos().map(({ id, titulo, categoria, criado }) => ({ id, titulo, categoria, criado }));
    if (nome === 'enviar_documento') {
      const { lerDocumento, contarEnvioDocumento } = await import('./documentos.js');
      const w = await import('./whatsapp.js');
      const d = lerDocumento(a.documento);
      const { encontrarConversa } = await import('./store.js');
      const conhecida = /[a-zA-Z]/.test(a.destino) && !a.destino.includes('@') ? encontrarConversa(a.destino) : null;
      const destino = conhecida ? conhecida.jid : a.destino;
      const r = d.mimetype === 'application/pdf' ? await w.enviarDocumento(destino, { buffer: d.buffer, nomeArquivo: `${d.titulo}.pdf`, legenda: a.legenda || '' }) : await w.enviarImagem(destino, { buffer: d.buffer, mimetype: d.mimetype, legenda: a.legenda || '' });
      contarEnvioDocumento(d.id);
      return r;
    }
    if (nome === 'previa_rotina_academica') {
      const ac = await import('./academico.js');
      const p = a.rotina === 'presencial' ? await ac.previaLembretePresencial(a.dia ?? (await import('./horarios.js')).agoraSP().dia) : a.rotina === 'ausentes' ? await ac.previaAusentesEAD() : await ac.previaDP();
      return { ...p, itens: p.itens.slice(0, 40).map(({ nome, texto, dias, disciplina, quando }) => ({ nome, dias, disciplina, quando, texto: texto.slice(0, 160) })) };
    }
    if (nome === 'relatorio_inadimplentes') return (await import('./agendador.js')).montarRelatorioInadimplentes();
    const loja = await import('./loja.js');
    if (nome === 'venda_loja_infinitepay') return loja.registrarVendaDaLoja({ nome: a.nome, telefone: a.telefone, itens: [{ livroId: a.livro, quantidade: a.quantidade || 1 }], valorPago: a.valor_pago });
    if (nome === 'pedidos_loja') return loja.listarPedidos().slice(0, 15).map(({ id, nome, status, total, valorCobrado, itens, rastreio, etiqueta }) => ({ id, nome, status, valor: total || valorCobrado, itens: itens.map((x) => `${x.quantidade}x ${x.titulo}`).join(', '), rastreio, etiqueta: etiqueta?.url || etiqueta?.erro }));
    if (nome === 'financeiro') {
      const { resumoMes } = await import('./contabil.js');
      const { previaCobranca } = await import('./cobranca.js');
      const { agoraSP } = await import('./horarios.js');
      return { mes: resumoMes(a.mes || agoraSP().data.slice(0, 7)), lembretesDeHoje: (await previaCobranca()).map(({ nome, etapa }) => ({ nome, etapa })) };
    }
    if (['aluno_no_sistema', 'inadimplentes_no_sistema', 'link_mensalidade'].includes(nome)) {
      const sis = await import('./sistema.js');
      if (!sis.sistemaLigado()) return { erro: 'O Sistema SEMINAD não está conectado em Conexões.' };
      if (nome === 'aluno_no_sistema') {
        const al = await sis.buscarAluno(a.identificador);
        if (!al) return { erro: 'Aluno não encontrado no sistema.' };
        const out = { ...sis.resumoAluno(al), telefone: al.telefone, financeiro: sis.resumoFinanceiro(await sis.financeiro(al.id)) };
        if (a.com_notas) out.boletim = sis.resumoNotas(await sis.notas(al.id));
        return out;
      }
      if (nome === 'inadimplentes_no_sistema') {
        const lista = await sis.todosPendentes(a.situacao || 'overdue');
        return { total: lista.length, parcelas: lista.slice(0, 80).map((p) => ({ aluno: p.aluno?.nome, alunoId: p.aluno?.id, parcela: p.title, parcelaId: p.id, valor: p.amount_display, vencimento: p.due_date?.split('-').reverse().join('/'), diasAtraso: p.dias_atraso })) };
      }
      const url = await sis.gerarLink(a.aluno_id, a.parcela_id, a.forma);
      if (a.enviar_ao_aluno) {
        const al = await sis.aluno(a.aluno_id);
        let tel = so(al.telefone);
        if (tel.length <= 11) tel = '55' + tel;
        await enviar(tel, `Olá, ${(al.nome || '').split(' ')[0]}! Aqui é da secretaria do SEMINAD. Segue o link para pagamento da sua parcela: ${url}`);
        return { ok: true, link: url, enviadoPara: al.nome };
      }
      return { ok: true, link: url };
    }
    if (nome === 'funcoes') {
      if (a.acao === 'mudar') definirModo(a.funcao, a.modo);
      if (a.acao === 'pausar') pausarTudo(true);
      if (a.acao === 'retomar') pausarTudo(false);
      const p = painelFuncoes();
      return { pausado: p.pausado, funcoes: p.funcoes.map((f) => ({ id: f.id, nome: f.nome, modo: f.modo })) };
    }
    return { erro: 'Ferramenta desconhecida' };
  } catch (e) {
    return { erro: e.message };
  }
}

function instrucoes() {
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' });
  return `Você é o secretário geral do Prof. Pr. Isaías Ferreira, Diretor do SEMINAD, e está falando com ELE pelo WhatsApp da Central. Agora é ${agora}.
O que ele escrever ou falar (áudio transcrito) é uma ordem ou pergunta para você. Execute com as ferramentas e responda curto e direto, em português, como um secretário de confiança: o que foi feito, o resultado e, se houver, o que depende dele. Sem markdown pesado; listas curtas com hífen quando ajudar.
Regras: nunca invente dados; se faltar algo para executar (número, nome exato, valor), pergunte em uma frase. Para enviar mensagem a alguém em nome do SEMINAD, use o texto que ele ditou; se ele só deu a ideia, escreva o texto e envie, mostrando depois o que foi enviado. Mensalidades são pagas sempre pelo sistema do SEMINAD; InfinitePay só para livros. Se a ordem for algo que a Central não faz (por exemplo, e-mail ou Google), diga que ele pode pedir ao Claude no aplicativo.`;
}

let cache = { chave: null, c: null };
function cliente() {
  const k = valorConexao('claude', 'chave');
  if (cache.chave !== k) cache = { chave: k, c: new Anthropic({ apiKey: k }) };
  return cache.c;
}

export async function responderDiretor(jid, acoes, enviar) {
  if (!valorConexao('claude', 'chave')) return acoes.enviar('Para eu atender seus comandos por aqui, preciso da chave do Claude em Conexões.');
  const msgs = [];
  for (const m of historico(jid, 16)) {
    const role = m.deMim ? 'assistant' : 'user';
    if (msgs.at(-1)?.role === role) msgs.at(-1).content += '\n' + m.texto;
    else msgs.push({ role, content: m.texto });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs.at(-1).role !== 'user') return;
  await acoes.digitando?.(true);
  try {
    let r;
    for (let volta = 0; volta < 8; volta++) {
      r = await cliente().messages.create({ model: ajustes().modelo || 'claude-sonnet-5-5', max_tokens: 900, system: [{ type: 'text', text: instrucoes() }], tools: FERRAMENTAS, messages: msgs });
      const usos = r.content.filter((b) => b.type === 'tool_use');
      if (!usos.length || r.stop_reason !== 'tool_use') break;
      msgs.push({ role: 'assistant', content: r.content });
      msgs.push({ role: 'user', content: await Promise.all(usos.map(async (u) => ({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(await executar(u.name, u.input || {}, enviar)).slice(0, 20000) }))) });
    }
    const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (texto) await acoes.enviar(texto);
    registrar('direcao', 'Comando do Diretor pelo WhatsApp', (msgs.find((m) => typeof m.content === 'string' && m.role === 'user')?.content || '').slice(-120));
  } catch (e) {
    await acoes.enviar(`Não consegui executar agora: ${e.status === 400 && /credit|balance/i.test(e.message) ? 'acabaram os créditos da API do Claude.' : e.message}`).catch(() => {});
  } finally {
    await acoes.digitando?.(false);
  }
}
