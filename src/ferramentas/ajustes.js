import { z } from 'zod';
import { ajustes, salvarAjustes } from '../funcoes.js';

export default {
  nome: 'ajustes_da_central',
  titulo: 'Ajustes da Central',
  descricao: 'acao=ver mostra os ajustes (cérebro: pro, api ou agentes, horários de envio, WhatsApp do Diretor, limite diário). acao=definir altera só o que for passado. Só altere quando o Diretor pedir.',
  parametros: {
    acao: z.enum(['ver', 'definir']),
    whatsappDiretor: z.string().optional().describe('Número pessoal do Diretor com DDD'),
    cerebro: z.enum(['pro', 'api', 'agentes', 'ramais']).optional(),
    horaInicio: z.number().optional(),
    horaFim: z.number().optional(),
    limiteDiario: z.number().optional(),
  },
  async executar(a) {
    if (a.acao === 'definir') {
      const { acao, ...resto } = a;
      salvarAjustes(resto);
    }
    const { ignorados, ...visivel } = ajustes();
    return visivel;
  },
};
