import { z } from 'zod';
import { listarDiretor, resolverDiretor } from '../filas.js';
import { liberarConversa } from '../atendente.js';

export default {
  nome: 'pendencias_do_diretor',
  titulo: 'Pendências do Diretor',
  descricao: 'Lista as conversas que a Central passou para o Diretor (bolsas, reclamações, datas, pedidos para falar com alguém) e permite marcar uma como resolvida, devolvendo a conversa à Central.',
  parametros: { acao: z.enum(['listar', 'resolver']).default('listar'), id: z.string().optional() },
  async executar({ acao, id }) {
    if (acao === 'resolver' && id) {
      const d = listarDiretor().find((x) => x.id === id);
      if (d) liberarConversa(d.contato);
      return resolverDiretor(id);
    }
    return listarDiretor();
  },
};
