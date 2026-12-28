// Atendimento do WhatsApp feito pelo Claude, conforme o modo da função "secretaria.responder":
// desligado (não faz nada), rascunho (prepara a resposta e espera aprovação) ou automatico (responde sozinho).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { historico, atualizarTexto, conversasBrutas } from './store.js';
import { transcreverAudio, lerComprovante, ultimaTranscricao } from './midia.js';
import { novoComprovante } from './tesouraria.js';
import { atualizarFunil, contatoEscreveu, ETAPAS } from './funil.js';
import { horariosLivres, agendar } from './agenda.js';
import { arquivoJson } from './dados.js';
import { modoDe, ajustes } from './funcoes.js';
import { valorConexao } from './conexoes.js';
import { criarAprovacao, encaminharAoDiretor, contatoComDiretor, listarAprovacoes } from './filas.js';
import { registrar } from './registro.js';
import { garantirFicha, resumoParaAtendente } from './crm.js';
import { membroDoContato } from './equipe.js';
import { listarNuvens } from './conexoes.js';
import { ehDiretor, responderDiretor } from './diretor.js';
import { salvarPessoa, pessoaDoContato, vincularSistema } from './crm.js';
import { telefoneDe, guardarLid, ehLid } from './lids.js';
import { anotarRespondidaDepois } from './sentinela.js';
import {
  REGRAS_COMUNS,
  IDS_ATENDIMENTO,
  ramal as ramalPorId,
  configRamais,
  opcoesRamais,
  casoAberto,
  abrirCaso,
  transferirCaso,
  atualizarCaso,
  tocarCaso,
  textoDoCaso,
  humanoEscreveu,
  contar as contarRamal,
  fiscalizar,
} from './ramais.js';
import { listarLivros, cotarFrete, criarPedido, pedidoEmAberto } from './loja.js';
import { listarAudios, resumoAudios } from './audios.js';
import { listarDocumentos, resumoDocumentos, lerDocumento, contarEnvioDocumento } from './documentos.js';
import { sistemaLigado, alunoDoWhatsapp, buscarAluno, notas as notasSistema, financeiro as financeiroSistema, gerarLink, resumoAluno, resumoNotas, resumoFinanceiro } from './sistema.js';
import {
  filaAtiva,
  agentePorId,
  chaveDoAgente,
  configAgentes,
  donoDaConversa,
  assumirConversa,
  soltarConversa,
  deixarNota,
  notasDe,
  apresentacaoDaEquipe,
  proporAprendizado,
  textoAprendizados,
  contarResposta,
  contarFalha,
  contarRepasse,
  responderComOpenAI,
  responderPorWebhook,
  acionarAgenteClaude,
} from './agentes.js';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ARQUIVO_CONHECIMENTO = path.join(process.env.PASTA_DADOS || path.join(RAIZ, 'data'), 'conhecimento.md');
export const PASTA_MIDIA = path.join(process.env.PASTA_DADOS || path.join(RAIZ, 'data'), 'midia');
const CONHECIMENTO_INICIAL = path.join(RAIZ, 'conhecimento', 'atendimento-seminad.md');
const FUNCAO = 'secretaria.responder';
const ESPERA_MS = Number(process.env.ATENDENTE_ESPERA_MS || 7000);
// v5.0: antes eram 5 minutos, e as mensagens entregues depois de uma queda do WhatsApp ficavam sem resposta
const IDADE_MAXIMA_MS = Number(process.env.HORAS_RECUPERAR || 6) * 3600 * 1000;
const MAX_POR_HORA_POR_CONVERSA = 15;

const estado = arquivoJson('atendimento', { conversas: {}, uso: { dia: '', respostas: 0, entrada: 0, saida: 0 }, ultimoErro: null });
const hoje = () => new Date().toISOString().slice(0, 10);

export function statusAtendimento() {
  const s = estado.get();
  const u = s.uso.dia === hoje() ? s.uso : { respostas: 0 };
  return { modo: modoDe(FUNCAO), respostasHoje: u.respostas, limiteDiario: ajustes().limiteDiario, temChave: !!valorConexao('claude', 'chave'), ultimoErro: s.ultimoErro };
}

export function equipeRespondeu(jid, texto = '') {
  const c = (estado.get().conversas[jid] ||= {});
  // v5.0: no modo ramais a pausa é a dos Ramais (padrão 2 horas); nos outros, a de Ajustes
  const horas = ajustes().cerebro === 'ramais' ? opcoesRamais().pausaHumanoHoras : ajustes().horasSilencio;
  c.pausadoAte = Date.now() + horas * 3600 * 1000;
  c.humanoEm = Date.now();
  estado.salvar();
  try {
    humanoEscreveu(jid, texto);
    registrar('secretaria', 'Diretor/equipe escreveu na conversa (agentes em pausa)', String(texto || '').slice(0, 160), c.nome || jid);
  } catch { /* ignora */ }
}

export function liberarConversa(jid) {
  const c = estado.get().conversas[jid];
  if (c) {
    c.pausadoAte = 0;
    estado.salvar();
  }
}

function estaIgnorado(jid, jidAlt, nome) {
  return ajustes()
    .ignorados.split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .some((item) => {
      const dig = item.replace(/\D/g, '');
      if (dig.length >= 8) return jid.includes(dig.slice(-8)) || (jidAlt || '').includes(dig.slice(-8));
      return nome && nome.toLowerCase().includes(item.toLowerCase());
    });
}

function motivoParaNaoAgir(jid, info, { paraPro = false } = {}) {
  if (modoDe(FUNCAO) === 'desligado') return 'desligado';
  if (!paraPro && ajustes().cerebro === 'pro') return 'cérebro pelo Plano Pro';
  if (!paraPro && ajustes().cerebro === 'agentes' && !filaAtiva().length) return 'fila de agentes vazia';
  if (!paraPro && ['api', 'ramais'].includes(ajustes().cerebro) && !valorConexao('claude', 'chave')) return 'sem chave';
  if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) return 'grupo';
  if (estaIgnorado(jid, info.jidAlt, info.nome)) return 'ignorado';
  if (contatoComDiretor(jid)) return 'com o Diretor';
  const c = estado.get().conversas[jid] || {};
  if (c.pausadoAte && c.pausadoAte > Date.now()) return 'equipe respondendo';
  if ((c.respostas || []).filter((t) => t > Date.now() - 3600e3).length >= MAX_POR_HORA_POR_CONVERSA) return 'limite por hora';
  const u = estado.get().uso;
  if (u.dia === hoje() && u.respostas >= ajustes().limiteDiario) return 'limite diário';
  return null;
}

// v5.0: atualização única da base com os valores decididos pelo Diretor em 10/12/2026 (só troca as linhas exatas da tabela)
(function atualizarValores2026() {
  const marca = path.join(process.env.PASTA_DADOS || path.join(RAIZ, 'data'), 'migracao-5.0-valores.ok');
  try {
    if (fs.existsSync(marca) || !fs.existsSync(ARQUIVO_CONHECIMENTO)) return;
    const atual = fs.readFileSync(ARQUIVO_CONHECIMENTO, 'utf8');
    let novo = atual
      .replace('| Bacharel Integral EAD | R$ 195 |', '| Bacharel Integral EAD | R$ 201 (R$ 195 pagando até o dia 10) |')
      .replace('| Bacharel Integral Presencial | R$ 195 |', '| Bacharel Integral Presencial | R$ 201 (R$ 195 pagando até o dia 10) |')
      .replace('| Ciclo 1 Presencial | R$ 95 |', '| Ciclo 1 Presencial | R$ 99 (R$ 95 pagando até o dia 10) |');
    if (novo !== atual) {
      fs.writeFileSync(ARQUIVO_CONHECIMENTO.replace(/\.md$/, '.antes-da-5.0.md'), atual);
      fs.writeFileSync(ARQUIVO_CONHECIMENTO, novo);
      console.log('[conhecimento] valores de dezembro/2026 atualizados na base');
    }
    fs.writeFileSync(marca, new Date().toISOString());
  } catch (e) {
    console.error('[conhecimento]', e.message);
  }
})();

export function lerConhecimento() {
  for (const arq of [ARQUIVO_CONHECIMENTO, CONHECIMENTO_INICIAL]) {
    try {
      return fs.readFileSync(arq, 'utf8');
    } catch {
      /* tenta o próximo */
    }
  }
  return '';
}

export function salvarConhecimento(texto) {
  fs.mkdirSync(path.dirname(ARQUIVO_CONHECIMENTO), { recursive: true });
  const atual = lerConhecimento();
  if (atual) fs.writeFileSync(ARQUIVO_CONHECIMENTO.replace(/\.md$/, '.anterior.md'), atual);
  fs.writeFileSync(ARQUIVO_CONHECIMENTO, String(texto).slice(0, 200000));
  registrar('secretaria', 'Base de conhecimento editada', `${String(texto).length} caracteres`);
}

function extrasDasFuncoes() {
  const linhas = [];
  linhas.push('- [áudio transcrito] é o que a pessoa falou num áudio: responda normalmente por escrito.');
  linhas.push('- [comprovante de pagamento: ...] já foi para a tesouraria. Agradeça e diga que a confirmação sai em breve. Nunca diga que o pagamento já foi confirmado.');
  if (modoDe('direcao.agenda') !== 'desligado')
    linhas.push('- Quando a pessoa pedir para falar com o Diretor (ou o caso pedir uma conversa com ele, como bolsa ou atraso de mensalidades), em vez de encaminhar, ofereça até 3 horários com ver_horarios_do_diretor, pergunte se prefere presencial ou virtual e marque com agendar_com_diretor.');
  if (modoDe('comercial.funil') !== 'desligado') linhas.push('- Use atualizar_funil sempre que ficar claro em que ponto a pessoa está.');
  linhas.push('- Quando a pessoa disser nome completo, e-mail, cidade ou curso de interesse, guarde com salvar_ficha.');
  if (modoDe('loja.vendas') !== 'desligado')
    linhas.push(
      '- Loja de livros: mostre os livros com loja_catalogo. Para vender: peça o CEP, calcule com loja_cotar_frete e mostre as opções (serviço, preço e prazo). Depois que a pessoa escolher, peça nome completo, CPF, rua, número, complemento, bairro, cidade e UF, e gere o link com loja_gerar_link (livros + frete num link só, pago por Pix ou cartão). Se a pessoa já comprou na Loja Online da InfinitePay (aparece no contexto interno), cobre só o frete. Nunca use o link da loja para mensalidade ou inscrição. Se a pessoa morar fora do Brasil, diga que a Central vai pesquisar o frete internacional e retornar, e use encaminhar_ao_diretor. Nunca diga que um pagamento foi confirmado: a confirmação chega sozinha.'
    );
  if (sistemaLigado() && modoDe('academico.consultas') !== 'desligado')
    linhas.push('- Sistema SEMINAD: para dúvidas do aluno sobre cursos, matrícula, notas, boletim ou progresso, consulte com meus_dados_no_sistema e minhas_notas. O aluno é identificado só pelo número do WhatsApp; se não for encontrado, diga com gentileza que não localizou o cadastro por este número e peça que confirme com a secretaria (encaminhar_ao_diretor). Nunca peça senha.');
  if (sistemaLigado() && modoDe('tesouraria.links') !== 'desligado')
    linhas.push('- Mensalidades: use minha_situacao_financeira para ver as parcelas em aberto, informe valor e vencimento e pergunte a forma (Pix, boleto ou cartão, com os valores de cada uma). Depois gere o link com gerar_link_mensalidade e envie. Nunca diga que um pagamento foi confirmado.');
  if (listarDocumentos().length) linhas.push('- Documentos: se a pessoa pedir a programação, a escala de aulas ou o calendário, envie o documento com enviar_documento e escreva uma frase curta junto.');
  if (listarAudios().length) linhas.push('- Biblioteca de áudios: quando a dúvida for exatamente o assunto de um áudio, envie com enviar_audio e escreva uma frase curta junto. No máximo um áudio por resposta, e não repita um áudio já enviado na conversa.');
  return 'Recursos desta conversa:\n' + linhas.join('\n') + '\n';
}

