import { z } from 'zod';
import { listarConversas } from '../store.js';

export default {
  nome: 'listar_conversas',
  titulo: 'Listar conversas',
  descricao:
    'Lista as conversas mais recentes do WhatsApp do SEMINAD, com nome, última mensagem e quantas não foram lidas. Use apenas_nao_lidas para ver só quem está esperando resposta.',
  parametros: {
    limite: z.number().int().min(1).max(100).default(20).describe('Quantas conversas trazer'),
    apenas_nao_lidas: z.boolean().default(false).describe('Trazer só conversas com mensagens não lidas'),
  },
  async executar({ limite, apenas_nao_lidas }) {
    return listarConversas({ limite, apenasNaoLidas: apenas_nao_lidas });
  },
};
