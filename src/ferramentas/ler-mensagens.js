import { z } from 'zod';
import { encontrarConversa, lerMensagens } from '../store.js';

export default {
  nome: 'ler_mensagens',
  titulo: 'Ler mensagens de uma conversa',
  descricao:
    'Lê as últimas mensagens de uma conversa. O contato pode ser o identificador vindo de listar_conversas, um número de telefone ou parte do nome. Marca a conversa como lida.',
  parametros: {
    contato: z.string().describe('Identificador, número ou nome do contato'),
    limite: z.number().int().min(1).max(200).default(30).describe('Quantas mensagens trazer'),
  },
  async executar({ contato, limite }) {
    const c = encontrarConversa(contato);
    if (!c) return { erro: `Nenhuma conversa encontrada para "${contato}".` };
    return lerMensagens(c.jid, limite);
  },
};