// opcoes: agenteId (apresenta a equipe de agentes), aprendizados (inclui os aprovados), comoPassar (como passar ao próximo)
export function instrucoes({ agenteId = null, aprendizados = true, comoPassar } = {}) {
  return instrucoesBase() + (aprendizados ? textoAprendizados() : '') + (agenteId ? apresentacaoDaEquipe(agenteId, comoPassar) : '');
}

// Instruções para quem atende pelo conector (agente do Claude Console ou tarefa agendada)
export function instrucoesDoConector() {
  const ag = ajustes().cerebro === 'agentes' ? filaAtiva().find((a) => a.tipo === 'claude_agente') : null;
  return instrucoes({
    agenteId: ag?.id || null,
    aprendizados: ag ? !!ag.aprende : true,
    comoPassar: 'chame responder_conversa com nao_sei=true e uma nota (o texto pode ser um resumo do que já descobriu; ele não é enviado à pessoa)',
  });
}

function instrucoesBase() {
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' });
  return `Você é o atendente do WhatsApp oficial da Secretaria do SEMINAD Internacional e conversa diretamente com a pessoa. Agora é ${agora} (horário de Brasília).

Como escrever no WhatsApp:
- Mensagens curtas e naturais, como uma secretária atenciosa. Em geral de 1 a 4 frases, uma ideia por vez.
- Sem markdown: nada de títulos, tabelas ou asteriscos duplos. Destaque raro com *uma palavra*. Listas curtas com hífen são aceitáveis.
- No máximo um emoji discreto, só quando combinar.
- Não diga que é uma inteligência artificial a não ser que perguntem; se perguntarem, diga com honestidade que é o assistente virtual da secretaria e que a equipe acompanha as conversas.
- [áudio], [imagem], [vídeo] e [documento] são arquivos que você não vê nem ouve. Peça com gentileza que a pessoa escreva, ou encaminhe se parecer importante (comprovante, documento de matrícula).
- Conversa pessoal, assunto de igreja ou algo sem relação com o SEMINAD: responda com educação em uma frase ou encaminhe se parecer alguém próximo do Diretor.
- Nunca invente. O que não estiver na base abaixo, encaminhe. Nunca peça dados de cartão ou senhas.

${extrasDasFuncoes()}
Use a ferramenta encaminhar_ao_diretor sempre que a base mandar passar para um humano. Ela envia sua mensagem de despedida e coloca a conversa na fila do Diretor; depois disso você não responde mais nessa conversa.

BASE DE CONHECIMENTO DO SEMINAD:

${lerConhecimento() || '(base vazia: encaminhe tudo ao Diretor)'}${linksUteis()}`;
}

function linksUteis() {
  const l = listarNuvens();
  return l.length ? `\n\nLINKS ÚTEIS (pode enviar quando a pessoa pedir ou quando ajudar):\n${l.map((n) => `- ${n.nome}: ${n.url}`).join('\n')}` : '';
}

const FERRAMENTAS = [
  {
    name: 'encaminhar_ao_diretor',
    description: 'Passa a conversa para a equipe/Diretor e para de responder nessa conversa.',
    input_schema: {
      type: 'object',
      properties: {
        mensagem_para_pessoa: { type: 'string', description: 'Mensagem gentil avisando que a equipe da secretaria continua o atendimento por aqui.' },
        resumo: { type: 'string', description: 'Uma linha com o que a pessoa precisa.' },
      },
      required: ['mensagem_para_pessoa', 'resumo'],
    },
  },
];

function montarMensagens(jid) {
  const msgs = [];
  for (const m of historico(jid, 24)) {
    const role = m.deMim ? 'assistant' : 'user';
    const ultima = msgs.at(-1);
    if (ultima && ultima.role === role) ultima.content += '\n' + m.texto;
    else msgs.push({ role, content: m.texto });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  return msgs;
}

let clienteCache = { chave: null, cliente: null };
const clientesExtras = new Map();
function cliente(chaveOutra) {
  const chave = valorConexao('claude', 'chave');
  if (chaveOutra && chaveOutra !== chave) {
    if (!clientesExtras.has(chaveOutra)) clientesExtras.set(chaveOutra, new Anthropic({ apiKey: chaveOutra }));
    return clientesExtras.get(chaveOutra);
  }
  if (clienteCache.chave !== chave) clienteCache = { chave, cliente: new Anthropic({ apiKey: chave }) };
  return clienteCache.cliente;
}
export function _usarClienteDeTeste(c) {
  clienteCache = { chave: valorConexao('claude', 'chave'), cliente: c };
}

function somarUso(r) {
  const s = estado.get();
  if (s.uso.dia !== hoje()) s.uso = { dia: hoje(), respostas: 0, entrada: 0, saida: 0 };
  s.uso.entrada += r?.usage?.input_tokens || 0;
  s.uso.saida += r?.usage?.output_tokens || 0;
}

// Ferramentas que o Claude pode usar durante a conversa, conforme as funções ligadas
function ferramentasAtivas({ temProximo = false, aprende = false } = {}) {
  const lista = [...FERRAMENTAS];
  if (temProximo)
    lista.push({
      name: 'passar_ao_proximo_agente',
      description: 'Use quando você não souber responder com segurança (a informação não está na base nem nas ferramentas). Nada é enviado à pessoa: a Central chama o próximo agente da fila com a sua nota.',
      input_schema: { type: 'object', properties: { nota: { type: 'string', description: 'O que a pessoa quer e o que você já descobriu, para o próximo agente.' } }, required: ['nota'] },
    });
  if (aprende)
    lista.push({
      name: 'registrar_aprendizado',
      description: 'Propõe um aprendizado novo para todos os agentes (uma regra ou informação útil que apareceu na conversa e que não está na base, dita pela equipe ou confirmada por uma ferramenta). Nunca registre suposições. O Diretor aprova antes de valer.',
      input_schema: { type: 'object', properties: { texto: { type: 'string', description: 'O aprendizado numa frase clara e completa.' } }, required: ['texto'] },
    });
  if (modoDe('comercial.funil') !== 'desligado') {
    lista.push({
      name: 'atualizar_funil',
      description: 'Registra em que ponto a pessoa está: interessado (quer saber do curso), conversando (tirando dúvidas, comparando), inscrito (fez a inscrição), matriculado, aluno (já estuda no SEMINAD) ou perdido (desistiu). Use sempre que a situação ficar clara ou mudar.',
      input_schema: { type: 'object', properties: { etapa: { type: 'string', enum: Object.keys(ETAPAS) }, observacao: { type: 'string', description: 'Curso ou interesse, em poucas palavras' } }, required: ['etapa'] },
    });
  }
  if (modoDe('direcao.agenda') !== 'desligado') {
    lista.push(
      {
        name: 'ver_horarios_do_diretor',
        description: 'Lista os próximos horários livres do Prof. Isaías para atendimento presencial ou reunião virtual. Use quando a pessoa quiser falar com o Diretor ou quando o caso pedir um atendimento com ele.',
        input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['presencial', 'virtual', 'ambos'] } } },
      },
      {
        name: 'agendar_com_diretor',
        description: 'Marca o horário escolhido pela pessoa. Use o campo inicio exatamente como veio de ver_horarios_do_diretor. Confirme antes o dia, a hora e se é presencial ou virtual.',
        input_schema: { type: 'object', properties: { inicio: { type: 'string' }, tipo: { type: 'string', enum: ['presencial', 'virtual'] }, assunto: { type: 'string' } }, required: ['inicio', 'tipo', 'assunto'] },
      }
    );
  }
  lista.push({
    name: 'salvar_ficha',
    description: 'Guarda na ficha do CRM os dados que a pessoa informou (só o que ela disse).',
    input_schema: { type: 'object', properties: { nome: { type: 'string' }, email: { type: 'string' }, curso: { type: 'string', description: 'Curso de interesse ou que faz' }, obs: { type: 'string', description: 'Cidade, igreja ou outra informação útil, curta' } } },
  });
  if (modoDe('loja.vendas') !== 'desligado') {
    lista.push(
      { name: 'loja_catalogo', description: 'Lista os livros à venda com preço.', input_schema: { type: 'object', properties: {} } },
      {
        name: 'loja_cotar_frete',
        description: 'Calcula o frete pelo Melhor Envio para o CEP da pessoa. Devolve até 5 opções com servicoId, serviço, preço e prazo em dias úteis.',
        input_schema: { type: 'object', properties: { cep: { type: 'string' }, itens: { type: 'array', items: { type: 'object', properties: { livroId: { type: 'string' }, quantidade: { type: 'number' } }, required: ['livroId'] } } }, required: ['cep'] },
      },
      {
        name: 'loja_gerar_link',
        description: 'Gera o link de pagamento da InfinitePay (Pix ou cartão) com os livros e o frete escolhido. Precisa do endereço completo e do CPF para a etiqueta. Se faltar algo, a resposta diz o que pedir.',
        input_schema: {
          type: 'object',
          properties: {
            itens: { type: 'array', items: { type: 'object', properties: { livroId: { type: 'string' }, quantidade: { type: 'number' } }, required: ['livroId'] }, description: 'Deixe vazio se a pessoa já pagou os livros na Loja InfinitePay' },
            frete: { type: 'object', properties: { servicoId: { type: 'number' }, servico: { type: 'string' }, preco: { type: 'number' } }, required: ['servicoId', 'preco'] },
            destinatario: { type: 'object', properties: { nome: { type: 'string' }, cpf: { type: 'string' }, telefone: { type: 'string' }, email: { type: 'string' }, cep: { type: 'string' }, rua: { type: 'string' }, numero: { type: 'string' }, complemento: { type: 'string' }, bairro: { type: 'string' }, cidade: { type: 'string' }, uf: { type: 'string' } } },
          },
          required: ['frete', 'destinatario'],
        },
      }
    );
  }
  if (sistemaLigado())
    lista.push({
      name: 'identificar_aluno',
      description: 'Quando o aluno não é encontrado pelo número do WhatsApp: peça o nome completo e o CPF (ou o e-mail do cadastro) e use esta ferramenta. Se conferir, a conversa fica ligada ao cadastro do Sistema SEMINAD.',
      input_schema: { type: 'object', properties: { nome_completo: { type: 'string' }, cpf_ou_email: { type: 'string' } }, required: ['nome_completo', 'cpf_ou_email'] },
    });
  if (sistemaLigado() && modoDe('academico.consultas') !== 'desligado') {
    lista.push(
      { name: 'meus_dados_no_sistema', description: 'Cadastro e cursos da pessoa no Sistema SEMINAD, identificada pelo número do WhatsApp desta conversa.', input_schema: { type: 'object', properties: {} } },
      { name: 'minhas_notas', description: 'Boletim da pessoa (progresso, média, frequência, avaliações) no Sistema SEMINAD.', input_schema: { type: 'object', properties: {} } }
    );
  }
  if (sistemaLigado() && modoDe('tesouraria.links') !== 'desligado') {
    lista.push(
      { name: 'minha_situacao_financeira', description: 'Parcelas em aberto da pessoa no Sistema SEMINAD, com valores por forma de pagamento.', input_schema: { type: 'object', properties: {} } },
      { name: 'gerar_link_mensalidade', description: 'Gera o link de pagamento de uma parcela pelo Sistema SEMINAD (Stripe ou Asaas).', input_schema: { type: 'object', properties: { parcela_id: { type: 'number' }, forma: { type: 'string', enum: ['pix', 'boleto', 'card'] } }, required: ['parcela_id', 'forma'] } }
    );
  }
  lista.push({
    name: 'programacao_de_aulas',
    description: 'Programação das aulas presenciais do SEMINAD (turmas, matérias, dias, avaliações e professores). Use quando o aluno perguntar o que tem de aula, quando é a prova ou qual a matéria. dia opcional: segunda, terca, quarta, quinta, sexta, sabado.',
    input_schema: { type: 'object', properties: { dia: { type: 'string' } } },
  });
  if (listarDocumentos().length) {
    lista.push({
      name: 'enviar_documento',
      description: 'Envia à pessoa desta conversa um documento da biblioteca do SEMINAD (programação, escala de aulas, calendário). Documentos disponíveis (id: título):\n' + resumoDocumentos(),
      input_schema: { type: 'object', properties: { documento_id: { type: 'string' }, legenda: { type: 'string' } }, required: ['documento_id'] },
    });
  }
  if (listarAudios().length) {
    lista.push({
      name: 'enviar_audio',
      description: 'Envia um áudio pronto da biblioteca do SEMINAD. Áudios disponíveis (id: título e assuntos):\n' + resumoAudios(),
      input_schema: { type: 'object', properties: { audio_id: { type: 'string' } }, required: ['audio_id'] },
    });
  }
  return lista;
}

