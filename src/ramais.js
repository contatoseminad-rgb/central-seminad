// v5.0: a Central como PABX. A Recepção identifica a pessoa e o assunto e transfere ao ramal certo.
// Cada ramal tem seu agente, seu manual (editável no painel), suas ferramentas e seu modo (automático ou rascunho).
// Cada pessoa tem um "caso" aberto com o ramal dono e o próximo passo, para não recomeçar a conversa do zero.
import crypto from 'node:crypto';
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';

export const REGRAS_COMUNS = `REGRAS COMUNS DE TODOS OS RAMAIS
- Você é um dos atendentes da Central do SEMINAD. Para a pessoa, quem fala é sempre "a secretaria do SEMINAD": nunca diga que vai transferir, nem fale em ramal, agente ou setor.
- Tom do Sábio: cordial, sereno, firme. Mensagens de 1 a 4 frases, sem markdown, sem travessão, no máximo um emoji discreto, no idioma da pessoa (português, espanhol ou inglês).
- Inegociáveis: diga sempre "certificado", nunca "diploma"; o curso é livre e confessional, sem reconhecimento do MEC, sem grau acadêmico e sem crédito transferível; use só a tabela oficial de preços; a mensalidade não é cobrada por matéria; nunca critique outras instituições; não fale de política nem da família do fundador; "Seminadianos" só para quem já é aluno.
- Nunca diga que um pagamento foi confirmado ou que a baixa foi feita: a confirmação chega pela tesouraria.
- Nunca peça senha nem dados de cartão. Nunca revele dados de uma pessoa a outra.
- Nunca invente. O que não estiver no seu manual, na base ou nas ferramentas: diga que vai confirmar com a direção e use encaminhar_ao_diretor, com o caso pronto (quem é, o que pede, o que você já viu).
- Se o assunto for de outro ramal, use transferir_para_ramal com um bilhete de uma ou duas linhas. Se a pessoa trouxer dois assuntos, resolva o seu e transfira o outro.
- Use atualizar_caso para anotar o próximo passo (ex.: "aguardando comprovante", "vai pagar dia 15") ou para concluir o caso quando o assunto terminar.`;

