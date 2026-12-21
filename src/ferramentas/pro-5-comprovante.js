import { z } from 'zod';
import { novoComprovante } from '../tesouraria.js';

export default {
  nome: 'registrar_comprovante',
  titulo: 'Registrar comprovante',
  descricao: 'Coloca um comprovante de pagamento lido na lista da Tesouraria para o Diretor conferir e dar baixa. Nunca diga à pessoa que o pagamento foi confirmado: diga que a tesouraria vai conferir.',
  parametros: {
    contato: z.string(),
    nome: z.string().optional(),
    valor: z.string().describe('Ex.: R$ 65,00'),
    data: z.string().optional(),
    pagador: z.string().optional(),
    recebedor: z.string().optional(),
    banco: z.string().optional(),
  },
  async executar({ contato, nome, ...leitura }) {
    const c = novoComprovante({ contato, nome, leitura });
    return { ok: true, id: c.id };
  },
};