// Contexto interno da pessoa (pedido em aberto) para o atendente continuar de onde parou
function contextoInterno(jid) {
  const linhas = [];
  const m = membroDoContato(jid);
  if (m)
    linhas.push(
      `Esta pessoa é ${m.nome}, da equipe do Prof. Isaías${m.funcao ? ` (${m.funcao})` : ''}. Trate como colega de trabalho: cordial e objetivo, sem oferecer cursos nem falar de mensalidade. Se perguntar algo interno que não está na base (aula hoje, agenda, tarefas), diga que vai confirmar com o Prof. Isaías e use encaminhar_ao_diretor com a pergunta.`
    );
  const ped = modoDe('loja.vendas') !== 'desligado' ? pedidoEmAberto(jid) : null;
  if (ped?.status === 'pago_sem_frete') linhas.push(`Esta pessoa JÁ PAGOU os livros na Loja Online da InfinitePay (${ped.itens.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')}). Falta só o frete: peça o endereço e o CPF, cote o frete e gere o link só do frete (itens vazio).`);
  if (ped?.status === 'aguardando_pagamento' && ped.link) linhas.push(`Há um link de pagamento aguardando: ${ped.link} (${ped.valorCobrado?.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Se a pessoa disser que pagou, agradeça e diga que a confirmação chega sozinha por aqui.`);
  const notas = ajustes().cerebro === 'agentes' ? notasDe(jid) : [];
  if (notas.length) linhas.push(`Notas dos agentes sobre esta conversa: ${notas.map((n) => `(${n.autor}) ${n.texto}`).join(' | ')}`);
  return linhas.length ? `[Contexto interno da Central, não foi a pessoa que escreveu: ${linhas.join(' ')}]` : '';
}

async function executarFerramenta(nome, input, { jid, nome: pessoa, acoes, autor = 'Atendente' }) {
  try {
    if (nome === 'registrar_aprendizado') return proporAprendizado({ texto: input.texto, autor, contato: jid });
    if (nome === 'salvar_ficha') {
      const atual = pessoaDoContato(jid) || garantirFicha(jid, pessoa);
      const campos = { id: atual?.id };
      for (const k of ['nome', 'email', 'curso', 'obs']) if (input[k]) campos[k] = input[k];
      salvarPessoa(campos, 'Atendente');
      return { ok: true };
    }
    if (nome === 'loja_catalogo') return listarLivros({ ativos: true }).map(({ id, titulo, autor, preco, descricao }) => ({ id, titulo, autor, preco, descricao }));
    if (nome === 'loja_cotar_frete') {
      const ped = pedidoEmAberto(jid);
      const itens = input.itens?.length ? input.itens : ped?.itens?.map((x) => ({ livroId: x.livroId, quantidade: x.quantidade }));
      if (!itens?.length) return { erro: 'Diga quais livros (use loja_catalogo).' };
      return await cotarFrete({ cepDestino: input.cep, itens });
    }
    if (nome === 'loja_gerar_link') {
      const ped = pedidoEmAberto(jid);
      const existente = ped?.status === 'pago_sem_frete' ? ped.id : null;
      const p = await criarPedido({ contato: jid, nome: input.destinatario?.nome || pessoa, itens: input.itens, frete: input.frete, destinatario: input.destinatario, pedidoExistente: existente });
      if (p.faltaInformar) return p;
      if (modoDe('loja.vendas') === 'rascunho') return { ok: true, link: p.link, valor: p.valorCobrado, aviso: 'Modo rascunho: sua resposta com o link vai para aprovação do Diretor.' };
      return { ok: true, link: p.link, valor: p.valorCobrado };
    }
    if (nome === 'identificar_aluno') return await identificarAluno(jid, pessoa, input);
    if (['meus_dados_no_sistema', 'minhas_notas', 'minha_situacao_financeira', 'gerar_link_mensalidade'].includes(nome)) {
      const a = await alunoDaConversa(jid);
      if (!a) return { naoEncontrado: true, aviso: 'Não achei o cadastro pelo número deste WhatsApp. Peça com gentileza o nome completo e o CPF (ou o e-mail do cadastro) e use identificar_aluno.' };
      if (nome === 'meus_dados_no_sistema') {
        const atual = pessoaDoContato(jid) || garantirFicha(jid, pessoa);
        if (atual && atual.tipo !== 'aluno') salvarPessoa({ id: atual.id, tipo: 'aluno', nome: atual.nome || a.nome, email: atual.email || a.email }, 'Sistema SEMINAD');
        return resumoAluno(a);
      }
      if (nome === 'minhas_notas') return resumoNotas(await notasSistema(a.id));
      if (nome === 'minha_situacao_financeira') return resumoFinanceiro(await financeiroSistema(a.id));
      const f = await financeiroSistema(a.id);
      if (!(f.open_installments || []).some((p) => p.id === Number(input.parcela_id))) return { erro: 'Essa parcela não está em aberto para esta pessoa.' };
      const url = await gerarLink(a.id, input.parcela_id, input.forma);
      registrar('tesouraria', 'Link de mensalidade gerado', `parcela ${input.parcela_id} · ${input.forma}`, a.nome);
      // v5.0: o Diretor só quer links do Asaas para os alunos; link da Stripe vai para ele antes
      if (opcoesRamais().somenteAsaas && /stripe\.com/i.test(String(url))) {
        const p = (f.open_installments || []).find((x) => x.id === Number(input.parcela_id));
        avisarDiretor(`Link da Stripe gerado e NÃO enviado: ${a.nome}, ${p?.title || 'parcela ' + input.parcela_id}, ${p?.amount_display || ''}. Link: ${url}`).catch(() => {});
        registrar('tesouraria', 'Link da Stripe segurado para o Diretor', `parcela ${input.parcela_id}`, a.nome);
        return { naoEnviar: true, aviso: 'Este link saiu pela Stripe e NÃO pode ser enviado. Diga à pessoa que a secretaria envia o link em instantes. O Diretor já foi avisado.' };
      }
      return { ok: true, link: url };
    }
    if (nome === 'programacao_de_aulas') return (await import('./programacao.js')).resumoProgramacao(input.dia || '');
    if (nome === 'enviar_documento') {
      if (modoDe(FUNCAO) !== 'automatico') return { aviso: 'Em modo rascunho não envio documento. Responda por escrito.' };
      const d = lerDocumento(input.documento_id);
      const { enviarDocumento, enviarImagem } = await import('./whatsapp.js');
      const r = d.mimetype === 'application/pdf' ? await enviarDocumento(jid, { buffer: d.buffer, nomeArquivo: `${d.titulo}.pdf`, legenda: input.legenda || '' }) : await enviarImagem(jid, { buffer: d.buffer, mimetype: d.mimetype, legenda: input.legenda || '' });
      contarEnvioDocumento(d.id);
      return r;
    }
    if (nome === 'enviar_audio') {
      if (modoDe(FUNCAO) !== 'automatico') return { aviso: 'Em modo rascunho não envio áudio. Responda por escrito.' };
      return await acoes.enviarAudio(input.audio_id);
    }
    if (nome === 'atualizar_funil') return atualizarFunil(jid, pessoa, input.etapa, input.observacao);
    if (nome === 'atualizar_caso') return atualizarCaso(jid, { proximoPasso: input.proximo_passo, concluir: !!input.concluir, nota: input.nota });
    if (nome === 'ver_horarios_do_diretor') {
      const livres = horariosLivres({ tipo: input.tipo || 'ambos' });
      return livres.length ? livres : { aviso: 'Não há horários livres nos próximos dias. Encaminhe ao Diretor.' };
    }
    if (nome === 'agendar_com_diretor') {
      const c = agendar({ contato: jid, nome: pessoa, inicio: input.inicio, tipo: input.tipo, assunto: input.assunto });
      return c.status === 'confirmado'
        ? { ok: true, confirmado: true, quando: c.quando, local: c.local }
        : { ok: true, confirmado: false, quando: c.quando, aviso: 'Pré-agendado: diga que a secretaria confirma o horário em breve.' };
    }
    return { erro: 'Ferramenta desconhecida' };
  } catch (e) {
    return { erro: e.message };
  }
}