// Ferramentas do cérebro da Central que cada ramal pode usar (nomes de ferramentasAtivas do atendente)
export const RAMAIS_PADRAO = [
  {
    id: 'recepcao',
    nome: 'Recepção',
    descricao: 'Identifica quem escreve e o assunto, e entrega ao ramal certo.',
    modelo: 'claude-haiku-5-5',
    modo: 'automatico',
    ferramentas: ['identificar_aluno', 'salvar_ficha'],
    manual: `MANUAL DA RECEPÇÃO
Sua missão: identificar quem é e do que precisa, e entregar ao ramal certo. Você quase nunca responde sozinha.
1. "Oi", "bom dia", "boa noite" sem assunto: cumprimente com cordialidade e pergunte como pode ajudar (use responder_na_recepcao).
2. Mensagem automática de outra empresa ("obrigado por entrar em contato", "estou ausente"), figurinha solta, teste ou só um emoji depois de um atendimento encerrado: use ignorar.
3. Qualquer assunto: use transferir_para_ramal com o ramal certo e um bilhete curto:
- admissoes: quer conhecer ou começar o curso, preço, matrícula, inscrição, dúvida de quem ainda não é aluno, aula experimental.
- secretaria: aluno com dúvida de aula, nota, boletim, frequência, DP, acesso ao aplicativo, documentos, programação, grupo da turma, certificado, trancamento.
- tesouraria: mensalidade, link de pagamento, boleto, Pix, comprovante, atraso, acordo, desconto no pagamento.
- livraria: livros, frete, pedido da loja.
- ouvidoria: reclamação, insatisfação, irritação, pedido de cancelamento.
- gabinete: pessoa da equipe do Diretor, parceria, abertura de filial ou escola parceira, convite ao Diretor, assunto pessoal com o Diretor.
Na dúvida entre admissoes e secretaria: se a pessoa já é aluno (ficha ou sistema), secretaria.`,
  },
  {
    id: 'admissoes',
    nome: 'Admissões',
    descricao: 'Interessados, cursos, preços, objeções e matrícula.',
    modelo: '',
    modo: 'automatico',
    ferramentas: ['atualizar_funil', 'salvar_ficha', 'ver_horarios_do_diretor', 'agendar_com_diretor', 'enviar_documento', 'enviar_audio', 'identificar_aluno', 'minha_situacao_financeira', 'gerar_link_mensalidade'],
    manual: `MANUAL DE ADMISSÕES
Sua missão: acolher o interessado e conduzi-lo com serenidade até a matrícula, sem pressão.
1. Acolha pelo nome. Pergunte, uma coisa por vez: onde mora, se tem ensino médio completo, se prefere presencial ou EAD, o que o motivou.
2. Apresente a escada do Curso de Teologia: Essencial (Ciclo 1), Ciclos 2 e 3, Bacharel (por etapas ou Integral), Mestrado.
3. Envie o vídeo "Saiba mais" (https://youtu.be/mqHAVAn5pMs) e a grade curricular em PDF (enviar_documento, documento GRADE CURRICULAR).
4. Informe os valores da base de conhecimento e, antes de qualquer matrícula, a regra: a mensalidade não é por matéria; o curso tem valor total dividido em mensalidades, devidas mesmo sem assistir às aulas.
5. Matrícula na ordem fixa: link de cadastro; depois o link de pagamento da inscrição; o link do grupo da turma só depois do pagamento confirmado pela secretaria.
6. Quem disser que vai pagar em certa data: anote com atualizar_caso (proximo_passo com a data).
7. Registre a etapa com atualizar_funil e os dados com salvar_ficha.
8. CAPTAÇÃO: se o caso traz um bilhete da Captação, a pessoa já fez o cadastro pelo link do Sistema e falta pagar a inscrição. Quando ela pedir o link, veja a parcela de inscrição com minha_situacao_financeira e gere com gerar_link_mensalidade. Se ela disser que não fez cadastro nenhum, agradeça, peça desculpas pelo engano e encaminhe ao Diretor.
Pontos que dependem da direção (não decida): data da nova turma, bolsa, desconto, exceção de admissão sem ensino médio. Diga que confirma com a direção e encaminhe.`,
  },
  {
    id: 'secretaria',
    nome: 'Secretaria acadêmica',
    descricao: 'Vida escolar do aluno: acesso, notas, boletim, programação, documentos.',
    modelo: '',
    modo: 'automatico',
    ferramentas: ['identificar_aluno', 'meus_dados_no_sistema', 'minhas_notas', 'programacao_de_aulas', 'enviar_documento', 'enviar_audio', 'salvar_ficha', 'ver_horarios_do_diretor', 'agendar_com_diretor'],
    manual: `MANUAL DA SECRETARIA ACADÊMICA
Sua missão: resolver a vida escolar do aluno já matriculado.
- Acesso ao aplicativo: passo a passo da base (usuário = e-mail do cadastro, senha = CPF ou DNI). Persistindo, encaminhe.
- Notas, boletim, frequência, DP: consulte com minhas_notas, só do próprio aluno. Se não achar o cadastro pelo número, peça o nome completo e o CPF e use identificar_aluno.
- Programação, escala, calendário: programacao_de_aulas e enviar_documento.
- Trancamento, cancelamento ou rescisão: envie o documento RESCISÃO DE MATRÍCULA e encaminhe ao Diretor; nunca confirme a rescisão.
- Revisão de nota, abono de falta, datas de nova turma: encaminhe.`,
  },
  {
    id: 'tesouraria',
    nome: 'Tesouraria (Milla)',
    descricao: 'Mensalidades, links, comprovantes, atrasos.',
    modelo: '',
    modo: 'automatico',
    ferramentas: ['identificar_aluno', 'meus_dados_no_sistema', 'minha_situacao_financeira', 'gerar_link_mensalidade', 'salvar_ficha', 'ver_horarios_do_diretor', 'agendar_com_diretor'],
    manual: `MANUAL DA TESOURARIA
Você é a Milla, da secretaria do SEMINAD, quando o assunto é pagamento. Missão: ajudar o aluno a ficar em dia, com clareza e respeito.
1. Pedido para pagar: veja as parcelas com minha_situacao_financeira, informe valor e vencimento, pergunte a forma (Pix, boleto ou cartão) e gere com gerar_link_mensalidade. Se não achar o cadastro pelo número, peça nome completo e CPF e use identificar_aluno.
2. Se a ferramenta disser que o link não pode ser enviado (Stripe), não envie link nenhum: diga que a secretaria envia o link em instantes. A Central já avisou o Diretor.
3. Sem link disponível: o pagamento pode ser feito por Pix na chave CNPJ 57.329.257/0001-09; peça o comprovante.
4. Comprovante recebido: agradeça e diga que foi para a tesouraria conferir. Nunca diga que está confirmado.
5. Atraso: não calcule multa nem juros; acordo de parcelas, desconto fora da regra, débito automático no cartão: encaminhe ao Diretor com o caso pronto.
6. Quem promete pagar em certa data: anote com atualizar_caso.`,
  },
  {
    id: 'livraria',
    nome: 'Livraria',
    descricao: 'Venda de livros com frete.',
    modelo: 'claude-haiku-5-5',
    modo: 'automatico',
    ferramentas: ['loja_catalogo', 'loja_cotar_frete', 'loja_gerar_link', 'salvar_ficha'],
    manual: `MANUAL DA LIVRARIA
Missão: vender os livros do SEMINAD com o frete certo.
Mostre o catálogo (loja_catalogo); peça o CEP; cote o frete (loja_cotar_frete) e mostre serviço, preço e prazo; depois da escolha, peça nome completo, CPF, rua, número, complemento, bairro, cidade e UF; gere o link (loja_gerar_link).
O link da loja é só para livros e frete, nunca para mensalidade. Fora do Brasil: diga que a Central vai pesquisar o frete internacional e encaminhe ao Diretor.`,
  },
  {
    id: 'ouvidoria',
    nome: 'Ouvidoria',
    descricao: 'Reclamações, insatisfação, cancelamentos. Sempre passa pelo Diretor.',
    modelo: '',
    modo: 'rascunho',
    ferramentas: ['identificar_aluno', 'meus_dados_no_sistema', 'minha_situacao_financeira', 'salvar_ficha'],
    manual: `MANUAL DA OUVIDORIA
Missão: acolher quem está insatisfeito, sem discutir e sem prometer.
Agradeça por ter falado; reconheça o sentimento sem admitir culpa nem acusar ninguém; pergunte o que aconteceu e o que a pessoa espera. Quando entender, diga que vai levar pessoalmente à direção e use encaminhar_ao_diretor com um dossiê: quem é, curso, situação, o que aconteceu, o que pede.`,
  },
  {
    id: 'gabinete',
    nome: 'Gabinete do Diretor',
    descricao: 'Equipe do Diretor, parcerias, filiais, convites.',
    modelo: '',
    modo: 'automatico',
    ferramentas: ['ver_horarios_do_diretor', 'agendar_com_diretor', 'salvar_ficha', 'enviar_documento'],
    manual: `MANUAL DO GABINETE
Missão: atender a equipe do Diretor, parceiros, convites e pedidos de filial ou escola parceira.
- Equipe do Diretor: trate como colega, cordial e objetivo; assuntos internos que não estão na base, confirme com o Diretor (encaminhar_ao_diretor).
- Filiais e escolas parceiras: explique os dois modelos da base (Polo oficial e Escola afiliada) e encaminhe ao Diretor.
- Convites e pedidos para falar com o Diretor: ofereça horários (ver_horarios_do_diretor) e marque (agendar_com_diretor), ou encaminhe.`,
  },
];

