// As funções da Central, cada uma com três posições: desligado, rascunho (o Diretor aprova) ou automatico.
// "etapa" diz quando a função fica pronta; as que ainda não estão prontas aparecem no painel, mas travadas.
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';

export const DEPARTAMENTOS = [
  { id: 'secretaria', nome: 'Secretaria', descricao: 'Matrícula, dúvidas e documentos', icone: 'secretaria', cor: 'azul' },
  { id: 'comercial', nome: 'Comercial', descricao: 'Interessados e funil de matrícula', icone: 'comercial', cor: 'verde' },
  { id: 'academico', nome: 'Acadêmico', descricao: 'Notas, boletim, frequência e DP', icone: 'academico', cor: 'roxo' },
  { id: 'tesouraria', nome: 'Tesouraria', descricao: 'Cobranças, comprovantes, baixas e contabilidade', icone: 'tesouraria', cor: 'amarelo' },
  { id: 'loja', nome: 'Loja de livros', descricao: 'Vendas, frete e envio', icone: 'loja', cor: 'laranja' },
  { id: 'direcao', nome: 'Direção', descricao: 'Sua agenda, resumos e decisões', icone: 'direcao', cor: 'azul' },
];

export const FUNCOES = [
  { id: 'secretaria.responder', departamento: 'secretaria', nome: 'Responder mensagens do WhatsApp', descricao: 'Tira dúvidas sobre cursos, preços, matrícula, aplicativo e regras, com a base de conhecimento do SEMINAD.', etapa: 1 },
  { id: 'geral.audios', departamento: 'secretaria', nome: 'Ouvir áudios', descricao: 'Transcreve os áudios recebidos para responder. Tenta primeiro o Groq e o Gemini (gratuitos) e só depois a OpenAI. Rascunho e Automática funcionam igual aqui.', etapa: 2 },
  { id: 'comercial.funil', departamento: 'comercial', nome: 'Funil e retornos', descricao: 'Acompanha cada interessado e retoma a conversa em 2 e em 7 dias, só em dias e horários permitidos.', etapa: 2 },
  { id: 'academico.presencial', departamento: 'academico', nome: 'Lembrete de aula presencial', descricao: 'Segunda, quinta e sábado: confere os grupos do WhatsApp daquele dia (pelo nome, ex.: SEGUNDA T1) e lembra cada aluno, no privado e pelo nome, que hoje tem aula. Quem está em dois grupos do dia recebe uma mensagem só.', etapa: 4 },
  { id: 'academico.ausentes', departamento: 'academico', nome: 'Aluno EAD ausente', descricao: 'Toda segunda, chama com carinho, pelo nome, o aluno EAD que está há mais de 10 dias sem acessar a plataforma. Precisa do endpoint de lista de alunos do sistema (pedido ao TI).', etapa: 4 },
  { id: 'academico.dp', departamento: 'academico', nome: 'Aviso de DP', descricao: 'Uma vez por semana, olha o boletim dos alunos dos grupos presenciais; quem tem disciplina reprovada recebe o aviso da DP com a data em que ela volta, lida na programação (Documentos).', etapa: 4 },
  { id: 'secretaria.comunicados', departamento: 'secretaria', nome: 'Comunicados em massa', descricao: 'Avisos para grupos, turmas presenciais, inadimplentes ou números avulsos, com texto, nome do aluno e PDF ou imagem. Sempre com prévia: só sai depois do seu "pode mandar", devagar e no horário de envio.', etapa: 4 },
  { id: 'academico.consultas', departamento: 'academico', nome: 'Consultar notas e boletim', descricao: 'O atendente consulta no Sistema SEMINAD o cadastro, os cursos e o boletim do próprio aluno (identificado pelo número do WhatsApp) e responde.', etapa: 3 },
  { id: 'comercial.captacao', departamento: 'comercial', nome: 'Captação de inscrições', descricao: 'Percebe quem se inscreveu pelo link do Sistema SEMINAD (mesmo sem passar pelo WhatsApp): lembra com gentileza quem não pagou a inscrição (1 e 4 dias depois), dá as boas-vindas a quem pagou e avisa o senhor para liberar o acesso. Só nos dias e horários de envio. Começa em Rascunho.', etapa: 4, padrao: 'rascunho' },
  { id: 'tesouraria.comprovantes', departamento: 'tesouraria', nome: 'Ler comprovantes de PIX', descricao: 'Lê valor, data e pagador do comprovante e coloca na lista de Comprovantes para você dar baixa.', etapa: 2 },
  { id: 'tesouraria.confirmacao', departamento: 'tesouraria', nome: 'Avisar pagamento registrado', descricao: 'De hora em hora confere o Sistema SEMINAD: quando a parcela de um aluno sai da lista de abertas e o Sistema registra o pagamento, agradece ao aluno pelo WhatsApp. Parcela cancelada ou abonada não gera mensagem. Só no horário de envio.', etapa: 3, padrao: 'automatico' },
  { id: 'tesouraria.cobranca', departamento: 'tesouraria', nome: 'Régua de cobrança', descricao: 'Lembretes 3 dias antes, no dia, 3 e 10 dias depois, com o link de Pix do Sistema SEMINAD (ou da área do aluno). No limite de atraso, oferece conversa com você. Só nos dias e horários de Ajustes.', etapa: 3 },
  { id: 'tesouraria.links', departamento: 'tesouraria', nome: 'Links de pagamento', descricao: 'O atendente mostra as parcelas em aberto do aluno e gera o link de pagamento pelo Sistema SEMINAD (Pix, boleto ou cartão, via Stripe ou Asaas). A régua de cobrança também usa esse link. InfinitePay: só livros.', etapa: 3 },
  { id: 'loja.vendas', departamento: 'loja', nome: 'Venda de livros', descricao: 'Mostra o catálogo, calcula o frete no Melhor Envio, manda o link da InfinitePay (livros + frete), gera a etiqueta, avisa quem posta e envia o rastreio ao comprador.', etapa: 3 },
  { id: 'direcao.agenda', departamento: 'direcao', nome: 'Agendar com o Diretor', descricao: 'Marca atendimentos e reuniões nos horários que você liberar em Agenda, com lembretes. Em Rascunho, você confirma cada um.', etapa: 2 },
  { id: 'direcao.equipe', departamento: 'direcao', nome: 'Acionar a equipe', descricao: 'O Claude chama pelo WhatsApp quem trabalha com você (cadastrados em Equipe) para pedir serviços e acompanha as respostas. Em Rascunho, você aprova cada pedido.', etapa: 3 },
  { id: 'direcao.resumo', departamento: 'direcao', nome: 'Resumo diário às 7h', descricao: 'Envia ao seu WhatsApp pessoal (definido em Ajustes) o resumo das últimas 24 horas. Em Rascunho, o resumo fica em Aprovações.', etapa: 2 },
];