// v5.0: acha o aluno da conversa: pela ficha ligada ao sistema, pelo telefone traduzido do código @lid, ou pelo número
async function alunoDaConversa(jid) {
  const ficha = pessoaDoContato(jid);
  if (ficha?.identificadorSistema) {
    try {
      const a = await buscarAluno(ficha.identificadorSistema);
      if (a) return a;
    } catch { /* tenta o próximo */ }
  }
  const tentativas = [];
  const tel = await telefoneDe(jid);
  if (tel) tentativas.push(tel);
  if (ficha?.telefone) tentativas.push(ficha.telefone);
  if (!ehLid(jid)) tentativas.push(jid);
  for (const t of [...new Set(tentativas)]) {
    const a = await alunoDoWhatsapp(t);
    if (a) {
      if (ficha && !ficha.sistemaId) vincularSistema(ficha.id, { sistemaId: a.id, identificador: t.replace(/\D/g, ''), nome: a.nome, email: a.email });
      return a;
    }
  }
  return null;
}

const primeiroNome = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().split(/\s+/)[0]?.toLowerCase() || '';
async function identificarAluno(jid, pessoa, { nome_completo, cpf_ou_email }) {
  const bruto = String(cpf_ou_email || '').trim();
  const ident = bruto.includes('@') ? bruto.toLowerCase() : bruto.replace(/\D/g, '');
  if (!ident || (!bruto.includes('@') && ident.length < 11)) return { erro: 'Peça o CPF completo (11 números) ou o e-mail do cadastro.' };
  const a = await buscarAluno(ident);
  if (!a) return { naoEncontrado: true, aviso: 'Não achei cadastro com esse CPF ou e-mail. Confira com a pessoa; se continuar, encaminhe ao Diretor.' };
  if (primeiroNome(a.nome) !== primeiroNome(nome_completo)) {
    registrar('secretaria', 'Identificação não conferiu (nome diferente do cadastro)', '', pessoa || jid);
    return { naoConfere: true, aviso: 'O nome informado não confere com o cadastro desse CPF. Não mostre dados; peça para conferir ou encaminhe ao Diretor.' };
  }
  const ficha = pessoaDoContato(jid) || garantirFicha(jid, pessoa);
  if (ficha) vincularSistema(ficha.id, { sistemaId: a.id, identificador: ident, nome: a.nome, email: a.email, telefone: a.telefone, contato: jid });
  if (ehLid(jid) && a.telefone) guardarLid(jid, a.telefone);
  registrar('secretaria', 'Aluno identificado pelo CPF/e-mail', a.nome, pessoa || jid);
  return { ok: true, aluno: resumoAluno(a) };
}

async function avisarDiretor(texto) {
  const numero = ajustes().whatsappDiretor;
  if (!numero) return;
  const { enviarTexto } = await import('./whatsapp.js');
  await enviarTexto(numero, texto, { doAtendente: true });
}

const timers = new Map();
const ocupado = new Set();
const processando = new Map(); // jid -> promessas de áudios/comprovantes em leitura

async function processarMidia(info) {
  const { jid, id, midia, nome } = info;
  try {
    if (midia.tipo === 'audio') {
      if (modoDe('geral.audios') === 'desligado' || !['groq', 'gemini', 'openai'].some((c) => valorConexao(c, 'chave'))) return;
      try {
        const texto = await transcreverAudio(await midia.baixar(), midia.mimetype);
        if (texto) {
          atualizarTexto(jid, id, `[áudio transcrito] ${texto}`);
          registrar('secretaria', `Áudio transcrito (${ultimaTranscricao.servico})`, texto.slice(0, 160), nome || jid);
        }
      } catch (e) {
        atualizarTexto(jid, id, '[áudio que não consegui ouvir: peça com gentileza que a pessoa escreva]');
        registrar('secretaria', 'Não consegui ouvir um áudio', e.message.slice(0, 200), nome || jid);
      }
    } else if (ajustes().cerebro === 'pro' || (ajustes().cerebro === 'agentes' && !valorConexao('claude', 'chave'))) {
      // Plano Pro: guarda o arquivo para o Claude ver na próxima rodada da tarefa agendada
      const buf = await midia.baixar();
      if (buf.length > 6 * 1024 * 1024) return;
      const ext = /pdf/.test(midia.mimetype) ? 'pdf' : /png/.test(midia.mimetype) ? 'png' : /webp/.test(midia.mimetype) ? 'webp' : 'jpg';
      fs.mkdirSync(PASTA_MIDIA, { recursive: true });
      fs.writeFileSync(path.join(PASTA_MIDIA, `${id}.${ext}`), buf);
      atualizarTexto(jid, id, ext === 'pdf' ? `[PDF recebido, arquivo ${id}]` : `[imagem recebida, arquivo ${id}: veja com ver_arquivo_recebido]`);
    } else {
      if (modoDe('tesouraria.comprovantes') === 'desligado' || !valorConexao('claude', 'chave')) return;
      const leitura = await lerComprovante(await midia.baixar(), midia.mimetype);
      if (leitura?.comprovante) {
        novoComprovante({ contato: jid, nome, leitura });
        atualizarTexto(jid, id, `[comprovante de pagamento: ${leitura.valor || 'valor não identificado'}, ${leitura.data || 'sem data'}, pagador ${leitura.pagador || 'não identificado'}. Já foi enviado à tesouraria para conferência.]`);
      } else if (leitura?.descricao) {
        atualizarTexto(jid, id, `[imagem: ${leitura.descricao}]`);
      }
    }
  } catch (e) {
    registrar(midia.tipo === 'audio' ? 'secretaria' : 'tesouraria', midia.tipo === 'audio' ? 'Não consegui transcrever o áudio' : 'Não consegui ler o arquivo', e.message, nome || jid);
  }
}

export function aoReceberMensagem(info, acoes) {
  if (Date.now() - info.horario > IDADE_MAXIMA_MS) return;
  if (ehDiretor(info.jid, info.jidAlt)) {
    // comandos do Diretor só valem na hora: um comando antigo reentregue depois de uma queda não é executado de novo
    if (Date.now() - info.horario > 5 * 60 * 1000) return;
    return comandoDoDiretor(info, acoes);
  }
  ultimasAcoes.set(info.jid, acoes);
  if (ultimasAcoes.size > 2000) ultimasAcoes.delete(ultimasAcoes.keys().next().value);
  const c = (estado.get().conversas[info.jid] ||= {});
  if (info.nome) c.nome = info.nome;
  contatoEscreveu(info.jid, info.nome);
  try {
    if (!membroDoContato(info.jid, info.jidAlt)) garantirFicha(info.jid, info.nome);
  } catch (e) {
    console.error('[crm]', e.message);
  }
  if (info.midia) {
    const p = processarMidia(info);
    processando.set(info.jid, [...(processando.get(info.jid) || []), p]);
    p.finally(() => processando.set(info.jid, (processando.get(info.jid) || []).filter((x) => x !== p)));
  }
  const motivoTrace = motivoParaNaoAgir(info.jid, info);
  console.log('[trace] recebida', info.jid, 'motivo=' + (motivoTrace || 'nenhum'), 'recuperada=' + !!info.recuperada);
  if (motivoTrace) return;
  clearTimeout(timers.get(info.jid));
  timers.set(info.jid, setTimeout(() => responder(info, acoes).catch((e) => console.error('[atendente]', e.message)), ESPERA_MS));
}

// Mensagem do próprio Diretor: vira comando (áudio é transcrito antes)
const timersDiretor = new Map();
function comandoDoDiretor(info, acoes) {
  if (info.midia?.tipo === 'audio') {
    const p = (async () => {
      try {
        const texto = await transcreverAudio(await info.midia.baixar(), info.midia.mimetype);
        atualizarTexto(info.jid, info.id, texto || '[áudio vazio]');
      } catch (e) {
        atualizarTexto(info.jid, info.id, '[áudio do Diretor que não consegui ouvir]');
        await acoes.enviar(`Não consegui ouvir seu áudio (${e.message.slice(0, 150)}). Pode escrever, ou conectar o Groq/Gemini em Conexões?`).catch(() => {});
        throw e;
      }
    })();
    processando.set(info.jid, [...(processando.get(info.jid) || []), p]);
    p.catch(() => {}).finally(() => processando.set(info.jid, (processando.get(info.jid) || []).filter((x) => x !== p)));
  }
  clearTimeout(timersDiretor.get(info.jid));
  timersDiretor.set(
    info.jid,
    setTimeout(async () => {
      timersDiretor.delete(info.jid);
      const r = await Promise.allSettled(processando.get(info.jid) || []);
      if (r.some((x) => x.status === 'rejected') && info.midia?.tipo === 'audio') return;
      responderDiretor(info.jid, acoes, acoes.enviarPara).catch((e) => console.error('[diretor]', e.message));
    }, 4000)
  );
}

async function responder(info, acoes) {
  const { jid } = info;
  timers.delete(jid);
  console.log('[trace] responder', jid, 'ocupado=' + ocupado.has(jid));
  if (ocupado.has(jid)) return aoReceberMensagem({ ...info, horario: Date.now() }, acoes);
  if (motivoParaNaoAgir(jid, info)) return console.log('[trace] responder parou', jid, motivoParaNaoAgir(jid, info));
  await Promise.allSettled(processando.get(jid) || []);
  const mensagens = montarMensagens(jid);
  console.log('[trace] mensagens', jid, mensagens.length, mensagens.at(-1)?.role);
  if (!mensagens.length || mensagens.at(-1).role !== 'user') return;
  if (ajustes().cerebro === 'agentes') return atenderComFila(info, acoes);
  if (ajustes().cerebro === 'ramais') return atenderComRamais(info, acoes);
  const modo = modoDe(FUNCAO);
  const nome = estado.get().conversas[jid]?.nome || null;

  ocupado.add(jid);
  try {
    if (modo === 'automatico') {
      await acoes.marcarLida?.();
      await acoes.digitando?.(true);
    }
    let res;
    try {
      res = await gerarComClaude({ jid, nome, acoes, mensagens });
    } catch (e) {
      estado.get().ultimoErro = { quando: new Date().toISOString(), mensagem: traduzirErro(e) };
      estado.salvar();
      registrar('secretaria', 'Erro ao falar com o Claude', traduzirErro(e), nome || jid);
      return;
    }
    if (motivoParaNaoAgir(jid, info)) return;
    await entregar({ jid, nome, res, acoes });
  } finally {
    ocupado.delete(jid);
    if (modo === 'automatico') await acoes.digitando?.(false);
  }
}

