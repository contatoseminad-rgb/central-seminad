import { z } from 'zod';
import { previaLembretePresencial, previaAusentesEAD, previaDP, configAcademico } from '../academico.js';
import { agoraSP } from '../horarios.js';

export default {
  nome: 'rotinas_academicas',
  titulo: 'Rotinas acadêmicas (aula presencial, EAD ausente, DP)',
  descricao: 'Mostra, sem enviar nada, a prévia das rotinas automáticas: rotina=presencial (lembrete de aula do dia; dia 1=segunda, 4=quinta, 6=sábado), ausentes (alunos EAD sem acesso há mais de 10 dias) ou dp (disciplinas reprovadas e a data na programação). rotina=config mostra os horários e palavras dos grupos.',
  parametros: { rotina: z.enum(['presencial', 'ausentes', 'dp', 'config']), dia: z.number().optional() },
  async executar(a) {
    if (a.rotina === 'config') return configAcademico();
    const p = a.rotina === 'presencial' ? await previaLembretePresencial(a.dia ?? agoraSP().dia) : a.rotina === 'ausentes' ? await previaAusentesEAD() : await previaDP();
    return { ...p, itens: p.itens.slice(0, 60).map(({ nome, texto, dias, disciplina, quando }) => ({ nome, dias, disciplina, quando, texto })) };
  },
};
