import { z } from 'zod';
import { conversasPendentes } from '../atendente.js';
import { modoDe, ajustes } from '../funcoes.js';
import { statusWhatsapp } from '../whatsapp.js';

export default {
  nome: 'conversas_aguardando_resposta',
  titulo: 'Conversas aguardando resposta',
  descricao:
    'PASSO 1 da rodada de atendimento do SEMINAD. Lista as conversas do WhatsApp em que a última mensagem é da pessoa e ninguém respondeu ainda (já filtra grupos, contatos ignorados, conversas com o Diretor e as que a equipe está atendendo). Depois leia base_de_conhecimento e responda cada uma com responder_conversa.',
  parametros: { limite: z.number().int().min(1).max(30).default(15) },
  async executar({ limite }) {
    return {
      whatsapp: statusWhatsapp().situacao,
      modoDeResposta: modoDe('secretaria.responder'),
      cerebro: ajustes().cerebro,
      conversas: conversasPendentes({ limite }),
    };
  },
};