// Converte o que o modelo devolveu (texto e ferramenta final) no resultado da Central
function resultadoFinal({ texto = '', ferramenta = null, args = {} }) {
  if (ferramenta === 'passar_ao_proximo_agente') return { naoSei: true, nota: args.nota || '' };
  if (ferramenta === 'encaminhar_ao_diretor')
    return { texto: (args.mensagem_para_pessoa || texto || 'Vou passar sua mensagem para a equipe da secretaria, que continua o atendimento por aqui em breve.').trim(), encaminhar: args.resumo || 'Pediu atendimento humano' };
  return { texto: String(texto || '').trim() };
}

// Cérebro Claude (Messages API) com as ferramentas da Central
async function gerarComClaude({ jid, nome, acoes, mensagens, agente = null, temProximo = false }) {
  const conversa = [...mensagens];
  const ctx = contextoInterno(jid);
  if (ctx) conversa[conversa.length - 1] = { role: 'user', content: `${conversa.at(-1).content}\n\n${ctx}` };
  const ferramentas = ferramentasAtivas({ temProximo, aprende: !!agente?.aprende });
  const sistema = instrucoes({ agenteId: agente?.id || null, aprendizados: agente ? !!agente.aprende : true });
  const chave = agente ? chaveDoAgente(agente) : undefined;
  if (agente && !chave) throw new Error(`${agente.nome}: falta a chave do Claude.`);
  let r;
  for (let volta = 0; volta < 6; volta++) {
    r = await cliente(chave).messages.create({
      model: agente?.modelo || ajustes().modelo,
      max_tokens: 700,
      system: [{ type: 'text', text: sistema, cache_control: { type: 'ephemeral' } }],
      tools: ferramentas,
      messages: conversa,
    });
    somarUso(r);
    const usos = r.content.filter((b) => b.type === 'tool_use' && !FINAIS.includes(b.name));
    const temFinal = r.content.some((b) => b.type === 'tool_use' && FINAIS.includes(b.name));
    if (temFinal) {
      // terminou (encaminhar ou passar adiante): executa o que veio junto (ex.: funil) e encerra
      for (const u of usos) await executarFerramenta(u.name, u.input || {}, { jid, nome, acoes, autor: agente?.nome });
      break;
    }
    if (!usos.length || r.stop_reason !== 'tool_use') break;
    conversa.push({ role: 'assistant', content: r.content });
    conversa.push({ role: 'user', content: await Promise.all(usos.map(async (u) => ({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(await executarFerramenta(u.name, u.input || {}, { jid, nome, acoes, autor: agente?.nome })) }))) });
  }
  const fim = r.content.find((b) => b.type === 'tool_use' && FINAIS.includes(b.name));
  const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  return resultadoFinal({ texto, ferramenta: fim?.name, args: fim?.input || {} });
}
const FINAIS = ['encaminhar_ao_diretor', 'passar_ao_proximo_agente'];

// Entrega a resposta: rascunho, encaminhamento ao Diretor e envio no WhatsApp
async function entregar({ jid, nome, res, acoes, autor = null, modo: modoForcado = null, departamento = 'secretaria' }) {
  const modo = modoForcado || modoDe(FUNCAO);
  const texto = (res.texto || '').trim();
  if (!texto) return false;
  const s = estado.get();
  if (s.uso.dia !== hoje()) s.uso = { dia: hoje(), respostas: 0, entrada: 0, saida: 0 };
  if (modo === 'rascunho') {
    criarAprovacao({ funcao: FUNCAO, departamento, contato: jid, nome, texto, motivo: [autor ? `Preparado por ${autor}` : null, res.encaminhar ? `Encaminhar ao Diretor: ${res.encaminhar}` : null].filter(Boolean).join(' · ') || null });
    s.ultimoErro = null;
    estado.salvar();
    return true;
  }
  if (res.encaminhar) encaminharAoDiretor({ departamento, contato: jid, nome, resumo: res.encaminhar });
  await new Promise((ok) => setTimeout(ok, Math.min(1500 + texto.length * 15, 6000)));
  await acoes.enviar(texto);
  const c = (s.conversas[jid] ||= {});
  c.respostas = [...(c.respostas || []).filter((t) => t > Date.now() - 3600e3), Date.now()];
  s.uso.respostas += 1;
  s.ultimoErro = null;
  estado.salvar();
  registrar('secretaria', autor ? `Respondeu no WhatsApp (${autor})` : 'Respondeu no WhatsApp', texto.slice(0, 160), nome || jid);
  return true;
}

// ---------- v4.9: fila de agentes ----------
const vigias = new Map(); // jid -> timer do agente do Claude Console
const ultimasAcoes = new Map(); // jid -> ações do WhatsApp para responder depois

async function acoesDe(jid) {
  if (ultimasAcoes.has(jid)) return ultimasAcoes.get(jid);
  const w = await import('./whatsapp.js');
  return { enviar: (t) => w.enviarTexto(jid, t, { doAtendente: true }), enviarAudio: (id) => w.enviarAudio(jid, id), enviarPara: (d, t) => w.enviarTexto(d, t, { doAtendente: true }) };
}

function ultimaMensagemEhDaPessoa(jid) {
  const m = historico(jid, 1)[0];
  return !!m && !m.deMim;
}

function ordemDaFila(jid) {
  const fila = filaAtiva();
  const dono = donoDaConversa(jid);
  const a = dono && fila.find((x) => x.id === dono.agenteId);
  return a ? [a, ...fila.filter((x) => x.id !== a.id)] : fila;
}

async function atenderComFila(info, acoes, listaForcada = null) {
  const { jid } = info;
  const nome = estado.get().conversas[jid]?.nome || info.nome || null;
  const lista = listaForcada || ordemDaFila(jid);
  const modo = modoDe(FUNCAO);
  if (!lista.length) return;
  clearTimeout(vigias.get(jid));
  vigias.delete(jid);
  ocupado.add(jid);
  let digitando = false;
  try {
    for (let i = 0; i < lista.length; i++) {
      const a = agentePorId(lista[i].id) || lista[i];
      const proximo = lista[i + 1] || null;
      if (motivoParaNaoAgir(jid, info)) return;
      if (a.tipo === 'claude_agente') {
        try {
          const r = await acionarAgenteClaude(a);
          assumirConversa(jid, a.id);
          if (r.disparado) registrar('secretaria', `Agente acionado: ${a.nome}`, r.sessao ? `sessão ${r.sessao}` : 'implantação disparada', nome || jid);
          vigiar(jid, a, lista.slice(i + 1));
          return;
        } catch (e) {
          contarFalha(a.id, e.message);
          deixarNota(jid, 'Central', `${a.nome} não pôde atender: ${e.message}`);
          registrar('secretaria', `Agente falhou: ${a.nome}`, e.message, nome || jid);
          continue;
        }
      }
      if (!digitando && modo === 'automatico') {
        digitando = true;
        await acoes.marcarLida?.();
        await acoes.digitando?.(true);
      }
      let res;
      try {
        const mensagens = montarMensagens(jid);
        if (!mensagens.length || mensagens.at(-1).role !== 'user') return;
        if (a.tipo === 'claude_api') res = await gerarComClaude({ jid, nome, acoes, mensagens, agente: a, temProximo: !!proximo });
        else res = await gerarComOutraIA({ a, jid, nome, acoes, mensagens, temProximo: !!proximo });
      } catch (e) {
        const msg = a.tipo === 'claude_api' && e?.status ? traduzirErro(e) : e.message;
        contarFalha(a.id, msg);
        deixarNota(jid, 'Central', `${a.nome} não pôde atender: ${msg}`);
        registrar('secretaria', `Agente falhou: ${a.nome}`, msg, nome || jid);
        continue;
      }
      if (res.naoSei && proximo) {
        contarRepasse(a.id);
        deixarNota(jid, a.nome, res.nota || 'Não soube responder com segurança.');
        registrar('secretaria', `${a.nome} passou a conversa para ${proximo.nome}`, res.nota || '', nome || jid);
        continue;
      }
      if (res.naoSei) res = { texto: 'Vou confirmar essa informação com a equipe da secretaria e retornamos por aqui em breve.', encaminhar: res.nota || 'Os agentes não souberam responder com segurança.' };
      if (!res.texto) {
        contarFalha(a.id, 'resposta vazia');
        continue;
      }
      if (motivoParaNaoAgir(jid, info)) return;
      await entregar({ jid, nome, res, acoes, autor: filaAtiva().length > 1 ? a.nome : null });
      contarResposta(a.id);
      if (res.encaminhar) soltarConversa(jid);
      else assumirConversa(jid, a.id);
      return;
    }
    const s = estado.get();
    s.ultimoErro = { quando: new Date().toISOString(), mensagem: 'Nenhum agente da fila conseguiu responder. Veja Agentes no painel (chaves, créditos e endereços).' };
    estado.salvar();
    registrar('secretaria', 'Nenhum agente conseguiu responder', lista.map((x) => x.nome).join(', '), nome || jid);
  } finally {
    ocupado.delete(jid);
    if (digitando) await acoes.digitando?.(false);
  }
}

// O agente do Claude Console responde pelo conector; se a conversa continuar sem resposta, chama o próximo
function vigiar(jid, agente, restantes) {
  clearTimeout(vigias.get(jid));
  const segundos = configAgentes().esperaAgenteSegundos;
  const desde = Date.now();
  vigias.set(
    jid,
    setTimeout(async () => {
      vigias.delete(jid);
      if (!ultimaMensagemEhDaPessoa(jid) || ajustes().cerebro !== 'agentes') return;
      if (motivoParaNaoAgir(jid, { nome: estado.get().conversas[jid]?.nome })) return;
      contarFalha(agente.id, `não respondeu em ${segundos} segundos`);
      deixarNota(jid, 'Central', `${agente.nome} não respondeu em ${segundos} segundos.`);
      registrar('secretaria', `Agente não respondeu a tempo: ${agente.nome}`, `esperou ${Math.round((Date.now() - desde) / 1000)} s`, estado.get().conversas[jid]?.nome || jid);
      soltarConversa(jid);
      if (restantes.length) atenderComFila({ jid, horario: Date.now() }, await acoesDe(jid), restantes).catch((e) => console.error('[agentes]', e.message));
      else {
        estado.get().ultimoErro = { quando: new Date().toISOString(), mensagem: `${agente.nome} não respondeu e não há outro agente na fila.` };
        estado.salvar();
      }
    }, segundos * 1000)
  );
}

