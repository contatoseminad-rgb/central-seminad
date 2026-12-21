import { z } from 'zod';
import { listarComprovantes, marcarComprovante } from '../tesouraria.js';

export default {
  nome: 'comprovantes_recebidos',
  titulo: 'Comprovantes recebidos',
  descricao: 'Lista os comprovantes de pagamento que chegaram pelo WhatsApp e permite confirmar a baixa ou descartar. Só confirme quando o Diretor pedir.',
  parametros: { acao: z.enum(['listar', 'confirmar', 'descartar']).default('listar'), id: z.string().optional(), apenas_a_conferir: z.boolean().default(true) },
  async executar({ acao, id, apenas_a_conferir }) {
    if (acao !== 'listar' && id) marcarComprovante(id, acao === 'confirmar' ? 'confirmado' : 'descartado');
    return listarComprovantes(apenas_a_conferir ? 'a_conferir' : '');
  },
};