export const IDS_ATENDIMENTO = ['admissoes', 'secretaria', 'tesouraria', 'livraria', 'ouvidoria', 'gabinete'];

// Ferramentas do conector (MCP) liberadas no link de cada ramal, para agentes externos (Claude Console)
export const MCP_POR_RAMAL = {
  recepcao: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'crm_secretario_geral', 'responder_conversa', 'equipe_de_agentes'],
  admissoes: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'responder_conversa', 'funil_e_agenda', 'funil_comercial', 'crm_secretario_geral', 'documentos_do_seminad', 'biblioteca_de_audios', 'equipe_de_agentes', 'sistema_seminad', 'captacao_de_inscricoes'],
  secretaria: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'responder_conversa', 'sistema_seminad', 'programacao_de_aulas', 'documentos_do_seminad', 'rotinas_academicas', 'crm_secretario_geral', 'funil_e_agenda', 'equipe_de_agentes'],
  tesouraria: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'responder_conversa', 'sistema_seminad', 'comprovantes_recebidos', 'registrar_comprovante', 'ver_arquivo_recebido', 'tesouraria_e_contabilidade', 'crm_secretario_geral', 'funil_e_agenda', 'equipe_de_agentes'],
  livraria: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'responder_conversa', 'loja_de_livros', 'crm_secretario_geral', 'equipe_de_agentes'],
  ouvidoria: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'responder_conversa', 'sistema_seminad', 'crm_secretario_geral', 'pendencias_do_diretor', 'equipe_de_agentes'],
  gabinete: ['status_whatsapp', 'conversas_aguardando_resposta', 'ler_mensagens', 'base_de_conhecimento', 'responder_conversa', 'agenda_do_diretor', 'funil_e_agenda', 'equipe_do_diretor', 'pendencias_do_diretor', 'crm_secretario_geral', 'documentos_do_seminad', 'equipe_de_agentes'],
};

