import { z } from 'zod';
import { painelAgentes, filaAtiva, notasDe, deixarNota, proporAprendizado, aprendizadosAprovados, TIPOS_AGENTE } from '../agentes.js';
import { ajustes } from '../funcoes.js';

export default {
  nome: 'equipe_de_agentes',
  titulo: 'Equipe de agentes da Central',
  descricao:
    'Fila de agentes que atendem o WhatsApp (até 3, de IAs diferentes). acao=listar mostra a fila, a situação de cada agente e quem está ligado; acao=notas mostra as notas que os agentes deixaram numa conversa (contato); acao=deixar_nota grava uma nota para os outros agentes (contato, texto); acao=propor_aprendizado propõe um aprendizado para todos (texto, autor) que o Diretor aprova; acao=aprendizados lista os aprovados.',
  parametros: {
    acao: z.enum(['listar', 'notas', 'deixar_nota', 'propor_aprendizado', 'aprendizados']),
    contato: z.string().optional(),
    texto: z.string().max(1000).optional(),
    autor: z.string().max(60).optional().describe('Quem escreve (nome do agente)'),
  },
  async executar({ acao, contato, texto, autor }) {
    if (acao === 'listar') {
      const p = painelAgentes();
      return {
        cerebro: ajustes().cerebro,
        filaLigada: ajustes().cerebro === 'agentes',
        minutosParaEncerrarConversa: p.minutosEncerrar,
        agentes: p.fila.map((a) => ({ posicao: a.posicao, nome: a.nome, tipo: TIPOS_AGENTE[a.tipo].nome, ligado: a.ativo, aprende: a.aprende, hoje: a.hoje, ultimoErro: a.ultimoErro })),
        aprendizadosPendentes: p.aprendizados.filter((x) => x.status === 'pendente').length,
      };
    }
    if (acao === 'notas') {
      if (!contato) throw new Error('Informe o contato.');
      return notasDe(contato);
    }
    if (acao === 'deixar_nota') {
      if (!contato || !texto) throw new Error('Informe contato e texto.');
      deixarNota(contato, autor || filaAtiva().find((a) => a.tipo === 'claude_agente')?.nome || 'Claude', texto);
      return { ok: true };
    }
    if (acao === 'propor_aprendizado') {
      if (!texto) throw new Error('Escreva o aprendizado em texto.');
      return proporAprendizado({ texto, autor: autor || 'Claude (conector)', contato: contato || null });
    }
    return aprendizadosAprovados().map((a) => ({ texto: a.texto, autor: a.autor, quando: a.criado }));
  },
};