export const ETAPA_ATUAL = 4;

const estado = arquivoJson('funcoes', {
  pausado: false,
  modos: {}, // id -> desligado | rascunho | automatico
  ajustes: {
    modelo: 'claude-sonnet-5-5',
    horasSilencio: 12,
    limiteDiario: 300,
    ignorados: '',
    whatsappDiretor: '',
    diasSemEnvio: [0], // domingo
    horaInicio: 8,
    horaFim: 20,
    cerebro: 'pro', // pro = tarefas agendadas do Claude pelo Plano Pro (sem créditos); api = resposta na hora (com créditos); agentes = fila de até 3 agentes (v4.9); ramais = recepção + agentes por departamento (v5.0)
  },
});

export function modoDe(id) {
  const s = estado.get();
  if (s.pausado) return 'desligado';
  const f = FUNCOES.find((x) => x.id === id);
  if (!f || f.etapa > ETAPA_ATUAL) return 'desligado';
  return s.modos[id] || f.padrao || 'desligado';
}

export function painelFuncoes() {
  const s = estado.get();
  return {
    pausado: s.pausado,
    departamentos: DEPARTAMENTOS,
    funcoes: FUNCOES.map((f) => ({ ...f, pronta: f.etapa <= ETAPA_ATUAL, modo: f.etapa <= ETAPA_ATUAL ? s.modos[f.id] || f.padrao || 'desligado' : 'desligado' })),
    ajustes: s.ajustes,
  };
}

export function definirModo(id, modo) {
  const f = FUNCOES.find((x) => x.id === id);
  if (!f) throw new Error('Função não encontrada.');
  if (f.etapa > ETAPA_ATUAL) throw new Error('Esta função ainda está em construção.');
  if (!['desligado', 'rascunho', 'automatico'].includes(modo)) throw new Error('Modo inválido.');
  estado.get().modos[id] = modo;
  estado.salvar();
  registrar(f.departamento, 'Função alterada', `${f.nome}: ${modo}`);
  return painelFuncoes();
}

export function pausarTudo(pausar) {
  estado.get().pausado = !!pausar;
  estado.salvar();
  registrar('direcao', pausar ? 'Tudo pausado' : 'Central retomada');
  return painelFuncoes();
}

export function ajustes() {
  return { cerebro: 'pro', ...estado.get().ajustes };
}

export function salvarAjustes(p = {}) {
  const a = estado.get().ajustes;
  if (['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'].includes(p.modelo)) a.modelo = p.modelo;
  if (p.horasSilencio !== undefined && Number(p.horasSilencio) >= 0) a.horasSilencio = Math.min(Number(p.horasSilencio), 168);
  if (Number(p.limiteDiario) > 0) a.limiteDiario = Math.min(Number(p.limiteDiario), 5000);
  if (typeof p.ignorados === 'string') a.ignorados = p.ignorados.slice(0, 5000);
  if (['pro', 'api', 'agentes', 'ramais'].includes(p.cerebro)) a.cerebro = p.cerebro;
  if (Array.isArray(p.diasSemEnvio)) a.diasSemEnvio = p.diasSemEnvio.map(Number).filter((d) => d >= 0 && d <= 6);
  if (Number(p.horaInicio) >= 0 && Number(p.horaInicio) <= 23) a.horaInicio = Number(p.horaInicio);
  if (Number(p.horaFim) >= 1 && Number(p.horaFim) <= 24) a.horaFim = Number(p.horaFim);
  if (typeof p.whatsappDiretor === 'string') a.whatsappDiretor = p.whatsappDiretor.replace(/[^\d+ ()-]/g, '').slice(0, 30);
  estado.salvar();
  registrar('direcao', 'Ajustes salvos');
  return painelFuncoes();
}