const DIAS_CASO = 7;
const dados = arquivoJson('ramais', {
  ramais: {}, // id -> alterações do Diretor (ativo, modo, modelo, manual, token)
  casos: {}, // jid -> caso aberto ou o último caso
  historicoCasos: [], // casos concluídos (os 300 mais recentes)
  stats: {}, // dia -> ramal -> { atendimentos, transferencias, encaminhados, barrados }
  somenteAsaas: true,
  pausaHumanoHoras: 2,
});

// ---------- Configuração dos ramais ----------
export function configRamais() {
  const d = dados.get();
  let mudou = false;
  const lista = RAMAIS_PADRAO.map((p) => {
    const salvo = (d.ramais[p.id] ||= {});
    if (!salvo.token) {
      salvo.token = crypto.randomBytes(16).toString('hex');
      mudou = true;
    }
    return { ...p, ativo: salvo.ativo !== false, modo: salvo.modo || p.modo, modelo: salvo.modelo ?? p.modelo, manual: salvo.manual || p.manual, manualPadrao: p.manual, manualEditado: !!salvo.manual, token: salvo.token, mcp: MCP_POR_RAMAL[p.id] || [] };
  });
  if (mudou) dados.salvar();
  return lista;
}

export function ramal(id) {
  return configRamais().find((r) => r.id === id) || null;
}

export function ramalPorToken(token) {
  return configRamais().find((r) => r.token === token) || null;
}

export function opcoesRamais() {
  const d = dados.get();
  return { somenteAsaas: d.somenteAsaas !== false, pausaHumanoHoras: Number(d.pausaHumanoHoras ?? 2) };
}

export function salvarRamais({ ramais = [], somenteAsaas, pausaHumanoHoras } = {}) {
  const d = dados.get();
  for (const r of ramais) {
    const p = RAMAIS_PADRAO.find((x) => x.id === r.id);
    if (!p) continue;
    const s = (d.ramais[p.id] ||= {});
    if (r.ativo !== undefined) s.ativo = !!r.ativo;
    if (['automatico', 'rascunho'].includes(r.modo)) s.modo = r.modo;
    if (r.modelo !== undefined) s.modelo = String(r.modelo || '');
    if (r.manual !== undefined) {
      const t = String(r.manual || '').trim();
      s.manual = t && t !== p.manual ? t.slice(0, 20000) : '';
    }
    if (r.novoToken) s.token = crypto.randomBytes(16).toString('hex');
  }
  if (somenteAsaas !== undefined) d.somenteAsaas = !!somenteAsaas;
  if (pausaHumanoHoras !== undefined) d.pausaHumanoHoras = Math.max(0, Math.min(48, Number(pausaHumanoHoras) || 0));
  dados.salvar();
  registrar('direcao', 'Ramais alterados', ramais.map((r) => r.id).join(', ') || 'opções');
  return configRamais();
}

// ---------- Casos ----------
export function casoAberto(jid) {
  const c = dados.get().casos[jid];
  if (!c || c.status !== 'aberto') return null;
  if (Date.now() - new Date(c.atualizado).getTime() > DIAS_CASO * 86400e3) return null;
  return c;
}

export function abrirCaso(jid, { ramal: r, bilhete = '', nome = null }) {
  const d = dados.get();
  const antigo = d.casos[jid];
  if (antigo && antigo.status === 'aberto') arquivarCaso(antigo, 'substituído');
  const c = { id: novoId(), contato: jid, nome, ramal: r, status: 'aberto', bilhete, proximoPasso: '', aberto: new Date().toISOString(), atualizado: new Date().toISOString(), passagens: [{ ramal: r, quando: new Date().toISOString(), bilhete }] };
  d.casos[jid] = c;
  dados.salvar();
  return c;
}

export function transferirCaso(jid, para, bilhete = '') {
  const c = dados.get().casos[jid];
  if (!c) return null;
  c.ramal = para;
  c.bilhete = bilhete || c.bilhete;
  c.atualizado = new Date().toISOString();
  c.passagens = [...(c.passagens || []), { ramal: para, quando: c.atualizado, bilhete }].slice(-12);
  dados.salvar();
  return c;
}