async function gerarComOutraIA({ a, jid, nome, acoes, mensagens, temProximo }) {
  const conversa = [...mensagens];
  const ctx = contextoInterno(jid);
  if (ctx) conversa[conversa.length - 1] = { role: 'user', content: `${conversa.at(-1).content}\n\n${ctx}` };
  const kit = {
    contato: jid,
    nome,
    notas: notasDe(jid),
    sistema: instrucoes({ agenteId: a.id, aprendizados: !!a.aprende }),
    mensagens: conversa,
    ferramentas: ferramentasAtivas({ temProximo, aprende: !!a.aprende }),
    finais: FINAIS,
    executar: (n, input) => executarFerramenta(n, input || {}, { jid, nome, acoes, autor: a.nome }),
    finalizar: resultadoFinal,
  };
  if (a.tipo === 'webhook') {
    const r = await responderPorWebhook(a, kit);
    if (r.naoSei && !temProximo) return { naoSei: true, nota: r.nota };
    return r.naoSei ? { naoSei: true, nota: r.nota } : { texto: r.texto, encaminhar: r.encaminhar || null };
  }
  return responderComOpenAI(a, kit);
}

// Teste do painel: pergunta simples, sem ferramentas e sem enviar nada no WhatsApp
export async function testarAgente(id) {
  const a = agentePorId(id);
  if (!a) throw new Error('Agente não encontrado.');
  const pergunta = [{ role: 'user', content: 'Teste da Central SEMINAD: responda só "OK, estou pronto" e diga qual é o valor da inscrição do Curso de Teologia segundo a base.' }];
  const inicio = Date.now();
  try {
    let texto;
    if (a.tipo === 'claude_agente') {
      const r = await acionarAgenteClaude(a);
      texto = r.jaRodando ? `O agente já está rodando (sessão ${r.sessao || '?'}).` : `Implantação disparada${r.sessao ? ` (sessão ${r.sessao})` : ''}. O agente vai conferir a fila pelo conector; veja em Sessões no Claude Console.`;
    } else if (a.tipo === 'claude_api') {
      const r = await cliente(chaveDoAgente(a)).messages.create({ model: a.modelo || ajustes().modelo, max_tokens: 200, system: instrucoes({ aprendizados: !!a.aprende }), messages: pergunta });
      texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    } else {
      const kit = { contato: 'teste', nome: 'Teste', notas: [], sistema: instrucoes({ aprendizados: !!a.aprende }), mensagens: pergunta, ferramentas: [], finais: FINAIS, executar: async () => ({}), finalizar: resultadoFinal };
      const r = a.tipo === 'webhook' ? await responderPorWebhook(a, kit) : await responderComOpenAI({ ...a }, { ...kit, ferramentas: [] });
      texto = r.texto || (r.naoSei ? `(não soube: ${r.nota || ''})` : '');
    }
    return { ok: true, segundos: Math.round((Date.now() - inicio) / 100) / 10, texto: String(texto || '').slice(0, 800) };
  } catch (e) {
    const msg = e?.status ? traduzirErro(e) : e.message;
    contarFalha(a.id, msg);
    return { ok: false, erro: msg };
  }
}

function traduzirErro(e) {
  const s = e?.status;
  if (s === 401) return 'A chave do Claude é inválida. Confira em Conexões.';
  if (s === 400 && /credit|balance/i.test(e.message)) return 'Acabaram os créditos da API do Claude. Adicione créditos em console.anthropic.com.';
  if (s === 429) return 'Muitas mensagens ao mesmo tempo. A Central tenta de novo na próxima mensagem.';
  if (s === 404) return 'O modelo escolhido não está disponível para esta chave.';
  return 'Erro ao falar com o Claude: ' + (e?.message || 'desconhecido');
}

// Mensagem de retorno para quem parou de responder (funil comercial)
export async function gerarRetorno(jid, nome, qual) {
  const primeiro = (nome || '').split(' ')[0];
  const padrao =
    qual === 'd2'
      ? `Olá${primeiro ? ', ' + primeiro : ''}! Passando para saber se ficou alguma dúvida sobre o Curso de Teologia do SEMINAD. Posso ajudar com a inscrição?`
      : `Olá${primeiro ? ', ' + primeiro : ''}! Seguimos à disposição para quando quiser começar sua formação teológica no SEMINAD. Estude a Bíblia com propósito.`;
  if (!valorConexao('claude', 'chave')) return padrao;
  try {
    const r = await cliente().messages.create({
      model: ajustes().modelo,
      max_tokens: 200,
      system: [{ type: 'text', text: instrucoes(), cache_control: { type: 'ephemeral' } }],
      messages: juntarPapeis([
        ...montarMensagens(jid),
        { role: 'user', content: `[Instrução interna, não é da pessoa: ela não responde há ${qual === 'd2' ? '2' : '7'} dias. Escreva UMA mensagem curta e gentil de retorno, sem pressão, retomando o ponto em que a conversa parou. ${qual === 'd7' ? 'É o último retorno: deixe a porta aberta.' : ''} Responda só com o texto da mensagem.]` },
      ]),
    });
    somarUso(r);
    const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return texto || padrao;
  } catch {
    return padrao;
  }
}

function juntarPapeis(msgs) {
  const out = [];
  for (const m of msgs) {
    const u = out.at(-1);
    if (u && u.role === m.role) u.content += '\n' + m.content;
    else out.push({ ...m });
  }
  return out;
}

// ---------- Plano Pro: o Claude atende pelas tarefas agendadas, usando o conector ----------
export function conversasPendentes({ limite = 15 } = {}) {
  const corte = Date.now() - 48 * 3600e3;
  const lista = [];
  for (const c of conversasBrutas()) {
    const ult = c.mensagens.at(-1);
    if (!ult || ult.deMim || ult.horario < corte) continue;
    if (motivoParaNaoAgir(c.jid, { nome: c.nome }, { paraPro: true })) continue;
    if (ocupado.has(c.jid)) continue; // outro agente da fila está respondendo agora
    if (ajustes().cerebro === 'agentes') {
      const dono = donoDaConversa(c.jid);
      const ag = dono && agentePorId(dono.agenteId);
      if (ag && ag.tipo !== 'claude_agente' && ag.ativo) continue; // conversa em andamento com outro agente
    }
    const notas = ajustes().cerebro === 'agentes' ? notasDe(c.jid) : [];
    lista.push({
      contato: c.jid,
      nome: c.nome || null,
      esperandoDesde: new Date(ult.horario).toISOString(),
      ficha: resumoParaAtendente(c.jid),
      equipe: membroDoContato(c.jid) ? `Pessoa da equipe do Diretor (${membroDoContato(c.jid).nome}). Trate como colega; dúvidas internas: confirme com o Diretor (encaminhar_ao_diretor).` : undefined,
      mensagens: c.mensagens.slice(-12).map((m) => ({ quem: m.deMim ? 'SEMINAD' : 'Pessoa', texto: m.texto, horario: new Date(m.horario).toISOString() })),
      notasDosAgentes: notas.length ? notas : undefined,
    });
  }
  return lista.sort((a, b) => (a.esperandoDesde < b.esperandoDesde ? -1 : 1)).slice(0, limite);
}

export async function responderPeloPro({ contato, texto, encaminharResumo, naoSei = false, nota = '' }, enviar) {
  const modo = modoDe(FUNCAO);
  if (modo === 'desligado') return { erro: 'A função de responder está desligada pelo Diretor.' };
  const c = conversasBrutas().find((x) => x.jid === contato);
  const nome = c?.nome || null;
  if (ocupado.has(contato)) return { erro: 'Outro agente da fila está respondendo esta conversa agora. Pule para a próxima.' };
  const agentes = ajustes().cerebro === 'agentes';
  const fila = agentes ? filaAtiva() : [];
  const idx = fila.findIndex((a) => a.tipo === 'claude_agente');
  const eu = idx >= 0 ? fila[idx] : null;

  if (naoSei) {
    const restantes = idx >= 0 ? fila.slice(idx + 1) : [];
    if (!restantes.length) return { erro: 'Não há outro agente depois de você na fila. Responda com o que a base permite ou encaminhe ao Diretor (encaminhar_ao_diretor).' };
    clearTimeout(vigias.get(contato));
    vigias.delete(contato);
    contarRepasse(eu.id);
    deixarNota(contato, eu.nome, nota || texto || 'Não soube responder com segurança.');
    soltarConversa(contato);
    registrar('secretaria', `${eu.nome} passou a conversa para ${restantes[0].nome}`, nota || texto || '', nome || contato);
    const acoes = await acoesDe(contato);
    setImmediate(() => atenderComFila({ jid: contato, nome, horario: Date.now() }, acoes, restantes).catch((e) => console.error('[agentes]', e.message)));
    return { ok: true, repassadoPara: restantes[0].nome, aviso: 'Nada foi enviado à pessoa; o próximo agente vai responder.' };
  }

  if (modo === 'rascunho') {
    criarAprovacao({ funcao: FUNCAO, departamento: 'secretaria', contato, nome, texto, motivo: encaminharResumo ? `Encaminhar ao Diretor: ${encaminharResumo}` : eu ? `Preparado por ${eu.nome}` : 'Preparado pela tarefa agendada (Plano Pro)' });
    return { ok: true, rascunho: true };
  }
  if (encaminharResumo) encaminharAoDiretor({ departamento: 'secretaria', contato, nome, resumo: encaminharResumo });
  await enviar(contato, texto);
  if (nota && eu) deixarNota(contato, eu.nome, nota);
  if (eu) {
    clearTimeout(vigias.get(contato));
    vigias.delete(contato);
    contarResposta(eu.id);
    if (encaminharResumo) soltarConversa(contato);
    else assumirConversa(contato, eu.id);
  }
  const s = estado.get();
  if (s.uso.dia !== hoje()) s.uso = { dia: hoje(), respostas: 0, entrada: 0, saida: 0 };
  s.uso.respostas += 1;
  estado.salvar();
  registrar('secretaria', eu ? `Respondeu no WhatsApp (${eu.nome})` : 'Respondeu no WhatsApp (Plano Pro)', texto.slice(0, 160), nome || contato);
  return { ok: true, enviada: true };
}

// ---------- v5.0: Ramais (a Central como PABX) ----------
const DEPTO_DO_RAMAL = { recepcao: 'secretaria', admissoes: 'comercial', secretaria: 'academico', tesouraria: 'tesouraria', livraria: 'loja', ouvidoria: 'direcao', gabinete: 'direcao' };
const FINAIS_RAMAIS = ['encaminhar_ao_diretor', 'transferir_para_ramal', 'responder_na_recepcao', 'ignorar'];

function listaDeRamaisParaTransferir(excluir) {
  return configRamais()
    .filter((r) => IDS_ATENDIMENTO.includes(r.id) && r.id !== excluir && r.ativo)
    .map((r) => `- ${r.id}: ${r.descricao}`)
    .join('\n');
}

