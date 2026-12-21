import { z } from 'zod';
import { painelCaptacao, verificarInscricoes, marcarInscricao } from '../captacao.js';

export default {
  nome: 'captacao_de_inscricoes',
  titulo: 'Captação de inscrições',
  descricao:
    'v5.0 (ramal de Admissões). acao=ver lista as inscrições feitas pelo link do Sistema SEMINAD que a Central acompanha (aguardando pagamento, incompletas, pagas), com os lembretes já enviados. acao=verificar_agora atualiza a lista, percebe pagamentos e manda os lembretes que estiverem no dia (respeita o modo da função e o horário de envio). acao=encerrar tira uma inscrição do acompanhamento (chave), só quando o Diretor pedir.',
  parametros: {
    acao: z.enum(['ver', 'verificar_agora', 'encerrar']).default('ver'),
    chave: z.string().optional(),
  },
  async executar({ acao = 'ver', chave }) {
    if (acao === 'verificar_agora') return verificarInscricoes({ forcar: false });
    if (acao === 'encerrar') return marcarInscricao(String(chave || ''), 'encerrada');
    return painelCaptacao();
  },
};
