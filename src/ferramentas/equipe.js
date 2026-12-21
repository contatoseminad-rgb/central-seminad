import { z } from 'zod';
import { listarEquipe, acionarMembro, listarPedidos, respostasDaEquipe, mudarPedido } from '../equipe.js';
import { enviarTexto } from '../whatsapp.js';

export default {
  nome: 'equipe_do_diretor',
  titulo: 'Equipe do Diretor',
  descricao:
    'Pessoas que trabalham com o Prof. Isaías (cadastradas no painel em Equipe), com função e assuntos de cada uma. acao=listar mostra a equipe; acao=acionar manda pelo WhatsApp um pedido de serviço para a pessoa (quem = nome, função ou assunto; pedido = o que fazer; prazo opcional); acao=pedidos lista os pedidos feitos; acao=respostas mostra o que a equipe respondeu; acao=status muda um pedido (id, status: confirmado, concluído, cancelado). Acione a equipe só quando o Diretor pedir ou quando a base de conhecimento mandar.',
  parametros: {
    acao: z.enum(['listar', 'acionar', 'pedidos', 'respostas', 'status']),
    quem: z.string().optional(),
    pedido: z.string().optional(),
    prazo: z.string().optional(),
    id: z.string().optional(),
    status: z.enum(['confirmado', 'concluído', 'cancelado']).optional(),
  },
  async executar(a) {
    if (a.acao === 'listar') return listarEquipe().filter((m) => m.ativo !== false).map(({ nome, funcao, assuntos }) => ({ nome, funcao, assuntos }));
    if (a.acao === 'pedidos') return listarPedidos({ abertos: true });
    if (a.acao === 'respostas') return respostasDaEquipe();
    if (a.acao === 'status') return mudarPedido(a.id, a.status);
    return acionarMembro({ quem: a.quem, pedido: a.pedido, prazo: a.prazo, pedidoPor: 'Claude' }, (dest, txt) => enviarTexto(dest, txt, { doAtendente: true }));
  },
};