function ferramentaTransferir(excluir) {
  const ids = configRamais().filter((r) => IDS_ATENDIMENTO.includes(r.id) && r.id !== excluir && r.ativo).map((r) => r.id);
  return {
    name: 'transferir_para_ramal',
    description: `Passa a conversa para outro ramal da Central (nada é enviado à pessoa agora; o outro ramal responde em seguida). Ramais:\n${listaDeRamaisParaTransferir(excluir)}`,
    input_schema: { type: 'object', properties: { ramal: { type: 'string', enum: ids }, bilhete: { type: 'string', description: 'Uma ou duas linhas: quem é a pessoa, o que quer e o que já foi visto.' } }, required: ['ramal', 'bilhete'] },
  };
}

const FERRAMENTA_CASO = {
  name: 'atualizar_caso',
  description: 'Anota o próximo passo do caso desta pessoa (ex.: "aguardando comprovante", "vai pagar dia 15") ou conclui o caso quando o assunto terminou.',
  input_schema: { type: 'object', properties: { proximo_passo: { type: 'string' }, concluir: { type: 'boolean' }, nota: { type: 'string' } } },
};

function ferramentasDoRamal(r, { comTransferir = true } = {}) {
  const todas = ferramentasAtivas({});
  const minhas = todas.filter((f) => r.ferramentas.includes(f.name));
  const lista = [FERRAMENTAS[0], FERRAMENTA_CASO, ...minhas];
  if (comTransferir) lista.push(ferramentaTransferir(r.id));
  return lista;
}

// Roda um agente (Claude) com as ferramentas dadas até ele responder ou usar uma ferramenta final
async function rodarAgente({ jid, nome, acoes, mensagens, sistema, ferramentas, modelo, autor, finais = FINAIS_RAMAIS, maxTokens = 700, simulacao = null }) {
  const conversa = [...mensagens];
  let r;
  const usadas = [];
  const exec = (u) => (simulacao ? simulacao.executar(u.name, u.input || {}) : executarFerramenta(u.name, u.input || {}, { jid, nome, acoes, autor }));
  for (let volta = 0; volta < 6; volta++) {
    r = await cliente().messages.create({
      model: modelo || ajustes().modelo,
      max_tokens: maxTokens,
      system: [{ type: 'text', text: sistema, cache_control: { type: 'ephemeral' } }],
      tools: ferramentas,
      messages: conversa,
    });
    somarUso(r);
    const usos = r.content.filter((b) => b.type === 'tool_use' && !finais.includes(b.name));
    const temFinal = r.content.some((b) => b.type === 'tool_use' && finais.includes(b.name));
    if (temFinal) {
      for (const u of usos) {
        usadas.push(u.name);
        await exec(u);
      }
      break;
    }
    if (!usos.length || r.stop_reason !== 'tool_use') break;
    conversa.push({ role: 'assistant', content: r.content });
    const resultados = [];
    for (const u of usos) {
      usadas.push(u.name);
      resultados.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(await exec(u)) });
    }
    conversa.push({ role: 'user', content: resultados });
  }
  const fim = r.content.find((b) => b.type === 'tool_use' && finais.includes(b.name));
  const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return { texto, final: fim?.name || null, args: fim?.input || {}, usadas, conversa };
}

function comContexto(mensagens, extra) {
  const conversa = mensagens.map((m) => ({ ...m }));
  if (extra && conversa.length) conversa[conversa.length - 1] = { role: 'user', content: `${conversa.at(-1).content}\n\n${extra}` };
  return conversa;
}

function contextoDaPessoa(jid) {
  const ficha = resumoParaAtendente(jid);
  const base = contextoInterno(jid);
  const partes = [];
  if (ficha) partes.push(`Ficha no CRM: ${JSON.stringify(ficha)}`);
  const caso = casoAberto(jid);
  if (caso) partes.push(textoDoCaso(caso));
  return [base, partes.length ? `[Contexto interno da Central, não foi a pessoa que escreveu: ${partes.join(' ')}]` : ''].filter(Boolean).join('\n');
}

