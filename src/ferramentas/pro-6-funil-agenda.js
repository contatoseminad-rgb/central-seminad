import { z } from 'zod';
import { atualizarFunil, ETAPAS } from '../funil.js';
import { horariosLivres, agendar } from '../agenda.js';
import { modoDe } from '../funcoes.js';

export default {
  nome: 'funil_e_agenda',
  titulo: 'Funil e agenda (durante o atendimento)',
  descricao:
    'Durante o atendimento: acao=funil registra a etapa da pessoa (interessado, conversando, inscrito, matriculado, aluno, perdido); acao=horarios lista horários livres do Diretor; acao=agendar marca o horário escolhido (use inicio exatamente como veio de horarios). Só agende se a pessoa pediu ou aceitou falar com o Diretor.',
  parametros: {
    acao: z.enum(['funil', 'horarios', 'agendar']),
    contato: z.string().optional(),
    nome: z.string().optional(),
    etapa: z.enum(Object.keys(ETAPAS)).optional(),
    observacao: z.string().optional(),
    tipo: z.enum(['presencial', 'virtual', 'ambos']).optional(),
    inicio: z.string().optional(),
    assunto: z.string().optional(),
  },
  async executar(a) {
    if (a.acao === 'funil') {
      if (modoDe('comercial.funil') === 'desligado') return { aviso: 'Funil desligado pelo Diretor.' };
      return atualizarFunil(a.contato, a.nome, a.etapa, a.observacao);
    }
    if (modoDe('direcao.agenda') === 'desligado') return { aviso: 'Agenda desligada pelo Diretor: encaminhe ao Diretor.' };
    if (a.acao === 'horarios') return horariosLivres({ tipo: a.tipo || 'ambos', maximo: 6 });
    const c = agendar({ contato: a.contato, nome: a.nome, inicio: a.inicio, tipo: a.tipo === 'virtual' ? 'virtual' : 'presencial', assunto: a.assunto });
    return { ok: true, confirmado: c.status === 'confirmado', quando: c.quando, local: c.local, aviso: c.status === 'confirmado' ? null : 'Pré-agendado: diga que a secretaria confirma o horário em breve.' };
  },
};
