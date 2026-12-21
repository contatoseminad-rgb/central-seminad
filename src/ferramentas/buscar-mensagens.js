import { z } from 'zod';
import { buscarMensagens } from '../store.js';

export default {
  nome: 'buscar_mensagens',
  titulo: 'Buscar nas mensagens',
  descricao: 'Procura uma palavra ou frase em todas as conversas guardadas (por exemplo: matrícula, mensalidade, boleto).',
  parametros: {
    termo: z.string().min(2).describe('Palavra ou frase a procurar'),
    limite: z.number().int().min(1).max(100).default(30),
  },
  async executar({ termo, limite }) {
    return buscarMensagens(termo, limite);
  },
};
