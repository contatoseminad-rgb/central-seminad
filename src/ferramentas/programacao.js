import { z } from 'zod';
import { verProgramacao, resumoProgramacao, importarProgramacao, salvarTurma, salvarLinha, apagarTurma, apagarLinha, salvarPeriodo, DIAS } from '../programacao.js';

const linha = z.object({ id: z.string().optional(), mes: z.string(), tipo: z.string().optional(), materia: z.string(), dias: z.string().optional(), avaliacao: z.string().optional(), professor: z.string().optional(), ano: z.number().optional() });

export default {
  nome: 'programacao_de_aulas',
  titulo: 'Programação das aulas e turmas presenciais',
  descricao: `Calendário de matérias e professores por turma. acao=ver (dia opcional: ${Object.keys(DIAS).join(', ')}) mostra em texto; acao=dados devolve tudo com ids; acao=importar cadastra de uma vez (periodo {nome, prazoFinal, observacao} e turmas [{nome, dia, aula 1|2, curso, grupo = texto que aparece no nome do grupo do WhatsApp, linhas [{mes, tipo MATÉRIA|AULA BÔNUS|MATÉRIA BÔNUS|TCC, materia, dias "9,16,23", avaliacao "30", professor, ano}]}]); acao=salvar_turma, salvar_linha (com turmaId), apagar_turma, apagar_linha (id), periodo. Só altere por ordem do Diretor.`,
  parametros: {
    acao: z.enum(['ver', 'dados', 'importar', 'salvar_turma', 'salvar_linha', 'apagar_turma', 'apagar_linha', 'periodo']),
    dia: z.string().optional(),
    id: z.string().optional(),
    periodo: z.object({ nome: z.string().optional(), prazoFinal: z.string().optional(), observacao: z.string().optional() }).optional(),
    turmas: z.array(z.object({ nome: z.string(), dia: z.string(), aula: z.number().optional(), curso: z.string().optional(), grupo: z.string().optional(), observacao: z.string().optional(), linhas: z.array(linha).optional() })).optional(),
    turma: z.object({ id: z.string().optional(), nome: z.string(), dia: z.string(), aula: z.number().optional(), curso: z.string().optional(), grupo: z.string().optional(), observacao: z.string().optional(), ativa: z.boolean().optional() }).optional(),
    linha: linha.extend({ turmaId: z.string() }).optional(),
  },
  async executar(a) {
    if (a.acao === 'ver') return resumoProgramacao(a.dia || '');
    if (a.acao === 'dados') return verProgramacao();
    if (a.acao === 'importar') return importarProgramacao({ periodo: a.periodo, turmas: a.turmas || [] });
    if (a.acao === 'salvar_turma') return salvarTurma(a.turma || {});
    if (a.acao === 'salvar_linha') return salvarLinha(a.linha || {});
    if (a.acao === 'apagar_turma') return { ok: apagarTurma(a.id) };
    if (a.acao === 'apagar_linha') return { ok: apagarLinha(a.id) };
    return salvarPeriodo(a.periodo || {});
  },
};