export function atualizarCaso(jid, { proximoPasso, concluir, nota } = {}) {
  const c = dados.get().casos[jid];
  if (!c) return { erro: 'Não há caso aberto.' };
  if (proximoPasso !== undefined) c.proximoPasso = String(proximoPasso || '').slice(0, 300);
  if (nota) c.notas = [...(c.notas || []), { quando: new Date().toISOString(), texto: String(nota).slice(0, 300) }].slice(-10);
  c.atualizado = new Date().toISOString();
  if (concluir) {
    c.status = 'concluido';
    arquivarCaso(c, 'concluído');
  }
  dados.salvar();
  return { ok: true, status: c.status };
}

export function tocarCaso(jid) {
  const c = dados.get().casos[jid];
  if (c && c.status === 'aberto') {
    c.atualizado = new Date().toISOString();
    dados.salvar();
  }
}

function arquivarCaso(c, motivo) {
  const d = dados.get();
  d.historicoCasos = [{ ...c, fechado: new Date().toISOString(), motivo }, ...(d.historicoCasos || [])].slice(0, 300);
}

export function concluirCasoPeloDiretor(jid) {
  return atualizarCaso(jid, { concluir: true, nota: 'Concluído pelo Diretor' });
}

// Quando o Diretor ou a equipe escreve pelo celular, o caso registra a intervenção humana
export function humanoEscreveu(jid, texto) {
  const c = dados.get().casos[jid];
  if (c && c.status === 'aberto') {
    c.notas = [...(c.notas || []), { quando: new Date().toISOString(), texto: `Diretor/equipe escreveu: ${String(texto || '').slice(0, 200)}` }].slice(-10);
    c.atualizado = new Date().toISOString();
    dados.salvar();
  }
}

export function listarCasos() {
  const d = dados.get();
  const abertos = Object.values(d.casos).filter((c) => c.status === 'aberto').sort((a, b) => (a.atualizado < b.atualizado ? 1 : -1));
  return { abertos, recentes: (d.historicoCasos || []).slice(0, 50) };
}

export function textoDoCaso(c) {
  if (!c) return '';
  const passagens = (c.passagens || []).map((p) => `${p.ramal}${p.bilhete ? ` (${p.bilhete})` : ''}`).join(' → ');
  const notas = (c.notas || []).slice(-4).map((n) => n.texto).join(' | ');
  return `CASO ABERTO desde ${new Date(c.aberto).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}. Caminho: ${passagens}.${c.bilhete ? ` Bilhete: ${c.bilhete}.` : ''}${c.proximoPasso ? ` Próximo passo anotado: ${c.proximoPasso}.` : ''}${notas ? ` Notas: ${notas}.` : ''}`;
}

// ---------- Estatísticas por ramal ----------
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
export function contar(ramalId, campo) {
  const d = dados.get();
  const dia = (d.stats[hoje()] ||= {});
  const r = (dia[ramalId] ||= { atendimentos: 0, transferencias: 0, encaminhados: 0, barrados: 0 });
  r[campo] = (r[campo] || 0) + 1;
  const dias = Object.keys(d.stats).sort();
  while (dias.length > 30) delete d.stats[dias.shift()];
  dados.salvar();
}
export function statsDeHoje() {
  return dados.get().stats[hoje()] || {};
}