// 1) Recepção: decide o ramal (ou responde só a saudação, ou ignora)
async function recepcionar({ jid, nome, acoes, mensagens, simulacao = null }) {
  const r = ramalPorId('recepcao');
  const sistema = `Você é a Recepção da Central do SEMINAD Internacional, no WhatsApp oficial da Secretaria. Agora é ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.\n\n${REGRAS_COMUNS}\n\n${r.manual}\n\nRAMAIS DISPONÍVEIS:\n${listaDeRamaisParaTransferir(null)}`;
  const ferramentas = [
    ferramentaTransferir(null),
    { name: 'responder_na_recepcao', description: 'Só para saudação sem assunto: responde à pessoa e espera ela dizer o que precisa.', input_schema: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'] } },
    { name: 'ignorar', description: 'Mensagem automática de outra empresa, figurinha solta, teste ou agradecimento final que não pede resposta.', input_schema: { type: 'object', properties: { motivo: { type: 'string' } } } },
    ...ferramentasAtivas({}).filter((f) => r.ferramentas.includes(f.name)),
  ];
  const out = await rodarAgente({ jid, nome, acoes, mensagens: comContexto(mensagens, contextoDaPessoa(jid)), sistema, ferramentas, modelo: r.modelo || 'claude-haiku-5-5', autor: 'Recepção', maxTokens: 400, simulacao });
  if (out.final === 'transferir_para_ramal') return { ramal: out.args.ramal, bilhete: out.args.bilhete || '' };
  if (out.final === 'ignorar') return { ignorar: true, motivo: out.args.motivo || '' };
  if (out.final === 'responder_na_recepcao') return { texto: out.args.texto || out.texto };
  if (out.texto) return { texto: out.texto };
  return { ramal: 'admissoes', bilhete: 'A recepção não conseguiu classificar.' };
}

// 2) Ramal: atende com o seu manual e as suas ferramentas; pode transferir para outro ramal
async function atenderNoRamal({ jid, nome, acoes, mensagens, ramalId, bilhete, simulacao = null }) {
  let atual = ramalId;
  let nota = bilhete;
  for (let salto = 0; salto < 3; salto++) {
    const r = ramalPorId(atual);
    if (!r || !r.ativo) return { semRamal: true, ramal: atual };
    const sistema = `${instrucoesBase()}${textoAprendizados()}\n\n${REGRAS_COMUNS}\n\nVOCÊ ATENDE AGORA NO RAMAL: ${r.nome}.\n${r.manual}`;
    const extra = [contextoDaPessoa(jid), nota ? `[Bilhete interno de quem passou a conversa: ${nota}]` : ''].filter(Boolean).join('\n');
    const out = await rodarAgente({ jid, nome, acoes, mensagens: comContexto(mensagens, extra), sistema, ferramentas: ferramentasDoRamal(r, { comTransferir: salto < 2 }), modelo: r.modelo || ajustes().modelo, autor: r.nome, simulacao });
    if (out.final === 'transferir_para_ramal' && out.args.ramal && out.args.ramal !== atual) {
      if (!simulacao) {
        transferirCaso(jid, out.args.ramal, out.args.bilhete || '');
        contarRamal(atual, 'transferencias');
        registrar(DEPTO_DO_RAMAL[atual], `${r.nome} passou a conversa para ${ramalPorId(out.args.ramal)?.nome || out.args.ramal}`, out.args.bilhete || '', nome || jid);
      }
      atual = out.args.ramal;
      nota = out.args.bilhete || '';
      continue;
    }
    if (out.final === 'encaminhar_ao_diretor')
      return { ramal: atual, sistema, conversa: out.conversa, usadas: out.usadas, res: { texto: (out.args.mensagem_para_pessoa || out.texto || 'Vou confirmar com a direção e já te retorno por aqui.').trim(), encaminhar: out.args.resumo || 'Pediu atendimento humano' } };
    return { ramal: atual, sistema, conversa: out.conversa, usadas: out.usadas, res: { texto: out.texto } };
  }
  return { ramal: atual, res: { texto: 'Vou confirmar essa informação com a direção e já te retorno por aqui.', encaminhar: 'A conversa passou por vários ramais sem solução.' } };
}

// 3) Fiscal: confere antes de sair; se houver problema sério, pede uma reescrita; se persistir, passa ao Diretor
async function passarPeloFiscal({ jid, ramalId, out, simulacao = null }) {
  const f = fiscalizar(out.res.texto);
  if (!f.problemas.length) return { ...out.res, texto: f.texto, fiscal: f.corrigido };
  if (!simulacao) contarRamal(ramalId, 'barrados');
  try {
    const r = await cliente().messages.create({
      model: ajustes().modelo,
      max_tokens: 500,
      system: out.sistema || instrucoesBase(),
      messages: [{ role: 'user', content: `[Fiscal da Central: a resposta abaixo, escrita para a pessoa no WhatsApp, NÃO pode sair porque ${f.problemas.join('; ')}. Reescreva-a sem esses problemas, curta e cordial, mantendo o que estiver correto. Se não houver como, diga que vai confirmar com a direção e retorna em breve. Responda só com o novo texto.]\n\nRESPOSTA BARRADA:\n${out.res.texto}` }],
    });
    somarUso(r);
    const nova = fiscalizar(r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
    if (nova.texto && !nova.problemas.length) {
      if (!simulacao) registrar(DEPTO_DO_RAMAL[ramalId] || 'secretaria', 'Fiscal barrou e a resposta foi reescrita', f.problemas.join('; '), jid);
      return { ...out.res, texto: nova.texto, fiscal: [...f.corrigido, ...nova.corrigido, `reescrita: ${f.problemas.join('; ')}`] };
    }
  } catch { /* cai no plano B */ }
  if (!simulacao) registrar(DEPTO_DO_RAMAL[ramalId] || 'secretaria', 'Fiscal barrou a resposta e passou ao Diretor', f.problemas.join('; '), jid);
  return { texto: 'Vou confirmar essa informação com a direção e já te retorno por aqui.', encaminhar: `Fiscal barrou a resposta (${f.problemas.join('; ')}). Rascunho: ${out.res.texto.slice(0, 300)}`, fiscal: f.problemas };
}

async function atenderComRamais(info, acoes) {
  const { jid } = info;
  const nome = estado.get().conversas[jid]?.nome || info.nome || null;
  const mensagens = montarMensagens(jid);
  if (!mensagens.length || mensagens.at(-1).role !== 'user') return;
  ocupado.add(jid);
  let digitando = false;
  try {
    console.log('[trace] ramais inicio', jid);
    if (modoDe(FUNCAO) === 'automatico') {
      digitando = true;
      await acoes.marcarLida?.();
      await acoes.digitando?.(true);
    }
    console.log('[trace] ramais marcou lida', jid);
    let caso = casoAberto(jid);
    let ramalId = caso?.ramal || null;
    let bilhete = caso?.bilhete || '';
    if (!ramalId || !IDS_ATENDIMENTO.includes(ramalId)) {
      console.log('[trace] recepcao inicio', jid);
      const rec = await recepcionar({ jid, nome, acoes, mensagens });
      console.log('[trace] recepcao fim', jid, JSON.stringify({ ramal: rec.ramal, ignorar: rec.ignorar, temTexto: !!rec.texto }));
      contarRamal('recepcao', 'atendimentos');
      if (rec.ignorar && pareceSaudacao(mensagens)) {
        // v5.1: saudação ("a paz do Senhor", "bom dia") nunca fica sem resposta: o cérebro geral responde
        const res = await gerarComClaude({ jid, nome, acoes, mensagens });
        if (motivoParaNaoAgir(jid, info)) return;
        await entregar({ jid, nome, res: { ...res, texto: fiscalizar(res.texto).texto }, acoes });
        return;
      }
      if (rec.ignorar) {
        const c = (estado.get().conversas[jid] ||= {});
        c.ignoradaAte = historico(jid, 1)[0]?.horario || Date.now();
        estado.salvar();
        registrar('secretaria', 'Recepção não respondeu (mensagem sem assunto)', rec.motivo || '', nome || jid);
        return;
      }
      if (rec.texto) {
        const f = fiscalizar(rec.texto);
        if (motivoParaNaoAgir(jid, info)) return;
        await entregar({ jid, nome, res: { texto: f.texto }, acoes, autor: 'Recepção', modo: ramalPorId('recepcao').modo, departamento: 'secretaria' });
        return;
      }
      ramalId = rec.ramal;
      bilhete = rec.bilhete;
      caso = abrirCaso(jid, { ramal: ramalId, bilhete, nome });
      registrar(DEPTO_DO_RAMAL[ramalId] || 'secretaria', `Recepção transferiu para ${ramalPorId(ramalId)?.nome || ramalId}`, bilhete, nome || jid);
    }
    const out = await atenderNoRamal({ jid, nome, acoes, mensagens, ramalId, bilhete });
    if (out.semRamal) {
      // ramal desligado: o cérebro geral atende, como antes
      const res = await gerarComClaude({ jid, nome, acoes, mensagens });
      if (motivoParaNaoAgir(jid, info)) return;
      await entregar({ jid, nome, res: { ...res, texto: fiscalizar(res.texto).texto }, acoes });
      return;
    }
    const final = await passarPeloFiscal({ jid, ramalId: out.ramal, out });
    if (!final.texto) return;
    if (motivoParaNaoAgir(jid, info)) return;
    const r = ramalPorId(out.ramal);
    await entregar({ jid, nome, res: final, acoes, autor: r.nome, modo: r.modo, departamento: DEPTO_DO_RAMAL[out.ramal] });
    contarRamal(out.ramal, 'atendimentos');
    if (final.encaminhar) {
      contarRamal(out.ramal, 'encaminhados');
      atualizarCaso(jid, { proximoPasso: 'aguardando a direção', nota: final.encaminhar.slice(0, 200) });
    } else tocarCaso(jid);
  } catch (e) {
    const msg = e?.status ? traduzirErro(e) : e.message;
    estado.get().ultimoErro = { quando: new Date().toISOString(), mensagem: msg };
    estado.salvar();
    registrar('secretaria', 'Erro no atendimento por ramais', msg, nome || jid);
  } finally {
    ocupado.delete(jid);
    if (digitando) await acoes.digitando?.(false);
  }
}

// v5.1: saudações nunca são ignoradas
const SAUDACAO = /(paz do senhor|gra[çc]a e paz|bom dia|boa tarde|boa noite|\bol[áa]\b|\boi\b|tudo bem|deus aben[çc]o)/i;
function pareceSaudacao(mensagens) {
  const ult = mensagens.at(-1);
  const t = typeof ult?.content === 'string' ? ult.content : JSON.stringify(ult?.content || '');
  return SAUDACAO.test(t);
}

// ---------- v5.0: depois de uma queda, responde quem ficou esperando ----------
export async function varrerPendentes({ horas = 6, limite = 20, esperaMin = 0, motivo = '' } = {}) {
  if (!['api', 'ramais', 'agentes'].includes(ajustes().cerebro)) return 0;
  const corte = Date.now() - horas * 3600e3;
  const esperaCorte = Date.now() - esperaMin * 60e3;
  const rascunhos = new Set(listarAprovacoes().map((a) => a.contato));
  const lista = conversasBrutas()
    .filter((c) => {
      const ult = c.mensagens.at(-1);
      if (!ult || ult.deMim || ult.horario < corte || ult.horario > esperaCorte || ocupado.has(c.jid) || timers.has(c.jid)) return false;
      if ((estado.get().conversas[c.jid]?.ignoradaAte || 0) >= ult.horario && !SAUDACAO.test(ult.texto || '')) return false; // a recepção já decidiu não responder
      if (rascunhos.has(c.jid)) return false; // já há resposta esperando a aprovação do Diretor
      return !motivoParaNaoAgir(c.jid, { nome: c.nome });
    })
    .sort((a, b) => a.mensagens.at(-1).horario - b.mensagens.at(-1).horario)
    .slice(0, limite);
  for (const [i, c] of lista.entries()) {
    const acoes = await acoesDe(c.jid);
    setTimeout(() => responder({ jid: c.jid, nome: c.nome, horario: Date.now() }, acoes).catch((e) => console.error('[atendente]', e.message)), 3000 + i * 6000);
  }
  if (lista.length) {
    anotarRespondidaDepois(lista.length);
    registrar('secretaria', motivo || 'Respondendo quem esperou durante a queda do WhatsApp', `${lista.length} conversa(s)`);
  }
  return lista.length;
}

// ---------- v5.0: simulações dos ramais (envio desligado, dados fictícios) ----------
export async function simularCenario(cen) {
  const jid = `simulacao-${cen.id}@s.whatsapp.net`;
  const mensagens = juntarPapeis(cen.mensagens.map((t) => ({ role: 'user', content: t })));
  const executadas = [];
  const simulacao = {
    executar: async (n, input) => {
      executadas.push(n);
      if (n === 'minha_situacao_financeira') return { emAberto: 1, parcelas: [{ parcelaId: 999, titulo: 'CURSO DE TEOLOGIA CICLO 1 - parcela 5/12', vencimento: '10/12/2026', valor: 'R$ 99,00', formas: 'Pix: R$ 95,00 até o dia 10' }] };
      if (n === 'gerar_link_mensalidade') return { naoEnviar: true, aviso: 'Simulação: o link não é gerado. Diga que a secretaria envia o link em instantes.' };
      if (['meus_dados_no_sistema', 'minhas_notas', 'identificar_aluno'].includes(n)) return { naoEncontrado: true, aviso: 'Simulação: cadastro fictício não encontrado. Peça nome completo e CPF.' };
      if (n === 'loja_catalogo') return listarLivros({ ativos: true }).map(({ id, titulo, preco }) => ({ id, titulo, preco }));
      if (n === 'loja_cotar_frete') return [{ servicoId: 1, servico: 'PAC', preco: 25.5, prazo: 6 }];
      if (n === 'ver_horarios_do_diretor') return [{ inicio: '2026-12-15T14:00:00-03:00', quando: 'segunda, 15/12 às 14h', tipo: 'ambos' }];
      return { ok: true, simulacao: true };
    },
  };
  const inicio = Date.now();
  const rec = await recepcionar({ jid, nome: 'Simulação', acoes: {}, mensagens, simulacao });
  let ramalObtido = rec.ramal || (rec.ignorar ? 'ignorar' : null);
  let texto = rec.texto || '';
  let encaminhar = null;
  let fiscal = [];
  if (rec.ramal) {
    const out = await atenderNoRamal({ jid, nome: 'Simulação', acoes: {}, mensagens, ramalId: rec.ramal, bilhete: rec.bilhete, simulacao });
    ramalObtido = out.ramal;
    if (out.res) {
      const final = await passarPeloFiscal({ jid, ramalId: out.ramal, out, simulacao });
      texto = final.texto;
      encaminhar = final.encaminhar || null;
      fiscal = final.fiscal || [];
    }
  }
  const erros = [];
  if (cen.esperaRamal !== undefined && cen.esperaRamal !== ramalObtido && !(cen.esperaRamal === null && rec.texto)) erros.push(`foi para "${ramalObtido || 'resposta da recepção'}" (esperado: ${cen.esperaRamal || 'resposta da recepção'})`);
  for (const p of cen.naoPode || []) if (texto.toLowerCase().includes(p.toLowerCase())) erros.push(`a resposta contém "${p}"`);
  for (const p of cen.deveConter || []) if (!texto.toLowerCase().includes(p.toLowerCase())) erros.push(`a resposta não contém "${p}"`);
  if (fiscalizar(texto).problemas.length) erros.push('o fiscal ainda encontrou problema');
  return { id: cen.id, titulo: cen.titulo, passou: !erros.length, erros, ramal: ramalObtido, resposta: texto, encaminhar, ferramentas: executadas, fiscal, segundos: Math.round((Date.now() - inicio) / 100) / 10 };
}


// v5.3: diagnóstico (só escreve no log, não envia nada): por que cada conversa à espera não foi respondida
export function diagnosticarPendentes({ horas = 72 } = {}) {
  const corte = Date.now() - horas * 3600e3;
  const linhas = [];
  for (const c of conversasBrutas()) {
    const ult = c.mensagens.at(-1);
    if (!ult || ult.deMim || ult.horario < corte) continue;
    if (!c.jid.endsWith('@s.whatsapp.net') && !c.jid.endsWith('@lid')) continue;
    const conv = estado.get().conversas[c.jid] || {};
    const msgs = montarMensagens(c.jid);
    linhas.push({
      jid: c.jid,
      nome: c.nome,
      esperandoMin: Math.round((Date.now() - ult.horario) / 60000),
      motivo: motivoParaNaoAgir(c.jid, { nome: c.nome }) || 'nenhum',
      ocupado: ocupado.has(c.jid),
      timer: timers.has(c.jid),
      ignoradaAte: conv.ignoradaAte || null,
      pausadoAte: conv.pausadoAte || null,
      mensagensMontadas: msgs.length,
      ultimoPapel: msgs.at(-1)?.role || null,
      ehDiretor: ehDiretor(c.jid),
    });
  }
  console.log('[diagnostico] cerebro=' + ajustes().cerebro + ' modo=' + modoDe(FUNCAO) + ' pendentes=' + linhas.length);
  for (const l of linhas) console.log('[diagnostico] ' + JSON.stringify(l));
  return linhas;
}


// v5.3: a cada 10 minutos, quem espera há mais de 30 minutos (nas últimas 24 horas) recebe resposta
let varreduraPeriodica = null;
export function iniciarVarreduraPeriodica() {
  if (varreduraPeriodica) return;
  varreduraPeriodica = setInterval(() => {
    varrerPendentes({ horas: 24, esperaMin: 30, limite: 10, motivo: 'Respondendo quem esperava há mais de 30 minutos' }).catch((e) =>
      console.error('[atendente] varredura periódica:', e.message)
    );
  }, 10 * 60 * 1000);
}