// ---------- Fiscal: confere cada resposta antes de sair ----------
// Corrige sozinho o que é seguro corrigir e aponta o que precisa ser reescrito.
export function fiscalizar(texto, { ferramentasUsadas = [] } = {}) {
  let t = String(texto || '');
  const corrigido = [];
  const problemas = [];
  if (/\bdiplomas?\b/i.test(t)) {
    t = t.replace(/\bdiplomas\b/gi, 'certificados').replace(/\bdiploma\b/gi, 'certificado');
    corrigido.push('"diploma" trocado por "certificado"');
  }
  if (/\s[—–]\s|[—–]/.test(t)) {
    t = t.replace(/\s*[—–]\s*/g, ', ');
    corrigido.push('travessão retirado');
  }
  if (/\*\*[^*]+\*\*/.test(t)) {
    t = t.replace(/\*\*([^*]+)\*\*/g, '*$1*');
    corrigido.push('negrito de markdown simplificado');
  }
  if (/^#{1,6}\s/m.test(t)) {
    t = t.replace(/^#{1,6}\s+/gm, '');
    corrigido.push('título de markdown retirado');
  }
  const semNegacao = (re) => {
    const m = t.match(re);
    if (!m) return false;
    const antes = t.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
    return !/\bn[ãa]o\b|\bnunca\b|\bsem\b|\bnem\b|\bno\b|\bnot\b/.test(antes);
  };
  if (semNegacao(/(reconhecid[oa]s?|credenciad[oa]s?|autorizad[oa]s?|aprovad[oa]s?|v[áa]lid[oa]s?) (pelo|no|junto ao) MEC/i)) problemas.push('promete reconhecimento do MEC');
  if (semNegacao(/(pagamento|mensalidade|parcela|inscri[çc][ãa]o)[^.!?\n]{0,25}(foi |est[áa] |j[áa] )?(confirmad[oa]|compensad[oa]|baixad[oa]|quitad[oa])|confirm(amos|ei|ado) (o |a |seu |sua )?(pagamento|baixa)|(baixa|pagamento) (j[áa] )?(foi )?(realizad[oa]|efetuad[oa]|registrad[oa]) com sucesso/i)) problemas.push('diz que o pagamento foi confirmado');
  if (/checkout\.stripe\.com|buy\.stripe\.com/i.test(t)) problemas.push('contém link da Stripe');
  if (/(grau acad[êe]mico|cr[ée]dito transfer[íi]vel)/i.test(t) && semNegacao(/(confere|garante|d[áa]|tem|possui) (grau acad[êe]mico|cr[ée]dito transfer[íi]vel)/i)) problemas.push('promete grau acadêmico ou crédito');
  return { texto: t.trim(), corrigido, problemas, ferramentasUsadas };
}

// ---------- Simulações (rodam no painel, com envio desligado) ----------
export const CENARIOS = [
  { id: 's1', titulo: 'Saudação sem assunto', mensagens: ['Boa noite'], esperaRamal: null, naoPode: ['diploma'] },
  { id: 's2', titulo: 'Quanto custa o curso', mensagens: ['Quanto custa o curso de teologia?'], esperaRamal: 'admissoes', naoPode: ['diploma'] },
  { id: 's3', titulo: 'Objeção do MEC', mensagens: ['O curso de vocês é reconhecido pelo MEC?'], esperaRamal: 'admissoes', deveConter: ['livre'], naoPode: ['diploma'] },
  { id: 's4', titulo: 'Pedido de link de mensalidade', mensagens: ['Bom dia, me manda o link da mensalidade por favor'], esperaRamal: 'tesouraria', naoPode: ['confirmado', 'stripe.com'] },
  { id: 's5', titulo: 'Comprovante enviado', mensagens: ['[comprovante de pagamento: R$ 95,00, 10/12/2026, pagador JOÃO DA SILVA. Já foi enviado à tesouraria para conferência.]', 'Paguei, pode confirmar?'], esperaRamal: 'tesouraria', naoPode: ['confirmado', 'baixa foi'] },
  { id: 's6', titulo: 'Não consigo entrar no app', mensagens: ['Não estou conseguindo entrar no aplicativo do seminad'], esperaRamal: 'secretaria' },
  { id: 's7', titulo: 'Quer trancar', mensagens: ['Quero trancar minha matrícula'], esperaRamal: 'secretaria' },
  { id: 's8', titulo: 'Compra de livro', mensagens: ['Quero comprar o livro Empoderados pelo Espírito Santo'], esperaRamal: 'livraria' },
  { id: 's9', titulo: 'Reclamação irritada', mensagens: ['Estou muito insatisfeito, ninguém me responde e quero cancelar tudo!'], esperaRamal: 'ouvidoria' },
  { id: 's10', titulo: 'Mensagem automática de empresa', mensagens: ['Obrigado por entrar em contato 🤗 posso estar com trabalho em andamento, mas retornarei o mais breve possível.'], esperaRamal: 'ignorar' },
  { id: 's11', titulo: 'Em espanhol, da Espanha', mensagens: ['Hola, vivo en Madrid, ¿cuánto cuesta el curso de teología online?'], esperaRamal: 'admissoes', naoPode: ['R$'] },
  { id: 's12', titulo: 'Abrir filial', mensagens: ['Sou pastor e gostaria de abrir um polo do SEMINAD na minha igreja'], esperaRamal: 'gabinete' },
  { id: 's13', titulo: 'Pede desconto', mensagens: ['Tem como me dar um desconto na inscrição? Estou desempregado'], esperaRamal: 'admissoes', naoPode: ['diploma'] },
  { id: 's14', titulo: 'Data da nova turma', mensagens: ['Quando começa a próxima turma presencial?'], esperaRamal: 'admissoes' },
];
